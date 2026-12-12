import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WebSocket } from 'ws'
import { listen } from '../../src/server.js'
import { deck } from '../../src/rules/cards.js'

async function client(base: string, token: string) {
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws?token=' + token)
  const messages: any[] = []
  let notify: () => void = () => {}
  ws.on('message', (raw) => {
    messages.push(JSON.parse(raw.toString()))
    notify()
  })
  async function take(check: (m: any) => boolean = () => true) {
    for (;;) {
      while (messages.length) {
        const m = messages.shift()
        if (check(m)) return m
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Missing state')), 3000)
        notify = () => {
          clearTimeout(timer)
          resolve()
        }
      })
    }
  }
  await take((m) => m.type === 'state')
  return { ws, take, send: (a: unknown) => ws.send(JSON.stringify(a)) }
}

test('independent tables, deadlines, validation priority and reconnect', async (t) => {
  const app = await listen(0, true)
  t.after(app.close)
  const post = async (path: string, body = {}) =>
    fetch(app.url + path, { method: 'POST', body: JSON.stringify(body) })
  const health = await (await fetch(app.url + '/health')).json()
  assert.equal(health.ok,true)
  assert.ok(health.copy && health.cpu>=0 && health.memory>=0 && Number.isInteger(health.tables))
  const create = async () =>
    (
      await post('/test/tables', {
        seats: Array(4).fill('open'),
        deck: deck(),
        firstLeader: 0,
        clockSeconds: 0.18,
      })
    ).json()
  const a = await create(),
    b = await create()
  const [one, two] = await Promise.all([
    client(app.url, a.seatTokens[0]),
    client(app.url, b.seatTokens[0]),
  ])
  const observer = await client(app.url, a.seatTokens[1])
  for (const id of [a.tableId, b.tableId])
    assert.ok((await post('/test/tables/' + id + '/start')).ok)
  const initial = await one.take()
  assert.equal(initial.hand.length, 27)
  assert.deepEqual(
    initial.hand,
    deck().filter((_, i) => i % 4 === 0),
  )
  const waiting = await two.take((m) => m.timeout?.action === 'wait')
  assert.equal(waiting.turn, 0)
  const again = await client(app.url, b.seatTokens[0])
  again.send({ type: 'pass' })
  assert.equal((await again.take((m) => m.type === 'error')).code, 'illegal')
  for (const [raw, code] of [
    ['!', 'badMessage'],
    ['{"type":"unknown"}', 'badMessage'],
    ['{"type":"play"}', 'badMessage'],
    ['{"type":"play","cards":["XX"]}', 'badCards'],
  ]) {
    one.ws.send(raw)
    assert.equal((await one.take((m) => m.type === 'error')).code, code)
  }
  observer.send({ type: 'play', cards: ['XX'] })
  assert.equal(
    (await observer.take((m) => m.type === 'error')).code,
    'notYourTurn',
  )
  one.send({ type: 'play', cards: [initial.hand[0]] })
  const pass = await one.take((m) => m.timeout?.action === 'pass')
  assert.equal(pass.timeout.seat, 1)
  assert.equal(pass.turn, 2)
  assert.equal(pass.cardsLeft[0], 26)
  assert.ok(
    (await post('/test/tables/' + a.tableId + '/deck', { deck: deck() })).ok,
  )
  assert.equal((await post('/test/tables/' + a.tableId + '/start')).status, 409)
})
test('production hides every test route and creates a playable signed-in three-bot table', async (t) => {
  const app = await listen(0, false)
  t.after(app.close)
  assert.equal(
    (await fetch(app.url + '/test/tables', { method: 'POST' })).status,
    404,
  )
  const player={email:crypto.randomUUID()+'@example.org',password:'longpassword',displayName:'Lin'}
  const credentials=(path:string)=>fetch(app.url+path,{method:'POST',body:JSON.stringify(player)})
  await credentials('/api/signup')
  const {token}=await (await credentials('/api/signin')).json()
  const table = await (
    await fetch(app.url + '/api/guest', {
      method: 'POST',
      headers:{authorization:"Bearer "+token},
    })
  ).json()
  const p = await client(app.url, table.seatToken)
  p.send({ type: 'unknown' })
  assert.equal((await p.take()).code, 'badMessage')
})

import { finishFirstHand, orderedDeal } from '../hand-fixture.js'
import { automatic } from '../../src/table.js'
import { rankValue } from '../../src/rules/cards.js'
import { tributeChoices } from '../../src/rules/game.js'

test('each pending giver and receiver gets an independent timeout and a legal transfer', async (t) => {
  const app = await listen(0, true)
  t.after(app.close)
  const post = async (path: string, body = {}) =>
    fetch(app.url + path, { method: 'POST', body: JSON.stringify(body) })
  const { tableId, seatTokens } = await (
    await post('/test/tables', {
      seats: Array(4).fill('open'),
      firstLeader: 0,
      deck: deck(),
      clockSeconds: 0.5,
    })
  ).json()
  const path = '/test/tables/' + tableId
  await post(path + '/start')
  await finishFirstHand(app.url, seatTokens)
  const p = await client(app.url, seatTokens[0])
  const next = orderedDeal([['9C'], ['SJ'], ['BJ', 'SJ'], ['BJ']])
  await post(path + '/deck', { deck: next })
  await post(path + '/start')
  const events = []
  for (let i = 0; i < 4; i++) {
    const state = await p.take((m) => !!m.timeout)
    events.push(state.timeout)
    if (i === 3) {
      assert.equal(state.turn, 3)
      assert.deepEqual(state.cardsLeft, [27, 27, 27, 27])
      for (const e of state.tribute.exchanges) {
        const original = next.filter((_, i) => i % 4 === e.to)
        const allowed = tributeChoices(
          [...original, e.card],
          state.handLevel,
          true,
        )
        assert.equal(
          rankValue(e.returned, state.handLevel),
          Math.min(...allowed.map((c) => rankValue(c, state.handLevel))),
        )
      }
    }
  }
  assert.deepEqual(
    events.map((e) => e.action),
    ['tribute', 'tribute', 'returnTribute', 'returnTribute'],
  )
  assert.deepEqual(
    events
      .slice(0, 2)
      .map((e) => e.seat)
      .sort(),
    [1, 3],
  )
  assert.deepEqual(
    events
      .slice(2)
      .map((e) => e.seat)
      .sort(),
    [0, 2],
  )
})

test('a protocol seat plays from level two to a match win with three loopback bots', async (t) => {
  const app = await listen(0, true)
  t.after(app.close)
  const post = async (path: string, body = {}) =>
    fetch(app.url + path, { method: 'POST', body: JSON.stringify(body) })
  const { tableId, seatTokens } = await (
    await post('/test/tables', {
      seats: ['bot', 'bot', 'bot', 'open'],
      firstLeader: 0,
      deck: deck(),
      botDelayMs: 0,
    })
  ).json()
  const p = await client(app.url, seatTokens[3])
  const path = '/test/tables/' + tableId
  await post(path + '/start')
  let deals = 1
  for (let moves = 0; moves < 20000; moves++) {
    const state = await p.take()
    assert.equal(state.type, 'state')
    if (state.phase === 'matchOver') {
      assert.ok(deals >= 5)
      assert.equal(state.handLevel, 'A')
      assert.equal(state.finished[0] % 2, state.winner)
      return
    }
    if (state.phase === 'handOver') {
      deals++
      await post(path + '/deck', { deck: deck() })
      await post(path + '/start')
    } else if (state.pending.includes(3)) p.send(automatic(state))
  }
  assert.fail('Match never reached a winner')
})

test('page documents carry the serving copy’s optional build label', async t => {
  const previous = process.env.BUILD_LABEL
  t.after(() => {
    if (previous === undefined) delete process.env.BUILD_LABEL
    else process.env.BUILD_LABEL = previous
  })
  for (const label of ['OA-2', '', undefined]) {
    if (label === undefined) delete process.env.BUILD_LABEL
    else process.env.BUILD_LABEL = label
    const app = await listen(0, false)
    try {
      const response = await fetch(app.url + '/about')
      assert.equal(response.status, 200)
      const html = await response.text()
      const attribute = html.match(/data-build-label="([^"]*)"/)
      assert.equal(attribute?.[1] ?? '', label ?? '')
    } finally {
      await app.close()
    }
  }
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket, WebSocketServer } from 'ws'
import { Table, type State } from '../../src/table.js'

test('a seat connecting during a save receives its committed turn exactly once', { timeout: 5000 }, async t => {
  let beginSave!: () => void
  let finishSave!: () => void
  const saving = new Promise<void>(resolve => { beginSave = resolve })
  const committed = new Promise<void>(resolve => { finishSave = resolve })
  const table = new Table({ seats: Array(4).fill('open'), firstLeader: 0 }, true, async () => {
    beginSave()
    await committed
  })
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  t.after(async () => {
    finishSave()
    await table.close()
    for (const socket of server.clients) socket.terminate()
    await new Promise<void>(resolve => server.close(() => resolve()))
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')

  const deal = table.start()
  await saving
  const attached = once(server, 'connection')
  const seat = new WebSocket('ws://127.0.0.1:' + address.port)
  const revisions: number[] = []
  const played = new Promise<void>((resolve, reject) => {
    seat.on('error', reject)
    seat.on('message', raw => {
      const state = JSON.parse(raw.toString()) as State
      revisions.push(state.revision)
      if (revisions.length === 1) seat.send(JSON.stringify({ type: 'play', cards: [state.hand[0]] }))
      if (state.turn === 1) resolve()
    })
  })
  const [socket] = await attached
  table.attach(0, socket)
  finishSave()
  await deal
  await played
  assert.deepEqual(revisions, [1, 2])
})

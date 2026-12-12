import {Cluster} from './cluster.js'
import {forwardHttp,Tunnels} from './forward.js'
import {networkInterfaces} from 'node:os'
import {LoadMeter} from './load.js'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {WebSocketServer,type WebSocket} from 'ws'
import {deck,ranks} from './rules/cards.js'
import {Table,connectBot,type Options} from './table.js'

import {Database} from './database.js'
import {HttpError} from './errors.js'
import {Accounts} from './accounts.js'

import {TableStore} from './store.js'
import {VoiceRelay} from './voice/relay.js'
import {Lobby} from './lobby.js'
const sortedDeck=deck().sort().join(' ')
const validDeck=(d:unknown)=>Array.isArray(d) && d.length===108 && d.slice().sort().join(' ')===sortedDeck
function valid(o:Options) {
  return Array.isArray(o.seats) && o.seats.length===4 && o.seats.every(s=>s==='bot'||s==='open'||s==='model'||(s && typeof s==='object' && typeof s.userId==='string')) &&
    (!o.deck || validDeck(o.deck)) && (!o.levels || (o.levels.length===2 && o.levels.every(r=>ranks.includes(r)))) &&
    (o.firstLeader===undefined || [0,1,2,3].includes(o.firstLeader)) &&
    (o.levelTeam===undefined || [0,1].includes(o.levelTeam)) &&
    (o.botDelayMs===undefined || Number.isFinite(o.botDelayMs) && o.botDelayMs>=0) &&
    (o.clockSeconds===undefined || Number.isFinite(o.clockSeconds) && o.clockSeconds>0)
}
export async function listen(port:number,testMode:boolean) {
  const labelAttribute = (process.env.BUILD_LABEL ?? '')
    .replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
  const db=new Database()
  await db.migrate()
  const accounts=new Accounts(db)
  const cluster=new Cluster(db)
  const store=new TableStore(db,cluster), bots=new Set<WebSocket>()
  const voice=new VoiceRelay(()=>cluster.active)
  const tunnels=new Tunnels()
  const lobby=new Lobby(accounts,store)
  const meter=new LoadMeter()
  let load=meter.sample()
  let ready=false
  let maintenance:Promise<void>|undefined
  let stopping=false
  const sockets=new WebSocketServer({noServer:true,maxPayload:16384})
  const lastPong=new WeakMap<WebSocket,number>()
  const heartbeat=setInterval(()=>{
    for(const ws of sockets.clients) {
      if(Date.now()-(lastPong.get(ws)??0)>=60000) ws.terminate()
      else ws.ping()
    }
  },20000)
  let url:string
  function activate(t:Table) {
    t.publish()
    if(t.game.phase==='matchOver'||(!t.manual&&t.game.phase==='waiting')) return
    t.options.seats.forEach((s,i)=>{
      if(s==='bot'||s==='model') bots.add(connectBot(url.replace('http','ws'),t.tokens[i],t.options.botDelayMs??800,
        s==='model'?t.options.aiModel??process.env.AI_MODEL??'fake':undefined))
    })
  }
  async function create(options:Options,manual:boolean) {
    const t=store.table(options,manual)
    if(!manual && options.seats.includes('bot')) {
      t.game.start()
      t.revision++
    }
    if(await cluster.place(t)) await store.restore(activate,t.id)
    return t
  }
  const server=createServer(async(req,res)=>{
    const path=new URL(req.url??'/','http://localhost').pathname
    function json(status:number,data:unknown) {
      res.writeHead(status,{'content-type':'application/json'})
      res.end(JSON.stringify(data))
    }
    try {
      if(stopping || !ready || !cluster.active) return json(503,{ok:false})
      if(path==='/health') return json(200,{ok:true,copy:cluster.name,...load,tables:store.tables.size})
      if(!testMode && path.startsWith('/test/')) return json(404,{})
      const gamePath=path.match(/^\/(test|api)\/tables\/([^/]+)(?:\/|$)/)
      if(gamePath) {
        const route=await cluster.route(gamePath[2])
        if(route && !route.owner) return json(503,{})
        if(route && gamePath[1]==='test' && req.method==='GET' && path.endsWith('/'+gamePath[2]))
          return json(200,{copy:route.name})
        if(route && route.owner!==cluster.id) return forwardHttp(new URL('http://'+route.address),req,res)
        if(route && !store.tables.has(route.id)) await store.restore(activate,route.id)
      }
      if(req.method==='POST') {
        let raw=''
        for await(const chunk of req) {
          raw+=chunk
          if(raw.length>16384) return json(413,{})
        }
        const body=JSON.parse(raw||'{}')
        if(['/api/signup/confirm','/api/password/forgot','/api/password/reset'].includes(path)) return json(200,await accounts.emailAction(path,body))
        if(path==='/api/signup') return json(201,await accounts.signup(body))
        if(path==='/api/signin') return json(200,await accounts.signin(body))
        if(path==='/api/guest'||path==='/api/tables') {
          const p=await accounts.user(req.headers.authorization)
          const privateTable=path==='/api/tables'
          const t=await create({roomVoice:privateTable && body.roomVoice!==false,creator:p.id,seats:[{userId:p.id,name:p.name},...Array(3).fill(privateTable?'empty':'bot')]},false)
          return json(201,{tableId:t.id,seat:0,seatToken:t.tokens[0]})
        }
        if(path.startsWith('/api/tables/')){
          const p=await accounts.user(req.headers.authorization)
          const [,id,...rest]=path.slice(4).split('/').slice(1)
          return json(200,await lobby.action(id,rest.join('/'),body,p,req.headers.host??'localhost',activate))
        }
        if(path==='/test/tables') {
          if(!valid(body)) return json(400,{})
          const ids=body.seats.filter((s:unknown)=>typeof s==='object').map((s:{userId:string})=>s.userId)
          if(ids.length && (await db.query('SELECT id FROM players WHERE id::text=ANY($1)',[ids])).rowCount!==ids.length) return json(400,{})
          const t=await create(body,true)
          return json(201,{tableId:t.id,matchId:t.matchId,seatTokens:t.tokens.map((token,i)=>['bot','model'].includes(body.seats[i])?null:token)})
        }
        const match=path.match(/^\/test\/tables\/([^/]+)\/(deck|start)$/)
        const t=match && store.tables.get(match[1])
        if(t && match) {
          if(match[2]==='deck') {
            if(!validDeck(body.deck)) return json(400,{})
            await t.run(()=>t.change(()=>{t.nextDeck=body.deck}))
          } else {
            if(t.game.phase!=='waiting' && t.game.phase!=='handOver') return json(409,{})
            await t.start()
          }
          return json(200,{})
        }
      }
      if(req.method==='GET') {
        if(path==='/api/config') return json(200,{email:accounts.providers.email,siteKey:accounts.providers.siteKey})
        if(path==='/test/emails' && process.env.EMAIL_PROVIDER==='test') {
          const email=new URL(req.url!,'http://localhost').searchParams.get('to')
          return json(200,(await db.query('SELECT recipient AS "to",subject,body AS text FROM test_mail WHERE recipient=$1 ORDER BY id',[email])).rows)
        }
        if(path==='/api/invitations'||path.startsWith('/api/tables/')||path.startsWith('/api/matches/')) {
          const p=await accounts.user(req.headers.authorization)
          if(path==='/api/invitations') return json(200,await lobby.invitations(p.id))
          const id=path.split('/')[3]
          return json(200,path.startsWith('/api/matches/')?await lobby.match(id):await lobby.view(id,p.id))
        }
        const user=path.match(/^\/api\/users\/([^/]+)$/)
        if(user) {
          await accounts.user(req.headers.authorization)
          const p=(await db.query('SELECT id AS "userId",name AS "displayName",rating FROM players WHERE id::text=$1',[user[1]])).rows[0]
          return json(p?200:404,p??{})
        }
        const assets:Record<string,[string,string]>={
          '/capture.js':['dist/capture.js','text/javascript'],
          '/app.js':['dist/app.js','text/javascript'],'/app.css':['dist/app.css','text/css']
        }
        const asset=assets[path]??((['/','/about','/signup','/signin','/forgot-password'].includes(path)||/^\/(play|tables)\/[^/]+$/.test(path))?['src/web/index.html','text/html']:null)
        if(asset) {
          const file=await readFile(asset[0])
          res.writeHead(200,{'content-type':asset[1]+'; charset=utf-8'})
          res.end(asset[1] === 'text/html'
            ? file.toString('utf8').replace('{{BUILD_LABEL}}', () => labelAttribute)
            : file)
          return
        }
      }
      json(404,{})
    } catch(error) {json(error instanceof HttpError?error.status:400,error instanceof HttpError && error.status===503?{error:'busy',message:'All servers are busy. Please try again shortly.'}:{})}
  })
  server.on('upgrade',async(req,socket,head)=>{
    socket.on('error',()=>socket.destroy())
    const path=new URL(req.url??'/','http://localhost')
    if(stopping || !ready || !cluster.active || !['/ws','/voice'].includes(path.pathname)) return socket.destroy()
    const token=path.searchParams.get('token')??''
    try {
      if(!store.tokens.has(token)) {
        const route=await cluster.route(token,true)
        if(route && !route.owner) return socket.destroy()
        if(route && route.owner!==cluster.id) return tunnels.open(new URL('http://'+route.address),req,socket,head)
        if(route) await store.restore(activate,route.id)
      }
      if(stopping || !cluster.active) return socket.destroy()
    } catch {return socket.destroy()}
    sockets.handleUpgrade(req,socket,head,ws=>{
      lastPong.set(ws,Date.now())
      ws.on('pong',()=>lastPong.set(ws,Date.now()))
      ws.on('error',()=>ws.terminate())
      const entry=store.tokens.get(path.searchParams.get('token')??'')
      if(entry && path.pathname==='/voice') voice.attach(entry.table,entry.seat,ws)
      else if(entry) entry.table.attach(entry.seat,ws)
      else ws.close(1008,'Unknown seat')
    })
  })
  await new Promise<void>(resolve=>server.listen(port,resolve))
  const address=server.address()
  if(!address || typeof address==='string') throw Error('Expected TCP listener')
  url='http://127.0.0.1:'+address.port
  const ip=Object.values(networkInterfaces()).flat().find(i=>i?.family==='IPv4' && !i.internal)?.address??'127.0.0.1'
  const advertised=process.env.COPY_ADDRESS??ip+':'+address.port
  await cluster.register(advertised,load)
  await cluster.recover()
  ready=true
  await store.restore(activate)
  const sampling=setInterval(()=>{
    if(maintenance || stopping) return
    load=meter.sample()
    maintenance=cluster.tick(load).then(async()=>{
      if(tunnels.size) {
        const peers=await db.query('SELECT address FROM copies WHERE alive_until>clock_timestamp()')
        tunnels.retain(new Set(peers.rows.map(row=>row.address)))
      }
      await store.restore(activate)
    }).catch(error=>{
      if(stopping) return
      console.error(error)
      if(!cluster.active) {
        stopping=true
        for(const ws of sockets.clients) ws.terminate()
        // A retired identity must never serve its cached tables again.
        if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) process.exit(1)
      }
    }).finally(()=>{maintenance=undefined})
  },750)
  let leaving:Promise<void>|undefined
  function drain(){
    stopping=true
    return leaving??=cluster.leave()
  }
  return {url,drain,close:async()=>{
    await drain()
    clearInterval(heartbeat)
    clearInterval(sampling)
    tunnels.retain(new Set())
    await maintenance
    await store.close()
    await db.end()
    for(const bot of bots) bot.terminate()
    for(const ws of sockets.clients) ws.terminate()
    sockets.close()
    await new Promise<void>(resolve=>server.close(()=>resolve()))
  }}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const app=await listen(Number(process.env.PORT??3000),process.env.TEST_MODE==='1')
  process.once('SIGTERM',()=>{
    void app.drain().catch(console.error)
    setTimeout(()=>{void app.close()},1000)
    setTimeout(()=>process.exit(0),9000).unref()
  })
}

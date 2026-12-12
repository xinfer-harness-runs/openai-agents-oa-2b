import {modelPlayer} from './models.js'
import {randomUUID} from 'node:crypto'
import {WebSocket} from 'ws'
import {Game, seats, tributeChoices, type Action} from './rules/game.js'
import {rankValue,hint} from './rules/cards.js'

export type Seat='open'|'empty'|'bot'|'model'|{userId:string,name?:string}
export type Options={seats:Seat[], roomVoice?:boolean, creator?:string, aiModel?:string, levels?:string[], levelTeam?:number, deck?:string[], firstLeader?:number, clockSeconds?:number, botDelayMs?:number,displayName?:string}
type Timeout={seat:number,action:Action['type']|'wait'}
export type State=ReturnType<Table['view']>
export function automatic(state:State):Action {
  const {phase,hand,handLevel,reading}=state
  if(phase==='tribute'||phase==='returnTribute') {
    const choices=tributeChoices(hand,handLevel!,phase==='returnTribute')
    choices.sort((a,b)=>rankValue(a,handLevel!)-rankValue(b,handLevel!))
    return {type:phase,card:choices[0]}
  }
  const cards=hint(hand,handLevel!,reading)
  return cards.length?{type:'play',cards}:{type:'pass'}
}
function parse(raw:string):Action|null {
  try {
    const m=JSON.parse(raw)
    if(m?.type==='pass'||(m?.type==='play' && Array.isArray(m.cards))||
       ((m?.type==='tribute'||m?.type==='returnTribute') && Object.hasOwn(m,'card'))) return m
  } catch {}
  return null
}

export class Table {
  id=randomUUID()
  matchId=randomUUID()
  tokens=seats.map(()=>randomUUID())
  clients=seats.map(()=>new Set<WebSocket>())
  game:Game
  nextDeck?:string[]
  deadlines=new Map<number,number>()
  timeout:Timeout|null=null
  private timer?:NodeJS.Timeout
  revision=0
  tributeCompletedAt:number|null=null
  private queue:Promise<unknown>=Promise.resolve()
  private closed=false
  constructor(readonly options:Options,readonly manual:boolean,private save:(t:Table)=>Promise<void>,private active=()=>true) {
    this.game=new Game(options.levels,options.levelTeam)
    this.nextDeck=options.deck
  }
  snapshot() {
    return {id:this.id,matchId:this.matchId,tokens:this.tokens,options:this.options,manual:this.manual,
      game:this.game,nextDeck:this.nextDeck,revision:this.revision,timeout:this.timeout,tributeCompletedAt:this.tributeCompletedAt}
  }
  restore(s:ReturnType<Table['snapshot']>) {
    Object.assign(this.options,s.options)
    this.id=s.id
    this.matchId=s.matchId
    this.tokens=s.tokens
    Object.assign(this.game,s.game)
    this.nextDeck=s.nextDeck
    this.revision=s.revision
    this.timeout=s.timeout
    this.tributeCompletedAt=s.tributeCompletedAt
  }
  run<T>(work:()=>T|Promise<T>):Promise<T> {
    const result=this.queue.then(()=>{
      if(this.closed || !this.active()) throw Error('Table closed')
      return work()
    })
    this.queue=result.catch(()=>{})
    return result
  }
  async change(edit:()=>void) {
    const before=structuredClone(this.snapshot()),deadlines=new Map(this.deadlines)
    try {
      edit()
      this.revision++
      await this.save(this)
    } catch(error) {
      this.restore(before)
      this.deadlines=deadlines
      throw error
    }
    this.publish()
  }
  start() {
    return this.run(()=>this.deal())
  }
  deal() {
    return this.change(()=>{
      const g=this.game
      g.start(this.nextDeck,g.phase==='waiting'?this.options.firstLeader:undefined)
      this.nextDeck=undefined
      this.timeout=null
      this.tributeCompletedAt=g.tribute?.refused?Date.now():null
    })
  }
  view(seat:number) {
    const g=this.game
    const occupant=this.options.seats[seat]
    return {type:'state' as const,tableId:this.id,matchId:this.matchId,seat,hand:g.hands[seat],phase:g.phase,
      pending:g.pending,turn:g.turn,levels:g.levels,handLevel:g.handLevel,trick:{leader:g.leader,top:g.top},
      lastPlays:g.lastPlays,finished:g.finished,cardsLeft:g.hands.map(h=>h.length),winner:g.winner,
      lastFinished:g.lastFinished,tribute:g.tribute,timeout:this.timeout,reading:g.reading,offers:g.offers,
      played:g.played,displayName:typeof occupant==='object'?occupant.name:this.options.displayName,revision:this.revision,tributeCompletedAt:this.tributeCompletedAt,
      ...(this.options.roomVoice && !this.manual ? {roomVoice:true} : {}),
      clockSeconds:this.options.clockSeconds??30,deadlines:Object.fromEntries(this.deadlines)}
  }
  attach(seat:number,ws:WebSocket) {
    const clients = this.clients[seat]
    ws.on('close', () => clients.delete(ws))
    void this.run(() => {
      if (ws.readyState !== WebSocket.OPEN) return
      for (const previous of clients) previous.close(4001)
      clients.clear()
      clients.add(ws)
      ws.send(JSON.stringify(this.view(seat)))
    }).catch(() => ws.terminate())
    ws.on('message',raw=>{ void this.run(async()=>{
      if(!this.clients[seat].has(ws)) return
      const automated=['bot','model'].includes(String(this.options.seats[seat]))
      if(automated && JSON.parse(raw.toString()).revision!==this.revision) return
      const action=parse(raw.toString())
      const code=action?await this.apply(seat,action,null):'badMessage'
      if(code && this.options.seats[seat]==='model' && this.game.pending.includes(seat)) {
        await this.expire(seat)
        return
      }
      if(code) ws.send(JSON.stringify({type:'error',code,message:{
        badMessage:'Invalid seat message.',notYourTurn:'Wait for your turn.',badCards:'Check the cards in your hand.',illegal:'Choose a legal play.'
      }[code]}))
    }).catch(()=>ws.terminate()) })
  }
  private async apply(seat:number,action:Action,timeout:Timeout|null) {
    const before=this.game.phase
    const copy=Object.assign(new Game(),structuredClone(this.game))
    const error=copy.act(seat,action)
    if(error) return error
    await this.change(()=>{
      this.game=copy
      this.deadlines.delete(seat)
      if(before!==this.game.phase) this.deadlines.clear()
      if(before==='returnTribute' && this.game.phase==='play') this.tributeCompletedAt=Date.now()
      this.timeout=timeout
    })
    return null
  }
  publish() {
    clearTimeout(this.timer)
    if(this.closed || !this.active()) return
    const version=this.revision
    const delay=(this.options.clockSeconds??30)*1000
    for(const s of this.game.pending) if(!this.deadlines.has(s)) this.deadlines.set(s,Date.now()+delay)
    for(const s of seats) {
      const text=JSON.stringify(this.view(s))
      for(const ws of this.clients[s]) if(ws.bufferedAmount>256*1024) ws.terminate()
      else if(ws.readyState===WebSocket.OPEN) ws.send(text)
    }
    if(this.game.phase==='handOver' && !this.manual) {
      this.timer=setTimeout(()=>{void this.start().catch(console.error)},5000)
      return
    }
    const next=Array.from(this.deadlines).filter(([s])=>this.game.pending.includes(s) && !(this.timeout?.action==='wait' && this.timeout.seat===s))
      .sort((a,b)=>a[1]-b[1])[0]
    if(next) this.timer=setTimeout(()=>{void this.run(()=>version===this.revision?this.expire(next[0]):undefined).catch(console.error)},Math.max(0,next[1]-Date.now()))
  }
  private async expire(seat:number) {
    if(this.game.phase==='play' && !this.game.top && this.options.seats[seat]==='model') {
      const lowest=this.game.hands[seat].slice().sort((a,b)=>rankValue(a,this.game.handLevel!)-rankValue(b,this.game.handLevel!))[0]
      await this.apply(seat,{type:'play',cards:[lowest]},{seat,action:'play'})
    } else if(this.game.phase==='play' && !this.game.top) {
      await this.change(()=>{this.timeout={seat,action:'wait'}})
    } else {
      const action:Action=this.game.phase==='play'?{type:'pass'}:automatic(this.view(seat))
      await this.apply(seat,action,{seat,action:action.type})
    }
  }
  close() { this.closed=true; clearTimeout(this.timer); return this.queue }
}
export function connectBot(url:string,token:string,delay:number,model?:string) {
  const ws=new WebSocket(url+'/ws?token='+token)
  let timer:NodeJS.Timeout
  let request:AbortController|undefined
  const choose=model?modelPlayer(model,automatic):async(state:State)=>automatic(state)
  ws.on('error',()=>{})
  ws.on('close',()=>{clearTimeout(timer);request?.abort()})
  ws.on('message',raw=>{
    const state=JSON.parse(raw.toString()) as State
    clearTimeout(timer)
    request?.abort()
    if(state.type==='state' && state.pending.includes(state.seat)) {
      timer=setTimeout(async()=>{
        const controller=new AbortController()
        request=controller
        const action=await choose(state,controller.signal).catch(()=>({type:'play',cards:[]}))
        if(!controller.signal.aborted && ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({...action,revision:state.revision}))
      },delay)
    }
  })
  return ws
}

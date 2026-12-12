import type {Accounts} from './accounts.js'
import {HttpError} from './errors.js'
import type {TableStore} from './store.js'
import type {Seat,Table} from './table.js'

export class Lobby {
  constructor(private accounts:Accounts,private store:TableStore){}
  private table(id:string){
    const t=this.store.tables.get(id)
    if(!t) throw new HttpError(404)
    return t
  }
  async invitations(user:string){
    return (await this.accounts.db.query(`SELECT g.id AS "tableId",p.id AS "creatorId",p.name AS "creatorName"
      FROM invitations i JOIN games g ON g.id=i.game JOIN players p ON p.id=i.sender
      WHERE i.recipient=$1 AND g.snapshot->'game'->>'phase'='waiting'
      GROUP BY g.id,p.id ORDER BY max(i.sent) DESC`,[user])).rows
  }
  private async invited(id:string,user:string){
    return !!(await this.accounts.db.query('SELECT 1 FROM invitations WHERE game=$1 AND recipient=$2 LIMIT 1',[id,user])).rowCount
  }
  async view(id:string,user:string){
    const t=this.table(id)
    return t.run(async()=>{
      const seat=t.options.seats.findIndex(s=>typeof s==='object'&&s.userId===user)
      if(seat<0 && !await this.invited(id,user)) throw new HttpError(403)
      return {roomVoice:t.options.roomVoice===true && !t.manual,creator:t.options.creator===user,seats:t.options.seats,seat,seatToken:t.tokens[seat],started:t.game.phase!=='waiting'}
    })
  }
  async match(id:string){
    const db=this.accounts.db
    const snapshot=(await db.query("SELECT snapshot FROM games WHERE snapshot->>'matchId'=$1",[id])).rows[0]?.snapshot
    if(!snapshot) throw new HttpError(404)
    const seats=snapshot.options.seats.map((s:Seat)=>({kind:typeof s==='object'||s==='open'?'user':s,userId:typeof s==='object'?s.userId:null}))
    const ratingChanges=(await db.query('SELECT player AS "userId",before,after FROM rating_changes WHERE match=$1',[id])).rows
    return {matchId:id,tableId:snapshot.id,status:snapshot.game.winner===null?'playing':'finished',winner:snapshot.game.winner,
      rated:seats.every((s:{userId:string|null})=>s.userId),seats,ratingChanges}
  }
  async action(id:string,action:string,body:any,p:{id:string,name:string},host:string,activate:(t:Table)=>void) {
    if(action==='invite' && this.accounts.providers.email) await this.accounts.providers.verify(body.turnstileToken)
    const t=this.table(id)
    return t.run(async()=>{
      const seats=t.options.seats
      if(action==='join'){
        let seat=seats.findIndex(s=>typeof s==='object'&&s.userId===p.id)
        if(seat<0){
          if(!await this.invited(id,p.id)) throw new HttpError(403)
          seat=seats.indexOf('empty')
          if(seat<0) throw new HttpError(409)
          await t.change(()=>{seats[seat]={userId:p.id,name:p.name}})
        }
        return {seat,seatToken:t.tokens[seat]}
      }
      if(t.options.creator!==p.id) throw new HttpError(403)
      if(t.game.phase!=='waiting') throw new HttpError(409)
      if(action==='start'){
        if(seats.includes('empty')) throw new HttpError(409)
        await t.deal()
        activate(t)
        return {matchId:t.matchId}
      }
      if(action==='invite'){
        await this.invite(id,p,body.email,host)
        return {}
      }
      const ai=action.match(/^seats\/([0-3]|next)\/ai$/)
      if(!ai) throw new HttpError(404)
      if(body.kind!=='bot'&&body.kind!=='model') throw new HttpError(400)
      const seat=ai[1]==='next' ? seats.indexOf('empty') : Number(ai[1])
      if(seats[seat]!=='empty') throw new HttpError(409)
      await t.change(()=>{seats[seat]=body.kind})
      return {}
    })
  }
  private async invite(id:string,p:{id:string,name:string},email:string,host:string){
    const providers=this.accounts.providers
    await this.accounts.db.transaction(async db=>{
      await db.query('SELECT id FROM players WHERE id=$1 FOR UPDATE',[p.id])
      const recipient=(await db.query('SELECT id,email FROM players WHERE email=$1 AND confirmed',[String(email).trim().toLowerCase()])).rows[0]
      if(!recipient) throw new HttpError(404)
      if(providers.email){
        const count=await db.query("SELECT count(*) FROM invitations WHERE mailed AND sender=$1 AND sent>now()-interval '60 minutes'",[p.id])
        if(Number(count.rows[0].count)>=16) throw new HttpError(429)
        await providers.send(db,{to:recipient.email,subject:'Guandan table invitation',text:p.name+' invited you to play Guandan. '+(process.env.PUBLIC_ORIGIN??'http://'+host)+'/tables/'+id})
      }
      await db.query('INSERT INTO invitations(game,sender,recipient,mailed) VALUES($1,$2,$3,$4)',[id,p.id,recipient.id,providers.email])
    })
  }
}

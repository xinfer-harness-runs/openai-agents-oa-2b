import {useEffect,useState} from 'react'
import type {Seat} from '../table.js'
import type {Translate} from './guide.js'
import {Challenge,problem,request,type Config} from './account.js'

import {prepareVoice,leaveVoice,MicrophoneError,microphoneMessage,VoiceControls} from './voice.js'
import {enterTable} from './navigation.js'

export function Invitations({t}:{t:Translate}){
  const [items,setItems]=useState<{tableId:string,creatorName:string}[]>([])
  useEffect(()=>{
    let live=true
    const load=()=>request('/api/invitations').then(list=>{if(live)setItems(list)}).catch(()=>{})
    void load()
    const timer=setInterval(load,3000)
    return ()=>{live=false;clearInterval(timer)}
  },[])
  return <section className="invites"><h2>{t('Invitations','收到的邀请')}</h2>
    <ul aria-label={t('Invitations','收到的邀请')}>{items.map(i=>
      <li key={i.tableId}><a href={'/tables/'+i.tableId}>{i.creatorName}</a></li>
    )}</ul>
    {!items.length&&<p>{t('No invitations yet.','暂无邀请。')}</p>}
  </section>
}
type Lobby={roomVoice:boolean,seats:Seat[],creator:boolean,seat:number,seatToken?:string,started:boolean}
export function LobbyPage({t,config}:{t:Translate,config:Config}){
  const path='/api'+location.pathname
  const [table,setTable]=useState<Lobby|null>(null),[email,setEmail]=useState(''),[busy,setBusy]=useState(false)
  const [error,setError]=useState(0),[invited,setInvited]=useState(false)
  const [token,setToken]=useState(''),[attempt,setAttempt]=useState(0)
  const challenge=config.email&&config.siteKey
  useEffect(()=>{
    if(!localStorage.getItem('session')){
      sessionStorage.setItem('afterSignIn',location.pathname)
      location.replace('/signin')
      return
    }
    let live=true
    async function poll(){
      try{
        const info:Lobby=await request(path)
        if(!live)return
        setTable(info)
        if(info.started&&info.seatToken) enterTable(location.pathname.replace('/tables/','/play/')+'?token='+info.seatToken,true)
      }catch(err){if(live)setError(Number(err)||500)}
    }
    void poll()
    const timer=setInterval(poll,800)
    return ()=>{live=false;clearInterval(timer)}
  },[path])
  async function act(action:string,body={}){
    setBusy(true);setError(0);setInvited(false)
    try{
      if(action==='join' && table?.roomVoice) await prepareVoice()
      await request(path+'/'+action,body)
      setTable(await request(path))
      if(action==='invite'){setInvited(true);setEmail('')}
    } catch(err){if(action==='join')leaveVoice();setError(err instanceof MicrophoneError ? -1 : Number(err)||500)}
    finally{setBusy(false);if(action==='invite')setAttempt(n=>n+1)}
  }
  const empty=table?.seats.indexOf('empty')??-1
  return <main className="account"><section className="sheet lobby">
    <h1>{t('Private table','私人牌桌')}</h1>
    {table&&<>
      <ol aria-label={t('seats','座位')}>{table.seats.map((s,i)=><li key={i}>
        <span className="seat-number">{t('Seat ','座位 ')}{i+1}</span>
        <strong>{typeof s==='object'?s.name:s==='bot'?t('bot','机器人'):s==='model'?t('AI player','AI玩家'):t('empty','空位')}</strong>
      </li>)}</ol>
      {table.roomVoice && table.seatToken && <VoiceControls token={table.seatToken} t={t}/>}
      {table.creator?<><form onSubmit={e=>{e.preventDefault();void act('invite',{email,turnstileToken:token})}}>
        <label>{t('Invite by email','邮箱邀请')}<input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label>
        {challenge&&<Challenge key={attempt} siteKey={challenge} language={document.documentElement.lang} onToken={setToken}/>}
        <button disabled={busy||!!challenge&&!token}>{t('Invite','邀请')}</button>
        {invited&&<span role="status">{t('Invitation sent','已发送邀请')}</span>}
      </form>
      <div className="actions">{(['bot','model'] as const).map(kind=><button key={kind} disabled={busy||empty<0}
        onClick={()=>act('seats/next/ai',{kind})}>{kind==='bot'?t('Add bot','添加机器人'):t('Add AI player','添加AI玩家')}</button>)}</div>
      <button className="gold" disabled={busy||empty>=0} onClick={()=>act('start')}>{t('Start match','开始比赛')}</button></>:
      table.seat<0?<button className="gold" disabled={busy} onClick={()=>act('join')}>{t('Join','加入')}</button>:<p>{t('Waiting for the host to start the match.','等待桌主开始比赛。')}</p>}
    </>}
    {!!error&&<p role="alert">{error===-1?microphoneMessage(t):problem(error,t)}</p>}
  </section></main>
}

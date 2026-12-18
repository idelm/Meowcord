import { useEffect, useState } from 'react'
import { Phone, PhoneOff } from 'lucide-react'
import { useApp } from '../model'
import { Avatar } from '../Navigation'
import { groupName } from '../social'

export function CallNotice() {
  const {me, data, users, select, muted, voice} = useApp()
  const [dismissed, dismiss] = useState<string[]>([])
  const call = data.voice.find(v=>v.userId!==me.id && v.joinId &&
    !dismissed.includes(v.joinId) && !muted.includes(v.channelId) &&
    Date.now()-(v.joinedAt||0)<30000 &&
    !data.relationships.some(r=>r.status==='blocked' && r.userId===v.userId) &&
    data.channels.some(c=>c.id===v.channelId && c.type==='dm') &&
    !data.voice.some(other=>other.channelId===v.channelId && other.userId===me.id))
  const id=call?.joinId
  useEffect(()=>{
    if(!id)return
    const timer=window.setTimeout(()=>dismiss(prev=>[...prev.slice(-30),id]),Math.max(0,(call?.joinedAt||0)+30000-Date.now()))
    return ()=>window.clearTimeout(timer)
  },[id])
  if(!call || !id || me.status==='dnd' || voice.channelId || voice.connecting)return null
  const channel=data.channels.find(c=>c.id===call.channelId)!
  const user=users[call.userId]
  if(!user)return null
  const hide=()=>dismiss(prev=>[...prev.slice(-30),id])
  return <section className="incoming-call" aria-label="Incoming call" role="alert">
    <Avatar user={user} size={46}/>
    <div><strong>{channel.group?groupName(channel,users,me.id):user.name}</strong>
      <small>{channel.group?user.name+' started a call':'Incoming voice call'}</small></div>
    <button aria-label="Decline call" title="Decline call" onClick={hide}><PhoneOff size={18}/></button>
    <button aria-label="Answer call" title="Answer call" onClick={()=>{hide();select(call.channelId);void voice.join(call.channelId)}}><Phone size={18}/></button>
  </section>
}

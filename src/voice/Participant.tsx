import { useLayoutEffect, useRef, useState, type ButtonHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../model'
import { hasPermission } from '../permissions/access'

export function Participant({userId,...props}:ButtonHTMLAttributes<HTMLButtonElement> & {userId:string}) {
  const [at,open]=useState<{x:number,y:number}>()
  const trigger=useRef<HTMLButtonElement>(null)
  return <>
    <button {...props} ref={trigger} onContextMenu={e=>{
      e.preventDefault()
      const rect=e.currentTarget.getBoundingClientRect()
      open({x:e.clientX||rect.left,y:e.clientY||rect.bottom})
    }}/>
    {at && createPortal(<VoiceMenu id={userId} at={at} close={restore=>{
      open(undefined)
      if(restore)trigger.current?.focus()
    }}/>,document.body)}
  </>
}

function VoiceMenu({id,at,close}:{id:string,at:{x:number,y:number},close:(restore?:boolean)=>void}) {
  const {voice,users,show,run,me,data,server}=useApp()
  const [mix,setMix]=useState(()=>voice.getMix(id))
  const target=data.voice.find(v=>v.userId===id)
  const current=target && data.channels.find(c=>c.id===target.channelId)
  const moderate=data.voiceModeration && server && current?.serverId===server.id && current.type==='voice' &&
    id!==server.ownerId && hasPermission(server,me.id,'moderate') &&
    (server.ownerId===me.id || !server.roles?.some(r=>r.memberIds.includes(id)&&r.permissions.includes('moderate')))
  const panel=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const element=panel.current!
    const place=()=>{
      element.style.left=Math.max(6,Math.min(at.x,innerWidth-element.offsetWidth-8))+'px'
      element.style.top=Math.max(6,Math.min(at.y,innerHeight-element.offsetHeight-8))+'px'
    }
    place()
    const resize=new ResizeObserver(place)
    resize.observe(element)
    const outside=(e:PointerEvent)=>{if(!element.contains(e.target as Node))close()}
    document.addEventListener('pointerdown',outside,true)
    window.addEventListener('resize',place)
    element.focus({preventScroll:true})
    return ()=>{
      resize.disconnect()
      document.removeEventListener('pointerdown',outside,true)
      window.removeEventListener('resize',place)
    }
  },[at])
  const change=(next:typeof mix)=>{voice.setMix(id,next);setMix(next)}
  const restrict=(action:string,enabled:boolean)=>{
    close()
    void run('moderateVoice',{action,enabled,id,channelId:target?.channelId,joinId:target?.joinId})
  }
  return <div ref={panel} role="dialog" tabIndex={-1} className="voice-options" aria-label="Voice controls"
    onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();close(true)}}}>
    <strong>{users[id]?.name}</strong>
    <button onClick={()=>{close();show({kind:'profile',user:users[id]})}}>View profile</button>
    {me.id===id ? <>
      <button onClick={voice.toggleMute}>{voice.muted?'Unmute microphone':'Mute microphone'}</button>
      <button onClick={voice.toggleDeafen}>{voice.deafened?'Undeafen':'Deafen'}</button>
    </>:<>
      <label>User volume <b>{mix.volume}%</b>
        <input aria-label="User volume" type="range" value={mix.volume} min="0" max="100"
          onChange={e=>change({...mix,volume:Number(e.target.value)})}/>
      </label>
      <button onClick={()=>change({...mix,muted:!mix.muted})}>{mix.muted?'Unmute for me':'Mute for me'}</button>
      <button onClick={()=>change({volume:100,muted:false})}>Reset volume</button>
      {moderate&&<><small>Moderation · this call</small>
        <button onClick={()=>restrict('mute',!target?.serverMuted)}>{target?.serverMuted?'Remove server mute':'Server mute'}</button>
        <button onClick={()=>restrict('deafen',!target?.serverDeafened)}>{target?.serverDeafened?'Remove server deafen':'Server deafen'}</button>
      </>}
    </>}
  </div>
}

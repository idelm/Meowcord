import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Maximize2, Minimize2, Mic, MicOff, PhoneOff, ScreenShare, ScreenShareOff, Video, VideoOff } from 'lucide-react'
import { useApp } from '../model'
import { Avatar, Icon } from '../Navigation'
import { groupName } from '../social'
import { Preview } from './index'
import { Participant } from './Participant'
import './stage.css'

export function Stage() {
  const {data, users, me, voice, channel} = useApp()
  const room=data.channels.find(c=>c.id===voice.channelId)
  if(!room || (room.id!==channel.id && (!room.serverId || room.serverId!==channel.serverId)))return null
  return <CallGrid key={room.id} title={room.group ? groupName(room,users,me.id):room.name || 'Voice call'}/>
}

function CallGrid({title}:{title:string}) {
  const {voice, data, me, users, channel}=useApp()
  const peers=data.voice.filter(v=>v.channelId===voice.channelId)
  const screens=voice.screens.filter(s=>!s.camera)
  const [compact,collapse]=useState<boolean>()
  const [expanded,expand]=useState(false)
  const [focused,focus]=useState<string>()
  const container=useRef<HTMLElement>(null)
  const mini=!expanded && (compact ?? (!voice.screens.length && channel.type!=='dm'))
  const tiles=[
    ...screens.map(s=>({id:s.userId+'-screen', userId:s.userId, screen:true, track:s.track})),
    ...peers.map(peer=>({id:peer.userId,userId:peer.userId,screen:false,
      track:voice.screens.find(s=>s.camera && s.userId===peer.userId)?.track})),
  ]
  const selected=tiles.find(t=>t.id===focused)
  useEffect(()=>{
    if(!expanded && !focused) return
    const close=(event:KeyboardEvent)=>{
      if(event.key==='Escape'&&!document.querySelector('dialog[open]')){
        if(focused)focus(undefined)
        else expand(false)
      }
    }
    window.addEventListener('keydown',close)
    return ()=>window.removeEventListener('keydown',close)
  },[expanded,focused])
  return <section ref={container} className={'call-stage'+(mini?' mini':'')+(expanded?' big':'')} aria-label="Call participants">
    <div className="call-controls">
      <button className="call-caption" aria-expanded={!mini} title={mini?'Show participants':'Hide participants'}
        onClick={()=>{collapse(!mini);expand(false)}}>
        {mini?<ChevronDown size={16}/>:<ChevronUp size={16}/>}<strong>{title}</strong>
        <span>{peers.length}</span>
      </button>
      <Icon label={voice.muted?'Enable call mic':'Mute call mic'} onClick={voice.toggleMute}>
        {voice.muted?<MicOff/>:<Mic/>}
      </Icon>
      <Icon label={voice.camera?'Stop video':'Start video'} aria-pressed={voice.camera} onClick={voice.toggleCamera} disabled={voice.requestingCamera}>
        {voice.camera?<Video/>:<VideoOff/>}
      </Icon>
      <Icon label={voice.sharing?'End screen share':'Share my screen'} aria-pressed={voice.sharing}
        disabled={voice.requestingScreen} onClick={voice.toggleScreen}>
        {voice.sharing?<ScreenShareOff/>:<ScreenShare/>}
      </Icon>
      <Icon label={expanded?'Restore call':'Expand call'} onClick={()=>expand(!expanded)}>
        {expanded?<Minimize2/>:<Maximize2/>}
      </Icon>
      <Icon label="Leave call" className="hang-up" onClick={voice.leave}><PhoneOff/></Icon>
    </div>
    {!mini && <div className="call-tiles" style={{'--tile-count':Math.min(4,selected?1:tiles.length)} as React.CSSProperties}>
      {(selected?[selected]:tiles).map(tile=>{
        const person=users[tile.userId]
        if(!person)return null
        const peer=peers.find(p=>p.userId===tile.userId)
        const label=tile.screen?person.name+'’s screen':person.name
        const speaking=me.id===tile.userId ? voice.speaking : peer?.speaking && !peer.muted
        return <Participant userId={tile.userId} key={tile.id} className={'call-tile'+(speaking&&!tile.screen?' speaking':'')+
          (me.id===tile.userId && !tile.screen?' local':'')}
          onClick={()=>focus(selected?undefined:tile.id)}
          aria-label={(selected?'Show everyone':'Focus '+label)}
          style={{'--tile-color':person.color} as React.CSSProperties}>
          {tile.track?<Preview track={tile.track}/>:<Avatar user={person} size={58}/>}
          <span className="tile-name">{peer?.muted&&!tile.screen&&<MicOff size={13}/>}{label}</span>
          {tile.screen&&<span className="screen-badge">LIVE</span>}
        </Participant>
      })}
    </div>}
  </section>
}

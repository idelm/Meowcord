import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { CircleAlert, Maximize2, MonitorPlay, PhoneOff, ScreenShare, ScreenShareOff, Signal, Volume2, Video, VideoOff, X } from 'lucide-react'
import type { Socket } from 'socket.io-client'
import { VoiceRoom, type VoiceMember } from './VoiceRoom'
import './voice.css'

type Options = {
  iceServers?: RTCIceServer[]
  socket?: Socket | null
  userId?: string | null
  members?: VoiceMember[] | null
  onError?: (message: string) => void
}

export function useVoice({ socket, userId, members, onError, iceServers }: Options) {
  const room = useMemo(() => new VoiceRoom(socket, userId), [socket, userId])
  const voice = useSyncExternalStore(room.subscribe, room.snapshot)
  useEffect(() => room.attach(), [room])
  useEffect(() => {room.iceServers = iceServers || []}, [room,iceServers])
  useEffect(() => { room.onError = onError ?? (() => {}) }, [room, onError])
  useEffect(() => room.sync(members ?? []), [room, members])
  return {
    ...voice, userId: room.userId,
    join: room.join, leave: room.leave,
    getMix:room.getMix, setMix:room.setMix,
    toggleMute: room.toggleMute, toggleDeafen: room.toggleDeafen,
    toggleScreen: room.toggleScreen, resumeAudio: room.resumeAudio,
    toggleCamera:room.toggleCamera, traffic:room.traffic, toggleEconomy:room.toggleEconomy,
  }
}

export type Voice = ReturnType<typeof useVoice>

type PanelProps = {
  voice: Voice
  channelName?: string
  getName?: (userId: string) => string | undefined
}

export function VoicePanel({ voice, channelName, getName }: PanelProps) {
  const [watching, watch] = useState<MediaStreamTrack | null>(null)
  const selected = voice.screens.find(screen => screen.track === watching)
  useEffect(() => { if (!selected) watch(null) }, [selected])
  if (!voice.channelId && !voice.connecting) return null
  const label = (id: string,camera?:boolean) => (id === voice.userId ? 'Your ' : (getName?.(id) ?? 'Member') + '’s ') + (camera?'camera':'screen')
  return <section className="voice-panel" aria-label="Voice controls">
    <div className="voice-heading">
      <div>
        <strong className={voice.connectionIssue ? 'voice-issue' : undefined} role="status">
          {voice.connectionIssue ? <CircleAlert size={16} /> : <Signal size={17} strokeWidth={3} />}
          {voice.connecting ? 'Connecting…' : voice.connectionIssue ? 'Connection issue' : 'Voice connected'}
        </strong>
        <div title={channelName}>{channelName || 'Voice call'}</div>
      </div>
      <button onClick={voice.leave} title="Disconnect" aria-label="Disconnect"><PhoneOff size={18} /></button>
    </div>
    {voice.requestingMic && <small>Allow microphone access to speak.</small>}
    {voice.connectionIssue && <small>Voice couldn’t reach everyone. Rejoin to try again.</small>}
    {voice.playbackBlocked && !voice.deafened && <button onClick={voice.resumeAudio}>
      <Volume2 size={16} /> Enable audio
    </button>}
    {voice.channelId && <>
      <Traffic voice={voice}/>
      <button className={voice.camera ? 'voice-stop' : undefined} disabled={voice.requestingCamera} onClick={voice.toggleCamera}>
        {voice.camera ? <VideoOff size={16}/> : <Video size={16}/>}
        {voice.camera ? 'Turn off camera' : 'Turn on camera'}
      </button>
      <button className={voice.sharing ? 'voice-stop' : undefined}
      disabled={voice.requestingScreen} onClick={voice.toggleScreen}>
      {voice.sharing ? <ScreenShareOff size={16} /> : <ScreenShare size={16} />}
      {voice.sharing ? 'Stop sharing' : 'Share screen'}
    </button></>}
    {!!voice.screens.length && <div className="voice-thumbs">
      {voice.screens.map(({ track, userId,camera }) => <button key={track.id} title={label(userId,camera)} onClick={() => watch(track)}>
        <Preview track={track}/><span>{label(userId,camera)}</span>
      </button>)}
    </div>}
    {selected && createPortal(<Screen title={label(selected.userId,selected.camera)} track={selected.track}
      close={() => watch(null)} />, document.body)}
  </section>
}

export function Preview({track}:{track:MediaStreamTrack}) {
  const player = useRef<HTMLVideoElement>(null)
  useEffect(()=>{
    const video=player.current!
    video.srcObject=new MediaStream([track])
    return ()=>{video.srcObject=null}
  },[track])
  return <video autoPlay playsInline muted ref={player}/>
}
function Traffic({voice}:{voice:Voice}) {
  const [rate,setRate]=useState('Measuring…')
  const [estimate,setEstimate]=useState('')
  useEffect(()=>{
    let done=false, timer:number, last=0
    let prev:Awaited<ReturnType<Voice['traffic']>>=[]
    const format=(bytes:number,ms:number)=>bytes*8/ms>=1000 ? (bytes*8/ms/1000).toFixed(1)+' Mbps' : Math.round(bytes*8/ms)+' kbps'
    const sample=async()=>{
      try {
        const rows=await voice.traffic()
        if(done)return
        const now=performance.now()
        let up=0, down=0
        for(const row of rows) {
          const p=prev.find(t=>t.id===row.id)
          if(p){up+=Math.max(row.up-p.up,0);down+=Math.max(row.down-p.down,0)}
        }
        if(!rows.length) {
          setRate('Waiting for others')
          setEstimate('')
        } else if(last){
          const elapsed=now-last
          setRate('↑ '+format(up,elapsed)+'   ↓ '+format(down,elapsed)+(rows.some(r=>r.relay)?' · Relay':''))
          const hourly=(up+down)*3.6/elapsed
          const volume=hourly>=1000 ? (hourly/1000).toFixed(2)+' GB' : Math.round(hourly)+' MB'
          setEstimate('About '+volume+' per hour at this rate, including upload and download.')
        }
        prev=rows
        last=now
      } catch {if(!done)setRate('Stats unavailable')}
      if(!done)timer=window.setTimeout(sample,2000)
    }
    void sample()
    return ()=>{done=true;clearTimeout(timer)}
  },[voice.traffic,voice.channelId])
  return <div className="voice-traffic">
    <details>
      <summary title="Show estimated call data usage"><span>{rate}</span></summary>
      <p>{estimate || 'Usage estimates appear when someone joins you.'}</p>
      <p>Video goes to each participant. Low data video reduces the quality of your outgoing camera and screen share.</p>
    </details>
    <label title="Reduce outgoing camera and screen sharing quality">
      <input type="checkbox" checked={voice.economy} onChange={voice.toggleEconomy}/>Low data video
    </label>
  </div>
}

function Screen({ track, title, close }: { track: MediaStreamTrack, title: string, close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const player = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const panel = dialog.current!
    const video = player.current!
    video.srcObject = new MediaStream([track])
    panel.showModal()
    return () => { panel.close(); video.srcObject = null }
  }, [track])
  return <dialog className="voice-screen" ref={dialog} aria-label={title} onCancel={close}>
    <div>
      <MonitorPlay size={18} /> <span>{title}</span>
      {document.fullscreenEnabled && <button title="Full screen" aria-label="Full screen"
        onClick={() => void player.current?.requestFullscreen()}><Maximize2 size={18} /></button>}
      <button onClick={close} title="Close" aria-label="Close"><X size={21} /></button>
    </div>
    <video autoPlay playsInline muted ref={player} />
  </dialog>
}

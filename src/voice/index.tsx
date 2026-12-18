import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { CircleAlert, Maximize2, MonitorPlay, PhoneOff, ScreenShare, ScreenShareOff, Signal, Volume2, X } from 'lucide-react'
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
    toggleMute: room.toggleMute, toggleDeafen: room.toggleDeafen,
    toggleScreen: room.toggleScreen, resumeAudio: room.resumeAudio,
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
  const label = (id: string) => id === voice.userId ? 'Your screen' : (getName?.(id) ?? 'Member') + '’s screen'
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
    {voice.channelId && <button className={voice.sharing ? 'voice-stop' : undefined}
      disabled={voice.requestingScreen} onClick={voice.toggleScreen}>
      {voice.sharing ? <ScreenShareOff size={16} /> : <ScreenShare size={16} />}
      {voice.sharing ? 'Stop sharing' : 'Share screen'}
    </button>}
    {voice.screens.map(({ track, userId }) => <button key={userId} onClick={() => watch(track)}>
      <MonitorPlay size={16} /> <span>{label(userId)}</span>
    </button>)}
    {selected && createPortal(<Screen title={label(selected.userId)} track={selected.track}
      close={() => watch(null)} />, document.body)}
  </section>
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

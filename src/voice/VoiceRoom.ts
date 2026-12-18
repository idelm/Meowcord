import type { Socket } from 'socket.io-client'
import { Peer, type Signal } from './Peer'

export type VoiceMember = {
  channelId: string
  userId: string
  socketId?: string
  joinId?: string
  sharing?: boolean
}

type Screen = { userId: string, track: MediaStreamTrack }

type Snapshot = {
  channelId: string | null
  connecting: string | null
  muted: boolean
  deafened: boolean
  speaking: boolean
  sharing: boolean
  requestingMic: boolean
  requestingScreen: boolean
  playbackBlocked: boolean
  connectionIssue: boolean
  screens: Screen[]
}

// Owns all media resources for one signed-in client, independently of which
// text channel, server, or sidebar is currently visible.
export class VoiceRoom {
  iceServers: RTCIceServer[] = []
  private socket: Socket | null | undefined
  readonly userId: string
  private listeners = new Set<() => void>()
  private members: VoiceMember[] = []
  private peers = new Map<string, Peer>()
  private pendingSignals = new Map<string, Signal[]>()
  private session = 0
  private seenSelf = false
  private joinId?: string
  private microphone: MediaStreamTrack | null = null
  private screen: MediaStreamTrack | null = null
  private stopMeter: (() => void) | null = null
  private wantsMute = false
  private state: Snapshot = {
    channelId: null, connecting: null, muted: false, deafened: false,
    speaking: false, sharing: false, requestingMic: false, requestingScreen: false,
    playbackBlocked: false, connectionIssue: false, screens: [],
  }
  onError: (message: string) => void = () => {}

  constructor(socket?: Socket | null, userId?: string | null) {
    this.socket = socket
    this.userId = userId ?? ''
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  snapshot = () => this.state

  private update(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach(listener => listener())
  }

  attach() {
    const socket = this.socket
    socket?.on('signal', this.receive)
    socket?.on('disconnect', this.disconnect)
    window.addEventListener('pagehide', this.leave)
    return () => {
      window.removeEventListener('pagehide', this.leave)
      socket?.off('signal', this.receive)
      socket?.off('disconnect', this.disconnect)
      this.leave()
    }
  }

  private disconnect = () => {
    if (this.state.channelId || this.state.connecting) {
      this.leave()
      this.onError('Voice disconnected. Rejoin when your connection returns.')
    }
  }

  private receive = ({ from, data }: { from: string, data: Signal }) => {
    const channelId = this.state.channelId ?? this.state.connecting
    if (!channelId || data?.channelId !== channelId || from === this.userId) return
    const peer = this.peers.get(from)
    if (peer && peer.joinId === data.fromJoin && this.joinId === data.toJoin) peer.receive(data)
    else {
      // The other browser may process the member list before React does.
      const pending = this.pendingSignals.get(from) ?? []
      if (pending.length < 64) pending.push(data)
      this.pendingSignals.set(from, pending)
    }
  }

  sync(members: VoiceMember[]) {
    this.members = members
    const { channelId } = this.state
    if (!channelId) return
    const present = members.filter(m => m.channelId === channelId)
    const me = present.find(m => m.userId === this.userId)
    // Ignore snapshots that predate our join acknowledgement. In particular,
    // a fast leave/rejoin may still be rendering the old session.
    if (!me || (me.socketId && me.socketId !== this.socket?.id) || me.joinId !== this.joinId) {
      if (this.seenSelf) this.leave()
      return
    }
    this.seenSelf = true
    for (const [id, peer] of this.peers) {
      // A leave and immediate rejoin can land in the same React update.
      if (!present.some(m => m.userId === id && m.joinId === peer.joinId)) {
        peer.close()
        this.peers.delete(id)
      }
    }
    for (const { userId, joinId } of present) {
      if (userId === this.userId || this.peers.has(userId)) continue
      const peer = new Peer({
        iceServers: this.iceServers,
        channelId, joinId,
        send: signal => this.socket?.emit('signal', {
          to: userId, data: { ...signal, fromJoin: me.joinId, toJoin: joinId },
        }),
        changed: this.peerChanged,
        microphone: () => this.microphone,
        screen: () => this.screen,
        deafened: this.state.deafened,
      })
      this.peers.set(userId, peer)
      if (this.userId < userId) peer.offer()
      this.pendingSignals.get(userId)?.forEach(signal => {
        if (signal.fromJoin === joinId && signal.toJoin === me.joinId) peer.receive(signal)
      })
      this.pendingSignals.delete(userId)
    }
    this.peerChanged()
  }

  private peerChanged = () => {
    const screens: Screen[] = []
    if (this.screen) screens.push({ userId: this.userId, track: this.screen })
    let playbackBlocked = false
    let connectionIssue = false
    for (const [userId, peer] of this.peers) {
      playbackBlocked ||= peer.playbackBlocked
      connectionIssue ||= peer.state === 'failed' || peer.state === 'disconnected'
      if (peer.video && this.members.some(m => m.userId === userId && m.sharing)) {
        screens.push({ userId, track: peer.video })
      }
    }
    const prev = this.state
    if (playbackBlocked !== prev.playbackBlocked || connectionIssue !== prev.connectionIssue ||
        screens.length !== prev.screens.length || screens.some((s, i) => prev.screens[i].track !== s.track)) {
      this.update({ screens, playbackBlocked, connectionIssue })
    }
  }

  resumeAudio = () => this.peers.forEach(peer => { void peer.play() })

  join = async (channelId: string) => {
    if (this.state.channelId === channelId || this.state.connecting === channelId) return
    if (!this.socket?.connected || !this.userId) return this.onError('Reconnect to join voice.')
    if (typeof RTCPeerConnection === 'undefined') return this.onError('This browser does not support voice.')
    this.leave()
    const session = this.session
    this.update({ connecting: channelId })
    try {
      const result = await this.socket.timeout(8000).emitWithAck('voice', {
        channelId, muted: true, deafened: this.state.deafened, speaking: false, sharing: false,
      })
      if (session !== this.session) return
      if (!result?.ok) {
        this.update({ connecting: null })
        return this.onError(result?.error ?? 'Unable to join voice.')
      }
      this.joinId = result.joinId
    } catch {
      if (session !== this.session) return
      this.leave()
      return this.onError('Could not reach the voice channel. Try again.')
    }
    this.update({ connecting: null, channelId, muted: true })
    this.sync(this.members)
    this.syncMicrophone()
  }

  leave = () => {
    if (!this.state.channelId && !this.state.connecting) return
    this.session++
    if (this.socket?.connected) this.socket.emit('voice', { channelId: null })
    this.seenSelf = false
    this.joinId = undefined
    this.stopMeter?.()
    this.stopMeter = null
    this.microphone?.stop()
    this.microphone = null
    this.screen?.stop()
    this.screen = null
    this.peers.forEach(peer => peer.close())
    this.peers.clear()
    this.pendingSignals.clear()
    this.update({
      connecting: null, channelId: null, speaking: false, sharing: false,
      muted: this.wantsMute || this.state.deafened, requestingMic: false,
      requestingScreen: false, playbackBlocked: false, connectionIssue: false, screens: [],
    })
  }

  private announce() {
    const { channelId, muted, deafened, speaking, sharing } = this.state
    if (channelId && this.socket?.connected) {
      this.socket.emit('voice', { channelId, muted, deafened, speaking, sharing })
    }
  }

  toggleMute = () => {
    this.wantsMute = this.state.requestingMic || !this.state.muted
    if (this.state.deafened) this.toggleDeafen()
    else this.syncMicrophone()
  }

  toggleDeafen = () => {
    const deafened = !this.state.deafened
    this.peers.forEach(peer => peer.deafen(deafened))
    this.update({ deafened })
    this.syncMicrophone()
  }

  private syncMicrophone() {
    const canSpeak = !this.wantsMute && !this.state.deafened
    const muted = !canSpeak || (!!this.state.channelId && !this.microphone)
    if (this.microphone) this.microphone.enabled = !muted
    this.update({ muted, speaking: !muted && this.state.speaking })
    this.announce()
    if (canSpeak && this.state.channelId && !this.microphone && !this.state.requestingMic) {
      void this.openMicrophone()
    }
  }

  private async openMicrophone() {
    const session = this.session
    this.update({ requestingMic: true })
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      const [track] = stream.getAudioTracks()
      if (session !== this.session || this.wantsMute || this.state.deafened) {
        track.stop()
        return
      }
      this.microphone = track
      track.onended = () => {
        if (track !== this.microphone) return
        this.microphone = null
        this.stopMeter?.()
        this.wantsMute = true
        this.syncMicrophone()
        this.onError('Microphone disconnected. Unmute to try again.')
      }
      this.syncMicrophone()
      this.peers.forEach(peer => peer.syncTracks())
      this.startMeter(stream)
    } catch {
      if (session !== this.session) return
      this.wantsMute = true
      this.onError(window.isSecureContext
        ? 'Joined muted. Check your microphone and site permissions, then unmute to try again.'
        : 'Joined muted. Microphone access requires HTTPS or localhost.')
    } finally {
      if (session === this.session) this.update({ requestingMic: false })
    }
  }

  private startMeter(stream: MediaStream) {
    // Speech activity is local only. Send a boolean on transitions.
    try {
      const ctx = new AudioContext()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      ctx.createMediaStreamSource(stream).connect(analyser)
      const samples = new Float32Array(analyser.fftSize)
      let lastSpeech = -Infinity
      const timer = window.setInterval(() => {
        if (this.state.muted) return
        analyser.getFloatTimeDomainData(samples)
        let power = 0
        for (const value of samples) power += value * value
        if (power / samples.length > 0.00036) lastSpeech = performance.now()
        const speaking = performance.now() - lastSpeech < 350
        if (speaking !== this.state.speaking) {
          this.update({ speaking })
          this.announce()
        }
      }, 90)
      this.stopMeter = () => { clearInterval(timer); void ctx.close() }
    } catch { /* Voice works without a volume meter. */ }
  }

  toggleScreen = async () => {
    if (!this.state.channelId || this.state.requestingScreen) return
    if (this.screen) return this.setScreen(null)
    if (!navigator.mediaDevices?.getDisplayMedia) return this.onError('Screen sharing is unavailable in this browser.')
    const session = this.session
    this.update({ requestingScreen: true })
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 24, max: 30 } }, audio: false,
      })
      const [track] = stream.getVideoTracks()
      if (session !== this.session) return track.stop()
      track.onended = () => { if (this.screen === track) this.setScreen(null) }
      this.setScreen(track)
    } catch (error) {
      if (session === this.session && !(error instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(error.name))) {
        this.onError('Could not share this screen. Check your browser permissions.')
      }
    } finally {
      if (session === this.session) this.update({ requestingScreen: false })
    }
  }

  private setScreen(track: MediaStreamTrack | null) {
    this.screen?.stop()
    this.screen = track
    this.peers.forEach(peer => peer.syncTracks())
    this.update({ sharing: !!track })
    this.peerChanged()
    this.announce()
  }
}

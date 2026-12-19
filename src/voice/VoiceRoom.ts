import type { Socket } from 'socket.io-client'
import { Peer, type Signal } from './Peer'

export type VoiceMember = {
  channelId: string
  userId: string
  socketId?: string
  joinId?: string
  serverMuted?: boolean
  serverDeafened?: boolean
  sharing?: boolean
  camera?: boolean
}

type Screen = { userId: string, track: MediaStreamTrack, camera?: boolean }

type Snapshot = {
  channelId: string | null
  connecting: string | null
  muted: boolean
  deafened: boolean
  speaking: boolean
  sharing: boolean
  requestingMic: boolean
  requestingScreen: boolean
  requestingCamera: boolean
  camera: boolean
  economy: boolean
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
  private camera: MediaStreamTrack | null = null
  private stopMeter: (() => void) | null = null
  private wantsMute = false
  private serverMuted=false
  private serverDeafened=false
  private mixes=new Map<string,{volume:number,muted:boolean}>()
  private state: Snapshot = {
    channelId: null, connecting: null, muted: false, deafened: false,
    speaking: false, sharing: false, requestingMic: false, requestingScreen: false,
    playbackBlocked: false, connectionIssue: false, screens: [],
    requestingCamera: false, camera: false, economy: false,
  }
  onError: (message: string) => void = () => {}

  constructor(socket?: Socket | null, userId?: string | null) {
    this.socket = socket
    this.userId = userId ?? ''
    this.state.economy = localStorage.getItem('meowcord-low-data:'+this.userId)==='1'
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  snapshot = () => this.state

  getMix = (id:string) => {
    let mix=this.mixes.get(id)
    if(!mix) {
      mix={volume:100,muted:false}
      try {
        const saved=JSON.parse(localStorage.getItem('meowcord-mix:'+this.userId+':'+id)??'null')
        if(Number.isFinite(saved?.volume))mix={volume:Math.min(100,Math.max(0,saved.volume)),muted:saved.muted===true}
      } catch { /* Private browsing without storage */ }
      this.mixes.set(id,mix)
    }
    return mix
  }

  setMix = (id:string,mix:{volume:number,muted:boolean}) => {
    this.mixes.set(id,mix)
    this.applyMix(id)
    try { localStorage.setItem('meowcord-mix:'+this.userId+':'+id,JSON.stringify(mix)) } catch { /* Current tab only */ }
  }

  private applyMix(id:string) {
    const member=this.members.find(m=>m.userId===id)
    const mix=this.getMix(id)
    const peer=this.peers.get(id)
    peer?.setPlayback(mix.volume,mix.muted || !!member?.serverMuted || !!member?.serverDeafened)
    peer?.setListenerBlocked(!!member?.serverDeafened)
  }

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
    if(!!me.serverMuted!==this.serverMuted || !!me.serverDeafened!==this.serverDeafened) {
      this.serverMuted=!!me.serverMuted
      this.serverDeafened=!!me.serverDeafened
      if(this.serverMuted || this.serverDeafened) {
        this.wantsMute=true
        if(this.serverDeafened) {
          this.peers.forEach(peer=>peer.deafen(true))
          this.update({deafened:true})
        }
        this.syncMicrophone()
        this.onError(this.serverDeafened?'A moderator deafened you for this call.':'A moderator muted you for this call.')
      } else this.onError('Voice restriction lifted. Unmute when ready.')
    }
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
        camera: () => this.camera,
        economy: () => this.state.economy,
        deafened: this.state.deafened,
      })
      this.peers.set(userId, peer)
      if (this.userId < userId) peer.offer()
      this.pendingSignals.get(userId)?.forEach(signal => {
        if (signal.fromJoin === joinId && signal.toJoin === me.joinId) peer.receive(signal)
      })
      this.pendingSignals.delete(userId)
    }
    this.peers.forEach((_,id)=>this.applyMix(id))
    this.peerChanged()
  }

  private peerChanged = () => {
    const screens: Screen[] = []
    if (this.screen) screens.push({ userId: this.userId, track: this.screen })
    if (this.camera) screens.push({ userId: this.userId, track: this.camera, camera: true })
    let playbackBlocked = false
    let connectionIssue = false
    for (const [userId, peer] of this.peers) {
      playbackBlocked ||= peer.playbackBlocked
      connectionIssue ||= peer.state === 'failed' || peer.state === 'disconnected'
      if (peer.video && this.members.some(m => m.userId === userId && m.sharing)) {
        screens.push({ userId, track: peer.video })
      }
      if (peer.camera && this.members.some(m=>m.userId===userId && m.camera)) {
        screens.push({userId, track:peer.camera, camera:true})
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
        channelId, muted: true, deafened: this.state.deafened, speaking: false, sharing: false, camera:false,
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
    this.serverMuted=this.serverDeafened=false
    this.joinId = undefined
    this.stopMeter?.()
    this.stopMeter = null
    this.microphone?.stop()
    this.microphone = null
    this.screen?.stop()
    this.screen = null
    this.camera?.stop()
    this.camera = null
    this.peers.forEach(peer => peer.close())
    this.peers.clear()
    this.pendingSignals.clear()
    this.update({
      connecting: null, channelId: null, speaking: false, sharing: false,
      muted: this.wantsMute || this.state.deafened, requestingMic: false,
      requestingScreen: false, requestingCamera:false, camera:false, playbackBlocked: false, connectionIssue: false, screens: [],
    })
  }

  private announce() {
    const { channelId, muted, deafened, speaking, sharing, camera } = this.state
    if (channelId && this.socket?.connected) {
      this.socket.emit('voice', { channelId, muted, deafened, speaking, sharing, camera })
    }
  }

  toggleMute = () => {
    if(this.serverMuted || this.serverDeafened)return this.onError('A moderator muted you for this call.')
    this.wantsMute = this.state.requestingMic || !this.state.muted
    if (this.state.deafened) this.toggleDeafen()
    else this.syncMicrophone()
  }

  toggleDeafen = () => {
    if(this.serverDeafened)return this.onError('A moderator deafened you for this call.')
    const deafened = !this.state.deafened
    this.peers.forEach(peer => peer.deafen(deafened))
    this.update({ deafened })
    this.syncMicrophone()
  }

  private syncMicrophone() {
    const canSpeak = !this.wantsMute && !this.state.deafened && !this.serverMuted && !this.serverDeafened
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
    // Keep the analyser connected to a silent sink. Some browsers suspend
    // unconsumed graphs or require another user gesture after mic permission.
    try {
      const ctx = new AudioContext()
      const analyser = ctx.createAnalyser()
      const source = ctx.createMediaStreamSource(stream)
      const sink = ctx.createGain()
      sink.gain.value = 0
      analyser.fftSize = 2048
      source.connect(analyser).connect(sink).connect(ctx.destination)
      const resume = () => { if (ctx.state === 'suspended') void ctx.resume().catch(()=>{}) }
      resume()
      window.addEventListener('pointerdown',resume)
      window.addEventListener('keydown',resume)
      const samples = new Float32Array(analyser.fftSize)
      let lastSpeech = -Infinity
      let floor = 0.0005
      const timer = window.setInterval(() => {
        if (this.state.muted || this.state.deafened) { lastSpeech = -Infinity; return }
        analyser.getFloatTimeDomainData(samples)
        let power = 0
        for (const value of samples) power += value * value
        const rms = Math.sqrt(power / samples.length)
        const now = performance.now()
        // Measure background sound in pauses, with a fast drop in silence.
        // A quieter second threshold avoids flicker between syllables.
        const threshold = Math.max(0.002, floor * 2.8)
        const voiced = rms > threshold * (this.state.speaking ? 0.72 : 1)
        if (voiced) lastSpeech = now
        // Never train the noise floor on a sustained word or quiet sentence.
        if (!voiced) floor += (Math.min(0.008, rms) - floor) * (rms < floor ? 0.25 : 0.04)
        const speaking = now - lastSpeech < 430
        if (speaking !== this.state.speaking) {
          this.update({ speaking })
          this.announce()
        }
      }, 50)
      this.stopMeter = () => {
        window.removeEventListener('pointerdown',resume)
        window.removeEventListener('keydown',resume)
        clearInterval(timer)
        source.disconnect()
        void ctx.close()
      }
    } catch { /* Voice works without a volume meter. */ }
  }

  traffic = async () => Promise.all([...this.peers.entries()].map(async ([id,peer]) => ({
    id:id+':'+peer.joinId, ...await peer.traffic()
  })))

  private cameraQuality():MediaTrackConstraints {
    return this.state.economy
      ? {width:{ideal:480},height:{ideal:270},frameRate:{ideal:15,max:15}}
      : {width:{ideal:1280},height:{ideal:720},frameRate:{ideal:24,max:30}}
  }

  toggleEconomy = () => {
    const economy = !this.state.economy
    this.update({economy})
    localStorage.setItem('meowcord-low-data:'+this.userId,economy?'1':'0')
    this.peers.forEach(p=>p.syncTracks())
    this.camera?.applyConstraints(this.cameraQuality()).catch(()=>{})
    this.screen?.applyConstraints({frameRate:{max:economy?10:30}}).catch(()=>{})
  }

  toggleCamera = async () => {
    if (!this.state.channelId || this.state.requestingCamera) return
    if (this.camera) return this.setCamera(null)
    const session = this.session
    this.update({requestingCamera:true})
    try {
      const stream = await navigator.mediaDevices.getUserMedia({video:this.cameraQuality(),audio:false})
      const [track] = stream.getVideoTracks()
      if (session!==this.session) return track.stop()
      track.onended=()=>{if(this.camera===track)this.setCamera(null)}
      this.setCamera(track)
    } catch {
      if(session===this.session) this.onError('Cannot open the camera. Check your device and browser permissions.')
    } finally {
      if(session===this.session) this.update({requestingCamera:false})
    }
  }

  private setCamera(track:MediaStreamTrack|null) {
    this.camera?.stop()
    this.camera = track
    this.peers.forEach(p=>p.syncTracks())
    this.update({camera:!!track})
    this.peerChanged()
    this.announce()
  }

  toggleScreen = async () => {
    if (!this.state.channelId || this.state.requestingScreen) return
    if (this.screen) return this.setScreen(null)
    if (!navigator.mediaDevices?.getDisplayMedia) return this.onError('Screen sharing is unavailable in this browser.')
    const session = this.session
    this.update({ requestingScreen: true })
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: this.state.economy ? {ideal:10,max:10} : { ideal:24,max:30 } }, audio: false,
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

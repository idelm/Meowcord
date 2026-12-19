export type Signal = {
  channelId: string
  fromJoin?: string
  toJoin?: string
  description?: RTCSessionDescriptionInit
  candidate?: RTCIceCandidateInit
}

type Options = {
  iceServers?: RTCIceServer[]
  channelId: string
  joinId?: string
  send: (data: Signal) => void
  changed: () => void
  microphone: () => MediaStreamTrack | null
  screen: () => MediaStreamTrack | null
  camera: () => MediaStreamTrack | null
  economy: () => boolean
  deafened: boolean
}

// Stable transceiver order means screen sharing and the camera can coexist
// without renegotiating or interrupting voice when a track starts or stops.
export class Peer {
  readonly joinId?: string
  private readonly pc: RTCPeerConnection
  private readonly audio = new Audio()
  private readonly options: Options
  private queue = Promise.resolve()
  private candidates: RTCIceCandidateInit[] = []
  private closed = false
  private cannotListen = false
  private failed = false
  playbackBlocked = false
  video: MediaStreamTrack | null = null
  camera: MediaStreamTrack | null = null

  constructor(options: Options) {
    this.pc = new RTCPeerConnection({iceServers: options.iceServers || []})
    this.options = options
    this.joinId = options.joinId
    this.audio.muted = options.deafened
    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate && !this.closed) {
        options.send({ channelId: options.channelId, candidate: candidate.toJSON() })
      }
    }
    this.pc.onconnectionstatechange = options.changed
    this.pc.ontrack = ({ track, transceiver }) => {
      if (this.closed) return
      if (track.kind === 'audio') {
        this.audio.srcObject = new MediaStream([track])
        void this.play()
      } else {
        const videos = this.pc.getTransceivers().filter(t=>t.receiver.track.kind==='video')
        if (transceiver===videos[0]) this.video = track
        else this.camera = track
        options.changed()
      }
    }
  }

  get state(): RTCPeerConnectionState {
    return this.failed ? 'failed' : this.pc.connectionState
  }

  async play() {
    if (!this.audio.srcObject || this.closed) return
    try {
      await this.audio.play()
      this.playbackBlocked = false
    } catch {
      this.playbackBlocked = true
    }
    if (!this.closed) this.options.changed()
  }

  deafen(value: boolean) {
    this.audio.muted = value
    if (!value) void this.play()
  }

  setPlayback(volume:number, muted:boolean) {
    this.audio.volume = muted ? 0 : Math.max(0,Math.min(1,volume/100))
  }

  setListenerBlocked(blocked:boolean) {
    if (blocked === this.cannotListen) return
    this.cannotListen = blocked
    this.syncTracks()
  }

  private run(operation: () => Promise<void>) {
    this.queue = this.queue.then(async () => {
      if (!this.closed) await operation()
    }).catch(() => {
      if (this.closed) return
      this.failed = true
      this.options.changed()
    })
  }

  private async replace() {
    let video = 0
    for (const slot of this.pc.getTransceivers()) {
      const audio = slot.receiver.track.kind === 'audio'
      const screen = !audio && video++ === 0
      const track = audio ? (this.cannotListen ? null : this.options.microphone()) : screen ? this.options.screen() : this.options.camera()
      if (slot.sender.track !== track) await slot.sender.replaceTrack(track)
      if (!audio && track) {
        const p = slot.sender.getParameters()
        if (!p.encodings?.length) continue
        const cap = this.options.economy() ? (screen ? 650000 : 300000) : (screen ? 2500000 : 1500000)
        if (p.encodings[0].maxBitrate !== cap) {
          p.encodings[0].maxBitrate = cap
          // Some clients negotiate tracks but do not implement bitrate controls.
          try { await slot.sender.setParameters(p) } catch { /* Adaptive bitrate remains active. */ }
        }
      }
    }
  }

  async traffic() {
    let up = 0, down = 0, relay = false
    const stats = await this.pc.getStats()
    stats.forEach(row => {
      if (row.type !== 'transport') return
      up += row.bytesSent || 0
      down += row.bytesReceived || 0
      const pair = stats.get(row.selectedCandidatePairId)
      relay ||= !!pair && [pair.localCandidateId,pair.remoteCandidateId].some(id=>stats.get(id)?.candidateType==='relay')
    })
    return {up, down, relay}
  }

  syncTracks() {
    this.run(() => this.replace())
  }

  private async describe(description: RTCSessionDescriptionInit) {
    await this.pc.setLocalDescription(description)
    if (!this.closed) this.options.send({ channelId: this.options.channelId, description })
  }

  offer() {
    this.run(async () => {
      this.pc.addTransceiver('audio', { direction: 'sendrecv' })
      this.pc.addTransceiver('video', { direction: 'sendrecv' })
      this.pc.addTransceiver('video', { direction: 'sendrecv' })
      await this.replace()
      await this.describe(await this.pc.createOffer())
    })
  }

  receive({ description, candidate }: Signal) {
    this.run(async () => {
      if (description) {
        await this.pc.setRemoteDescription(description)
        for (const waiting of this.candidates) await this.pc.addIceCandidate(waiting)
        this.candidates = []
        if (description.type === 'offer') {
          for (const slot of this.pc.getTransceivers()) slot.direction = 'sendrecv'
          await this.replace()
          await this.describe(await this.pc.createAnswer())
        }
      }
      if (candidate) {
        if (this.pc.remoteDescription) await this.pc.addIceCandidate(candidate)
        else this.candidates.push(candidate)
      }
    })
  }

  close() {
    this.closed = true
    this.pc.onconnectionstatechange = null
    this.pc.close()
    this.audio.pause()
    this.audio.srcObject = null
  }
}

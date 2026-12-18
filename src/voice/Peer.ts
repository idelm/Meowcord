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
  deafened: boolean
}

// Each pair has a single offerer and permanent audio + video slots. Starting
// a screen share or granting mic permission doesn't need a second negotiation.
export class Peer {
  readonly joinId?: string
  private readonly pc: RTCPeerConnection
  private readonly audio = new Audio()
  private readonly options: Options
  private queue = Promise.resolve()
  private candidates: RTCIceCandidateInit[] = []
  private closed = false
  private failed = false
  playbackBlocked = false
  video: MediaStreamTrack | null = null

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
    this.pc.ontrack = ({ track }) => {
      if (this.closed) return
      if (track.kind === 'audio') {
        this.audio.srcObject = new MediaStream([track])
        void this.play()
      } else {
        this.video = track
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
    for (const slot of this.pc.getTransceivers()) {
      const track = slot.receiver.track.kind === 'audio'
        ? this.options.microphone() : this.options.screen()
      if (slot.sender.track !== track) await slot.sender.replaceTrack(track)
    }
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

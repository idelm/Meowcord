import { createContext, useContext } from 'react'
import { io } from 'socket.io-client'
import type { Voice } from './voice'
import type { ServerAccess, ChannelAccess } from './permissions'
import { safePreview } from './messaging/text'

export type User = {
  id: string
  username?: string
  name: string
  avatar: string
  color: string
  status: 'online' | 'idle' | 'dnd' | 'offline'
  activity: string
  bio: string
}
export type Server = ServerAccess & {
  id: string
  name: string
  memberIds: string[]
  ownerId: string
  icon: string
  banner: string
  emojis?: import('./custom').ServerEmoji[]
  invite?: string
}
export type Channel = ChannelAccess & {
  id: string
  serverId: string | null
  name: string
  topic: string
  type: 'text' | 'voice' | 'dm'
  category: string
  memberIds?: string[]
  group?: boolean
  parentId?: string
  forum?: boolean
  archived?: boolean
  sourceId?: string
  createdAt?: number
  ownerId?: string
}
export type Attachment = { url: string; name: string; type: string; size: number }
export type Message = {
  id: string
  channelId: string
  authorId: string
  text: string
  replyTo?: string
  createdAt: number
  editedAt?: number
  reactions: Record<string, string[]>
  pinned: boolean
  poll?: import('./messaging/Polls').Poll
  attachments: Attachment[]
}
export type VoiceMember = {
  serverMuted?: boolean
  serverDeafened?: boolean
  userId: string
  channelId: string
  muted: boolean
  deafened: boolean
  speaking: boolean
  sharing: boolean
  camera?: boolean
  joinId?: string
  joinedAt?: number
  socketId: string
}
export type Snapshot = {
  voiceModeration?: boolean
  accountInvite?: string
  gifFavorites?: import('./gifs/collection').Choice[]
  meId: string
  publicUrl: string
  iceServers: RTCIceServer[]
  relationships: {userId:string; status:'friend'|'incoming'|'outgoing'|'blocked'}[]
  users: User[]
  servers: Server[]
  channels: Channel[]
  messages: Message[]
  voice: VoiceMember[]
}
export type Overlay =
  | { kind:'accountInvite' }
  | { kind:'threads' }
  | { kind:'threadForm'; sourceId?:string }
  | { kind: 'friends'|'newGroup'|'groupSettings'|'permissions' }
  | { kind: 'profile'; user: User }
  | { kind: 'channel'; channel?: Channel; category?: string; voice?: boolean }
  | { kind: 'photo'; file: Attachment }
  | { kind: 'delete'; message: Message }
  | { kind: 'reaction'; messageId: string }
  | { kind: 'server'; invite?: string }
  | { kind: 'settings' | 'members' | 'newDm' | 'invite' | 'pins' | 'search' | 'inbox' | 'manage' }
  | { kind: 'remove'; target: 'deleteChannel' | 'leaveServer' | 'deleteServer'; id: string; name: string }

type Result = { ok: boolean; id?: string; error?: string; channelId?: string }
export type AppState = {
  data: Snapshot
  me: User
  server?: Server
  channel: Channel
  users: Record<string, User>
  messages: Message[]
  members: User[]
  dmUser?: User
  canPost: boolean
  canManageMessages: boolean
  voice: Voice
  overlay: Overlay | null
  show: (m: Overlay | null) => void
  notify: (s: string) => void
  run: (event: string, payload: object) => Promise<Result>
  select: (id: string, messageId?: string) => void
  dm: (user: User) => void
  unread: Record<string, number>
  read: (ids: string[]) => void
  muted: string[]
  toggleMute: () => void
  target?: string
  clearTarget: () => void
  showPreviews: boolean
  setPreviews: (value:boolean)=>void
}
export const Context = createContext<AppState>(null!)
export const useApp = () => useContext(Context)
export const socket = io({
  autoConnect: false,
  auth: { voiceUpdates: true },
  // Keep polling if the network blocks WebSocket upgrades. Start fresh on
  // every reconnect, including after a formerly working socket goes down.
  transports: ['polling', 'websocket'],
  tryAllTransports: true,
  timeout: 12000,
})
export const statuses = { online: 'Online', idle: 'Idle', dnd: 'Do not disturb', offline: 'Invisible' }
export const peer = (c: Channel, me: string) => c.group ? '' : c.memberIds?.find((id) => id !== me) ||
  (c.type === 'dm' && c.memberIds?.length === 1 && c.memberIds[0] === me ? me : '')
export const preview = (m: Message) => safePreview(m.text) || m.attachments.map((a) => a.name).join(', ')
export const shortTime = (time: number) =>
  new Date(time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
export const fullDate = (time: number) =>
  new Date(time).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
export const filesize = (size: number) =>
  size < 1024
    ? size + ' B'
    : size < 1048576
      ? Math.ceil(size / 1024) + ' KB'
      : (size / 1048576).toFixed(1) + ' MB'
export async function upload(file: File): Promise<Attachment> {
  if (file.size > 12 * 1024 * 1024) throw new Error('Each file must be 12 MB or smaller.')
  const body = new FormData()
  body.append('file', file)
  const res = await fetch('/api/upload', {
    method: 'POST',
    body,
  })
  const info = await res.json()
  if (!res.ok) throw new Error(info.error || 'Upload failed')
  return info
}

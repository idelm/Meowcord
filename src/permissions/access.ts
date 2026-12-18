import { useEffect, useState } from 'react'
import type { Server, Channel } from '../model'

export type Grant = 'manageChannels' | 'manageMessages' | 'moderate'
export type Role = { id:string; name:string; color:string; permissions:Grant[]; memberIds:string[] }
export type Ban = {id:string; name:string; username?:string; reason:string; at:number}
export type Audit = {id:string; actor:string; action:string; target:string; reason:string; at:number}
export type ServerAccess = {
  roles?:Role[]
  timeouts?:Record<string,number>
  bans?:Ban[]
  audit?:Audit[]
}
export type ChannelAccess = {
  privateRoleIds?:string[]
  readOnly?:boolean
}

// These govern client affordances. The server checks each request independently.
export function isTimedOut(server: Server | undefined, id: string) {
  return (server?.timeouts?.[id] ?? 0) > Date.now()
}
export function useTimeoutExpiry(server: Server | undefined, id: string) {
  const until = server?.timeouts?.[id]
  const [,repaint] = useState(0)
  useEffect(() => {
    if (!until || until <= Date.now()) return
    const timer = window.setTimeout(()=>repaint(t=>t+1), until-Date.now()+40)
    return () => clearTimeout(timer)
  },[until])
}
export function hasPermission(server: Server | undefined, id:string, grant:Grant) {
  if (!server?.memberIds.includes(id)) return false
  return server.ownerId === id || (!isTimedOut(server,id) && !!server.roles?.some(role =>
    role.memberIds.includes(id) && role.permissions.includes(grant)))
}
export function canView(server: Server | undefined, channel: Channel | undefined, id:string) {
  if (!channel) return false
  if (channel.type === 'dm') return !!channel.memberIds?.includes(id)
  if (!server || server.id !== channel.serverId || !server.memberIds.includes(id)) return false
  return !channel.privateRoleIds || server.ownerId === id || !!server.roles?.some(role =>
    role.memberIds.includes(id) && channel.privateRoleIds!.includes(role.id))
}
export function canPost(server: Server | undefined, channel: Channel | undefined, id:string) {
  if (!channel || !canView(server,channel,id)) return false
  if (channel.type === 'dm') return true
  return !isTimedOut(server,id) && (!channel.readOnly || hasPermission(server,id,'manageMessages'))
}
export function roleColor(server: Server | undefined,id:string) {
  return server?.roles?.find(r=>r.memberIds.includes(id))?.color
}
export function channelAccessFields(form:HTMLFormElement) {
  const fields = new FormData(form)
  if (!fields.has('accessControls')) return {}
  return {
    privateRoleIds: fields.has('privateChannel') ? fields.getAll('privateRoleIds') : null,
    readOnly: fields.has('readOnly')
  }
}

import { randomUUID } from 'node:crypto'

const grants = ['manageMessages', 'manageChannels', 'moderate']
const durations = [0, 60, 300, 600, 3600, 86400, 604800]

export function isTimedOut(server, id) {
  return (server?.timeouts?.[id] ?? 0) > Date.now()
}
export function hasPermission(server, id, grant) {
  if (!server?.memberIds.includes(id)) return false
  if (server.ownerId === id) return true
  return !isTimedOut(server,id) && !!server.roles?.some(role =>
    role.memberIds.includes(id) && role.permissions.includes(grant))
}
export function canView(server, channel, id) {
  if (!channel) return false
  if (channel.type === 'dm') return !!channel.memberIds?.includes(id)
  if (server?.id !== channel.serverId || !server?.memberIds.includes(id)) return false
  return !channel.privateRoleIds || server.ownerId === id || !!server.roles?.some(role =>
    role.memberIds.includes(id) && channel.privateRoleIds.includes(role.id))
}
export function canPost(server, channel, id) {
  if (!canView(server,channel,id)) return false
  if (channel.type === 'dm') return true
  return !isTimedOut(server,id) && (!channel.readOnly || hasPermission(server,id,'manageMessages'))
}

// A moderator cannot affect another moderator, even while that person's
// elevated permissions are temporarily disabled by a timeout.
export function protectedMember(server, id) {
  return server.ownerId === id || server.roles?.some(role =>
    role.memberIds.includes(id) && role.permissions.includes('moderate'))
}

export function publicServer(server, id) {
  const { invite, bans, audit, timeouts, ...visible } = server
  if (server.ownerId === id) visible.invite = invite
  if (hasPermission(server,id,'moderate')) {
    if (bans) visible.bans = bans
    if (audit) visible.audit = audit
    if (timeouts) visible.timeouts = timeouts
  } else if (isTimedOut(server,id)) visible.timeouts = { [id]: timeouts[id] }
  return visible
}

// Roles are membership grants. An active timeout, on the other hand, must
// survive leaving and rejoining via an invitation.
export function withoutMember(server, id) {
  const remove = item => ({ ...item, memberIds: item.memberIds.filter(member => member !== id) })
  const result = remove(server)
  if (server.roles) result.roles = server.roles.map(remove)
  return result
}

export function pruneVoice(store, voice) {
  for (const [id, room] of voice) {
    const channel = store.channels.get(room.channelId)
    if (channel?.serverId && !canPost(store.servers.get(channel.serverId),channel,id)) voice.delete(id)
  }
}

// Called on both creation and edits. Omission preserves existing access.
// A null role list is public. An empty list grants only the owner access.
export function channelAccess(server, userId, payload, channels, check, current) {
  if (!('privateRoleIds' in payload || 'readOnly' in payload)) return {}
  check(server?.ownerId === userId, 'Only the owner can change channel permissions.')
  const result = {}
  const type = current?.type ?? payload.type
  if ('readOnly' in payload) {
    check(typeof payload.readOnly === 'boolean' && (!payload.readOnly || type === 'text'),
      'Only text channels can be read-only.')
    result.readOnly = payload.readOnly
  }
  if ('privateRoleIds' in payload) {
    const ids = payload.privateRoleIds
    if (ids !== null) {
      check(Array.isArray(ids) && ids.length <= 50 && ids.every(id => server.roles?.some(r => r.id === id)),
        'Choose roles from this server.')
      if (type === 'text') {
        check(Array.from(channels.values()).some(c => c.serverId === server.id && c.type === 'text' &&
          !c.parentId && !c.forum && c.id !== current?.id && !c.privateRoleIds),
          'Keep at least one public text channel.')
      }
      result.privateRoleIds = [...new Set(ids)]
    } else result.privateRoleIds = undefined
  }
  return result
}

export function registerPermissions({ on, store, userId, owner, voice, check, string }) {
  const actors = id => {
    const u = store.users.get(id)
    return u?.username ? '@' + u.username : u?.name || 'Former member'
  }
  function save(server, action, target, reason = '', extra = []) {
    const record = {id: randomUUID(), at: Date.now(), actor: actors(userId), action, target, reason}
    const audit = [record, ...(server.audit ?? [])].slice(0, 75)
    store.save(['servers', { ...server, audit }], ...extra)
    pruneVoice(store,voice)
  }
  on('saveRole', ({serverId, id, name, color, permissions}) => {
    const server = owner(serverId)
    const roles = [...(server.roles ?? [])]
    const index = roles.findIndex(r => r.id === id)
    check(id === undefined ? roles.length < 50 : index >= 0,
      id === undefined ? 'This server already has 50 roles.' : 'That role no longer exists.')
    const label = string(name,32)
    check(!roles.some(r => r.id !== id && r.name.toLowerCase() === label.toLowerCase()),
      'That role name is taken.')
    check(typeof color === 'string' && /^#[a-f0-9]{6}$/i.test(color),'Choose a valid role color.')
    check(Array.isArray(permissions) && permissions.length <= grants.length &&
      permissions.every(p => grants.includes(p)), 'Choose valid permissions.')
    const role = {
      id: id ?? randomUUID(), name: label, color, permissions: [...new Set(permissions)],
      memberIds: roles[index]?.memberIds ?? []
    }
    if (index < 0) roles.push(role)
    else roles[index] = role
    save({...server, roles}, index < 0 ? 'Created role' : 'Edited role', label)
    return { id: role.id }
  })
  on('deleteRole', ({serverId, id}) => {
    const server = owner(serverId)
    const role = server.roles?.find(r => r.id === id)
    check(role, 'That role no longer exists.')
    const roles = server.roles.filter(r => r.id !== id)
    const extra = []
    for (const c of store.channels.values()) {
      if (c.serverId === serverId && c.privateRoleIds?.includes(id)) {
        // Removing the last permitted role must never make a room public.
        extra.push(['channels',{...c, privateRoleIds:c.privateRoleIds.filter(r => r !== id)}])
      }
    }
    save({...server,roles},'Deleted role',role.name,'',extra)
  })
  on('assignRole', ({serverId, id, memberId, enabled}) => {
    const server = owner(serverId)
    const role = server.roles?.find(r => r.id === id)
    check(role && server.memberIds.includes(memberId) && typeof enabled === 'boolean',
      'Choose a role and member of this server.')
    if (role.memberIds.includes(memberId) === enabled) return
    const memberIds = enabled ? [...role.memberIds,memberId] : role.memberIds.filter(x => x !== memberId)
    const roles = server.roles.map(r => r === role ? {...role,memberIds} : r)
    save({...server,roles}, enabled ? 'Assigned role' : 'Removed role', role.name+' · '+actors(memberId))
  })
  on('moderateMember', ({serverId, memberId, action, seconds, reason}) => {
    const server = store.servers.get(serverId)
    check(hasPermission(server,userId,'moderate'),'You need permission to moderate members.')
    check(memberId !== userId && memberId !== server.ownerId, 'Choose another member.')
    const note = string(reason ?? '',240,true)
    const bans = server.bans ?? []
    if (action === 'unban') {
      const ban = bans.find(b => b.id === memberId)
      check(ban, 'This user is no longer banned.')
      save({...server,bans:bans.filter(b => b !== ban)}, 'Lifted ban', actors(memberId), note)
      return
    }
    check(server.memberIds.includes(memberId),'This person is no longer in the server.')
    check(server.ownerId === userId || !protectedMember(server,memberId),
      'Only the owner can moderate a fellow moderator.')
    const target = actors(memberId)
    if (action === 'timeout') {
      check(durations.includes(seconds),'Choose one of the available timeout lengths.')
      const now = Date.now()
      const timeouts = Object.fromEntries(Object.entries(server.timeouts ?? []).filter(
        ([id,until]) => id !== memberId && until > now))
      if (seconds) timeouts[memberId] = now + seconds*1000
      save({...server,timeouts},seconds ? 'Timed out for '+seconds/60+' min' : 'Cleared timeout',target,note)
      return
    }
    check(action === 'ban' || action === 'kick','Choose a moderation action.')
    const next = withoutMember(server,memberId)
    if (action === 'ban') {
      const member = store.users.get(memberId)
      next.bans = [...bans, { id:memberId, name:member.name, username:member.username, at:Date.now(), reason:note }]
    }
    save(next, action === 'ban' ? 'Banned' : 'Kicked', target, note)
  })
}

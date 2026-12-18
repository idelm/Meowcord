import { randomUUID } from 'node:crypto'

// One private record per pair. Blocking severs any previous friendship or
// request, and unblocking never revives it or clears the other person's block.
const pair = (a, b) => [a, b].sort().join(':')
const relation = (store, a, b) => store.relationships.get(pair(a, b))
const blocked = (store, a, b) => relation(store, a, b)?.state === 'blocked'

export function socialSnapshot(store, userId) {
  const result = []
  for (const entry of store.relationships.values()) {
    if (!entry.members.includes(userId)) continue
    if (entry.state === 'blocked' && !entry.blocks.includes(userId)) continue
    const status = entry.state === 'pending'
      ? entry.from === userId ? 'outgoing' : 'incoming'
      : entry.state
    result.push({ userId: entry.members.find(id => id !== userId), status })
  }
  return result
}

// Blocking prevents contact. Preserve both users' prior history and access
// to shared servers and group conversations.
export function canDirect(store, channel) {
  return channel?.type !== 'dm' || channel.group || channel.memberIds.length !== 2 ||
    !blocked(store, ...channel.memberIds)
}

export function canStartDirect(store, a, b) {
  if (a === b || !store.accounts.has(b) || blocked(store, a, b)) return false
  if (relation(store, a, b)?.state === 'friend') return true
  const shared = entry => entry.memberIds.includes(a) && entry.memberIds.includes(b)
  return Array.from(store.servers.values()).some(shared) ||
    Array.from(store.channels.values()).some(c => c.type === 'dm' && !c.group && shared(c))
}

export function registerSocial({ store, on, userId, check, string, voice, removeChannels }) {
  const { channels } = store
  on('friend', ({ action, userId: target, username }) => {
    const request = action === 'request'
    const other = request
      ? store.accountByName(string(username, 25).replace(/^@/, '').toLowerCase())?.id
      : target
    check(store.accounts.has(other), 'Couldn’t send that request. Check the username and try again.')
    check(other !== userId, 'Choose someone other than yourself.')
    const members = [userId, other]
    const id = pair(...members)
    const entry = store.relationships.get(id)
    const save = changes => store.save(['relationships', { id, members, ...changes }])
    const forget = () => store.delete('relationships', id)
    const incoming = entry?.state === 'pending' && entry.from === other
    const outgoing = entry?.state === 'pending' && entry.from === userId
    switch (action) {
      case 'request':
        check(entry?.state !== 'blocked', 'Couldn’t send that request. Check the username and try again.')
        check(!incoming, 'They already sent you a request. Open Pending to accept it.')
        check(!outgoing, 'You’ve already sent a request.')
        check(!entry, 'You’re already friends.')
        save({ state: 'pending', from: userId })
        break
      case 'accept':
        check(incoming, 'That request is no longer available.')
        save({ state: 'friend' })
        break
      case 'decline':
      case 'cancel':
        check(action === 'decline' ? incoming : outgoing, 'That request is no longer available.')
        forget()
        break
      case 'remove':
        check(entry?.state === 'friend', 'You’re no longer friends.')
        forget()
        break
      case 'block': {
        const blocks = new Set(entry?.blocks)
        blocks.add(userId)
        save({ state: 'blocked', blocks: [...blocks] })
        // Disconnect a running private call immediately, even if just one
        // participant has joined so far. Other rooms are unaffected.
        for (const member of members) {
          const room = channels.get(voice.get(member)?.channelId)
          if (!canDirect(store, room)) voice.delete(member)
        }
        break
      }
      case 'unblock': {
        check(entry?.blocks?.includes(userId), 'This person isn’t blocked.')
        const blocks = entry.blocks.filter(id => id !== userId)
        if (blocks.length) save({ state: 'blocked', blocks })
        else forget()
        break
      }
      default:
        check(false, 'Unknown friend action.')
    }
  })

  function group(id) {
    const current = channels.get(id)
    check(current?.type === 'dm' && current.group && current.memberIds.includes(userId), 'Group unavailable.')
    return current
  }

  function invite(existing, ids) {
    check(Array.isArray(ids) && ids.length > 0 && existing.length + ids.length <= 10,
      'Choose friends to invite. Group DMs can have up to 10 people.')
    const memberIds = [...existing]
    for (const id of ids) {
      check(typeof id === 'string' && !memberIds.includes(id) && store.accounts.has(id) &&
        relation(store, userId, id)?.state === 'friend', 'Select friends who aren’t in this group yet.')
      check(!memberIds.some(other => blocked(store, id, other)), 'These members can’t join the same group.')
      memberIds.push(id)
    }
    return memberIds
  }

  on('createGroup', ({ name = '', memberIds: ids }) => {
    const memberIds = invite([userId], ids)
    check(memberIds.length >= 3, 'Choose at least two friends for a group DM.')
    const id = randomUUID()
    store.save(['channels', {
      id, type: 'dm', serverId: null, group: true, ownerId: userId, memberIds,
      name: string(name, 64, true), category: '', topic: ''
    }])
    return { id }
  })

  on('renameGroup', ({ id, name }) => {
    const current = group(id)
    store.save(['channels', { ...current, name: string(name, 64, true) }])
  })

  on('addGroupMembers', ({ id, memberIds }) => {
    const current = group(id)
    store.save(['channels', { ...current, memberIds: invite(current.memberIds, memberIds) }])
  })

  function depart(current, target) {
    const memberIds = current.memberIds.filter(id => id !== target)
    if (!memberIds.length) return removeChannels(new Set([current.id]))
    // Retain the group flag even when only two members remain. Their
    // separate one-to-one DM must never pick up the group's history.
    const ownerId = current.ownerId === target ? memberIds[0] : current.ownerId
    store.save(['channels', { ...current, memberIds, ownerId }])
    if (voice.get(target)?.channelId === current.id) voice.delete(target)
  }

  on('leaveGroup', ({ id }) => depart(group(id), userId))
  on('removeGroupMember', ({ id, userId: other }) => {
    const current = group(id)
    check(current.ownerId === userId && other !== userId && current.memberIds.includes(other),
      'Only the group owner can remove another member.')
    depart(current, other)
  })
}

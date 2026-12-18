import { privateGroup } from './seed.mjs'

// 2.0.0 and 2.0.1 used fixed IDs for examples. User-created records have UUIDs.
// Never match an account or message on display name or message text.
const templates = new Map([
  ['cafe', 'The Cat Café'], ['game', 'Pixel Playground'], ['studio', 'Art Club'],
  ['music', 'After Hours'], ['leaf', 'Little Garden']
])
const demoPost = /^post-(?:[1-9]|1[0-9]|2[0-7])$/
const demoRoom = /^(?:general|rules|announcements|cat-pics|memes|gaming|art|lounge|games|chill|(?:game|studio|music|leaf)-(?:general|room|voice))$/

export function retireExamples(store) {
  const { accounts, users, servers, channels, messages } = store
  const samples = new Set([...users.values()].filter(u => u.sample === true && !accounts.has(u.id)).map(u => u.id))
  if (!samples.size) return
  const drop = []
  const write = []
  for (const id of samples) drop.push(['users', id])
  // A pre-registration database used to contain a placeholder owner.
  if (!accounts.size && users.has('me')) drop.push(['users', 'me'])
  const removed = new Set()
  const used = new Set()
  for (const m of messages.values()) {
    if (samples.has(m.authorId) || (demoPost.test(m.id) && !m.editedAt)) {
      removed.add(m.id)
      drop.push(['messages', m.id])
    } else used.add(m.channelId)
  }
  for (const m of messages.values()) {
    if (removed.has(m.id)) continue
    const next = { ...m, reactions: {} }
    if (removed.has(m.replyTo)) delete next.replyTo
    for (const [emoji, ids] of Object.entries(m.reactions || {})) {
      const real = ids.filter(id => !samples.has(id))
      if (real.length) next.reactions[emoji] = real
    }
    if (JSON.stringify(next) !== JSON.stringify(m)) write.push(['messages', next])
  }

  let kept = 0
  for (const s of servers.values()) {
    const memberIds = s.memberIds.filter(id => accounts.has(id))
    const rooms = [...channels.values()].filter(c => c.serverId === s.id)
    const template = s.ownerId === 'me' && templates.has(s.id)
    // An invited friend, custom room, renamed server or real post makes this
    // a community in use. Its history and invitation must continue to work.
    const inUse = memberIds.some(id => id !== s.ownerId) ||
      s.name !== templates.get(s.id) || s.icon !== s.id ||
      rooms.some(c => used.has(c.id) || !demoRoom.test(c.id))
    if (template && !inUse) {
      drop.push(['servers', s.id])
      for (const c of rooms) drop.push(['channels', c.id])
    } else {
      kept++
      if (memberIds.length !== s.memberIds.length) write.push(['servers', { ...s, memberIds }])
    }
  }
  for (const c of channels.values()) {
    if (c.type !== 'dm' || !c.memberIds.some(id => samples.has(id))) continue
    if (!used.has(c.id)) drop.push(['channels', c.id])
    else {
      // Keep a person's own messages private. Never move them to a group.
      const memberIds = c.memberIds.filter(id => accounts.has(id))
      write.push(['channels', { ...c, name: 'Saved messages', memberIds }])
    }
  }
  if (!kept && accounts.has('me')) write.push(...privateGroup('me'))
  store.apply(write, drop)
}

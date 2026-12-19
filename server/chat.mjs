import { randomBytes, randomUUID } from 'node:crypto'
import { privateGroup } from './seed.mjs'
import { registerSocial, socialSnapshot, canDirect, canStartDirect } from './social.mjs'
import { registerPermissions, publicServer, hasPermission, canView, canPost, withoutMember,
  channelAccess, pruneVoice, protectedMember } from './permissions.mjs'
import { registerPolls } from './polls.mjs'
import { registerCustom } from './custom.mjs'

class InputError extends Error {}
const serverIcons = ['', 'cafe', 'game', 'studio', 'music', 'leaf']

function check(condition, reason) {
  if (!condition) throw new InputError(reason)
}

function string(value, limit, optional = false) {
  check(typeof value === 'string', 'Expected text.')
  const trimmed = value.trim()
  check(optional || trimmed, 'Please enter a value.')
  check(trimmed.length <= limit, 'Please use ' + limit + ' characters or fewer.')
  return trimmed
}

function readInvite(input) {
  const text = string(input, 1024)
  try {
    const url = new URL(text)
    return url.searchParams.get('invite') || url.hash.replace(/^#(?:invite[=/])?/, '') ||
      url.pathname.split('/').filter(Boolean).at(-1)
  } catch {
    return text
  }
}

export function registerChat(io, store, discardUnused, auth, connectionInfo) {
  const { users, servers, channels, messages, uploads } = store
  const registered = store.accounts
  const voice = new Map()
  const sockets = io.of('/').sockets

  function canRead(userId, channel) {
    if (channel?.parentId) {
      const parent=channels.get(channel.parentId)
      return !!parent && parent.serverId===channel.serverId && canView(servers.get(parent.serverId),parent,userId)
    }
    return canView(servers.get(channel?.serverId),channel,userId)
  }

  function canSeeFile(userId, url) {
    if (uploads.get(url)?.ownerId === userId) return true
    for (const s of servers.values()) {
      if (s.memberIds.includes(userId) && s.emojis?.some(e=>e.url===url)) return true
    }
    const avatars = new Set([...users.values()].filter(u => u.avatar === url).map(u => u.id))
    if (avatars.size) {
      if (socialSnapshot(store,userId).some(r => avatars.has(r.userId))) return true
      for (const s of servers.values()) {
        if (s.memberIds.includes(userId) && s.memberIds.some(id => avatars.has(id))) return true
      }
      for (const c of channels.values()) {
        if (c.type === 'dm' && c.memberIds.includes(userId) && c.memberIds.some(id => avatars.has(id))) return true
      }
    }
    for (const m of messages.values()) {
      if ((avatars.has(m.authorId) || m.attachments?.some(item => item.url === url)) &&
          canRead(userId, channels.get(m.channelId))) return true
    }
    return false
  }

  function nextText(userId, except) {
    for (const c of channels.values()) {
      if (c.type === 'text' && !c.parentId && !c.forum && c.serverId !== except && canRead(userId,c)) return c.id
    }
    return null
  }

  function firstText(serverId, except) {
    for (const c of channels.values()) {
      if (c.serverId === serverId && c.type === 'text' && !c.parentId && !c.forum && !c.privateRoleIds && c.id !== except) return c.id
    }
    throw new InputError('A server needs at least one text channel.')
  }

  // Delete the channel history in the same transaction as its parent. Only
  // release a file once every surviving message and profile has been checked.
  function removeChannels(ids, serverId) {
    const entries = Array.from(ids, id => ['channels', id])
    if (serverId) entries.push(['servers', serverId])
    const files = serverId ? (servers.get(serverId)?.emojis??[]).map(e=>e.url) : []
    for (const msg of messages.values()) {
      if (!ids.has(msg.channelId)) continue
      entries.push(['messages', msg.id])
      for (const file of msg.attachments ?? []) files.push(file.url)
    }
    store.deleteMany(entries)
    for (const [user, room] of voice) {
      if (ids.has(room.channelId)) voice.delete(user)
    }
    discardUnused(files)
  }

  // Shape each snapshot on the server. A user only sees their own DMs and
  // servers, including the relevant users, message history and voice rooms.
  function broadcast(voiceOnly = false) {
    pruneVoice(store,voice)
    const connected = new Set(Array.from(sockets.values(), socket => socket.data.userId))
    for (const socket of sockets.values()) {
      const { userId: meId } = socket.data
      if (voiceOnly && socket.handshake.auth?.voiceUpdates === true) {
        // Speech activity can change many times per minute. Newer clients can
        // take this small snapshot without retransmitting their chat history.
        socket.emit('voiceUpdates', Array.from(voice.values()).filter(v =>
          canRead(meId, channels.get(v.channelId))))
        continue
      }
      const visibleServers = Array.from(servers.values()).filter(s => s.memberIds.includes(meId))
      const visibleChannels = Array.from(channels.values()).filter(c => canRead(meId, c))
      const visibleIds = new Set(visibleChannels.map(channel => channel.id))
      const visibleMessages = Array.from(messages.values()).filter(m => visibleIds.has(m.channelId))
      const peers = new Set([meId, ...visibleServers.flatMap(s => s.memberIds)])
      const relationships = socialSnapshot(store,meId)
      for (const r of relationships) peers.add(r.userId)
      // Leaving a server preserves the history that other members can read.
      for (const m of visibleMessages) peers.add(m.authorId)
      for (const c of visibleChannels) {
        if(c.parentId && c.ownerId) peers.add(c.ownerId)
        if (c.type === 'dm') for (const id of c.memberIds) peers.add(id)
      }
      socket.emit('state', {
        meId, voiceModeration: true, ...connectionInfo(),
        ...(meId === 'me' && { accountInvite: store.accountInvites.get('me')?.code }),
        gifFavorites: store.gifFavorites.get(meId)?.items || [],
        relationships,
        servers: visibleServers.map(s => publicServer(s,meId)),
        channels: visibleChannels,
        users: Array.from(users.values()).filter(u => peers.has(u.id)).map(u =>
          registered.has(u.id) && !connected.has(u.id) ? { ...u, status: 'offline' } : u
        ),
        messages: visibleMessages,
        voice: Array.from(voice.values()).filter(v => visibleIds.has(v.channelId))
      })
    }
  }

  function rotateAccountInvite(userId) {
    check(userId === 'me', 'Only the original host can change the account invitation.')
    store.save(['accountInvites', { id: 'me', code: randomBytes(24).toString('base64url') }])
  }

  io.use((socket, next) => {
    try {
      const session = auth.session(socket.request)
      if (!session) return next(new Error('Sign in required.'))
      // Provision on the host's first connection, including older v2 databases.
      if (session.userId === 'me' && !store.accountInvites.has('me')) rotateAccountInvite(session.userId)
      socket.data.userId = session.userId
      socket.data.sessionId = session.id
      socket.data.expiresAt = session.expiresAt
      next()
    } catch (error) {
      console.error('Unable to start a session', error)
      next(new Error('Unable to start a session.'))
    }
  })

  io.on('connection', socket => {
    const { userId } = socket.data
    const expiry = setTimeout(() => socket.disconnect(true), Math.max(1, socket.data.expiresAt - Date.now()))
    expiry.unref()
    const usage = new Map()
    function limit(event) {
      const kind = event === 'signal' || event === 'typing' || event === 'voice' ? 'media' : 'updates'
      const now = Date.now()
      let entry = usage.get(kind)
      if (!entry || entry.until <= now) {
        entry = {until:now+10_000,count:0}
        usage.set(kind,entry)
      }
      check(++entry.count <= (kind === 'media' ? 500 : 60), 'Too many requests. Please slow down.')
    }

    function channel(id) {
      const item = channels.get(id)
      check(canRead(userId, item), 'Channel unavailable.')
      return item
    }

    function owner(serverId) {
      const server = servers.get(serverId)
      check(server?.ownerId === userId, 'Only the server owner can do that.')
      return server
    }

    function message(id) {
      const item = messages.get(id)
      check(item, 'Message unavailable.')
      channel(item.channelId)
      return item
    }

    function uploaded(url) {
      const file = uploads.get(url)
      check(file?.ownerId === userId, 'Upload unavailable.')
      return file.attachment
    }

    function on(event, handler, refresh = true) {
      socket.on(event, (payload, done) => {
        const ack = typeof done === 'function' ? done : () => {}
        try {
          if (!store.sessions.has(socket.data.sessionId) || Date.now() >= socket.data.expiresAt) {
            socket.disconnect(true)
            return
          }
          limit(event)
          check(payload && typeof payload === 'object' && !Array.isArray(payload), 'Invalid request.')
          const result = handler(payload)
          if (refresh) broadcast(event === 'voice')
          ack({ ok: true, ...result })
        } catch (error) {
          if (!(error instanceof InputError)) console.error(event, error)
          ack({ ok: false, error: error instanceof InputError ? error.message : 'Something went wrong.' })
        }
      })
    }

    function assertPost(room, startingThread=false) {
      check(!room.archived, 'Reopen this thread to post.')
      check(!room.forum || startingThread, 'Create a forum post first.')
      const policy = room.parentId ? channels.get(room.parentId) : room
      check(canPost(servers.get(room.serverId),policy,userId), 'You cannot post in this channel.')
      check(canDirect(store,room), 'This conversation is unavailable.')
    }
    function mayManage(room) {
      return hasPermission(servers.get(room.serverId),userId,'manageMessages')
    }
    function manageChannels(serverId) {
      const server = servers.get(serverId)
      check(hasPermission(server,userId,'manageChannels'), 'You need permission to manage channels.')
      return server
    }
    registerSocial({store,on,userId,check,string,voice,removeChannels})
    registerCustom({on,store,owner,check,string,uploaded,discardUnused})
    registerPermissions({on,store,userId,owner,channels,voice,check,string})
    registerPolls({on, store, userId, message, channel, check, string, assertPost, mayManage})

    on('rotateAccountInvite', () => rotateAccountInvite(userId))

    on('favoriteGif', ({ url, title, saved, preview, klipy }) => {
      const key = string(url, 2048)
      const items = (store.gifFavorites.get(userId)?.items || []).filter(item => item.url !== key)
      if (saved !== false) {
        check(items.length < 100, 'Remove a favorite before adding another.')
        if (key.startsWith('/uploads/')) {
          check(uploads.get(key)?.attachment.type === 'image/gif' && canSeeFile(userId,key), 'GIF unavailable.')
        } else check(/^https:\/\/[^\s]+$/i.test(key) || /^meow:(hello|yay|love|lol|nope|wow|sleep|gg)$/.test(key),
          'Choose a GIF or an HTTPS link.')
        items.unshift({url:key,title:string(title,160),...(klipy===true && {klipy:true}),
          ...(typeof preview==='string' && /^https:\/\/[^\s]{1,2000}$/i.test(preview) && {preview})})
      }
      store.save(['gifFavorites',{id:userId,items}])
    })

    on('profile', patch => {
      const current = users.get(userId)
      const user = { ...current }
      if ('name' in patch) user.name = string(patch.name, 32)
      if ('bio' in patch) user.bio = string(patch.bio, 300, true)
      if ('activity' in patch) user.activity = string(patch.activity, 128, true)
      if ('status' in patch) {
        check(['online', 'idle', 'dnd', 'offline'].includes(patch.status), 'Unknown status.')
        user.status = patch.status
      }
      if ('color' in patch) {
        check(typeof patch.color === 'string' && /^#[0-9a-f]{6}$/i.test(patch.color), 'Invalid color.')
        user.color = patch.color
      }
      if ('avatar' in patch && patch.avatar !== user.avatar) {
        const avatar = string(patch.avatar, 128)
        check(/^\/art\/(?:[13-9]|1[0-6])\.webp$/.test(avatar) || uploaded(avatar).type.startsWith('image/'),
          'Please choose an image.')
        user.avatar = avatar
      }
      store.save(['users', user])
      if (user.avatar !== current.avatar) discardUnused([current.avatar])
    })

    on('createServer', ({ name, icon }) => {
      const entries = privateGroup(userId, string(name, 64), serverIcons.includes(icon) ? icon : '')
      store.save(...entries)
      return { id: entries[0][1].id, channelId: entries[1][1].id }
    })

    on('editServer', ({ id, name, icon }) => {
      const server = owner(id)
      const nextIcon = icon ?? server.icon ?? ''
      check(serverIcons.includes(nextIcon), 'Choose an available server icon.')
      store.save(['servers', { ...server, name: string(name ?? server.name, 64), icon: nextIcon }])
      return { id }
    })

    on('rotateInvite', ({id}) => {
      const server = owner(id)
      store.save(['servers', {...server, invite: randomBytes(24).toString('base64url')}])
    })

    on('deleteServer', ({ id }) => {
      owner(id)
      const channelId = nextText(userId, id)
      const ids = new Set(Array.from(channels.values()).filter(c => c.serverId === id).map(c => c.id))
      removeChannels(ids, id)
      return { channelId }
    })

    on('leaveServer', ({ id }) => {
      const server = servers.get(id)
      check(server?.memberIds.includes(userId), 'Server unavailable.')
      check(server.ownerId !== userId, 'The owner cannot leave their server.')
      const channelId = nextText(userId, id)
      store.save(['servers', withoutMember(server,userId)])
      const room = voice.get(userId)
      if (room && channels.get(room.channelId)?.serverId === id) voice.delete(userId)
      return { channelId }
    })

    on('join', ({ invite }) => {
      const code = readInvite(invite)
      const server = Array.from(servers.values()).find(s => code && s.invite === code)
      check(server, 'That invite was not found.')
      check(!server.bans?.some(b => b.id===userId), 'You have been banned from this server.')
      const channelId = firstText(server.id)
      if (!server.memberIds.includes(userId)) {
        store.save(['servers', { ...server, memberIds: [...server.memberIds, userId] }])
      }
      return { id: server.id, channelId }
    })

    on('createChannel', payload => {
      const { serverId, type, name, topic, category } = payload
      const server = manageChannels(serverId)
      check(type === 'text' || type === 'voice', 'Unknown channel type.')
      check(!payload.forum || type === 'text','Only text rooms can be forums.')
      const id = randomUUID()
      const defaultCategory = type === 'text' ? 'Text Channels' : 'Voice Channels'
      store.save(['channels', {
        id, serverId, type, name: string(name, 64), topic: string(topic ?? '', 300, true),
        category: string(category ?? '', 64, true) || defaultCategory,
        ...(payload.forum===true && {forum:true}),
        ...channelAccess(server,userId,payload,channels,check)
      }])
      return { id }
    })

    on('editChannel', payload => {
      const { id, name, topic, category } = payload
      const current = channel(id)
      check(!current.parentId, 'Use the thread controls to edit a thread.')
      const server = manageChannels(current.serverId)
      store.save(['channels', {
        ...current, name: string(name ?? current.name, 64), topic: string(topic ?? current.topic ?? '', 300, true),
        category: string(category ?? current.category,64,true) || (current.type === 'text' ? 'Text Channels' : 'Voice Channels'),
        ...channelAccess(server,userId,payload,channels,check,current)
      }])
      return { id }
    })

    on('deleteChannel', ({ id }) => {
      const current = channel(id)
      check(!current.parentId, 'Use the thread controls to delete a thread.')
      manageChannels(current.serverId)
      const channelId = firstText(current.serverId, id)
      removeChannels(new Set([id,...Array.from(channels.values()).filter(c=>c.parentId===id).map(c=>c.id)]))
      return { channelId }
    })

    on('createThread', ({parentId,name,text,sourceId})=>{
      const parent=channel(parentId)
      check(parent.type==='text' && !parent.parentId, 'Choose a text or forum channel.')
      assertPost(parent,true)
      if(sourceId!==undefined){
        check(!parent.forum && message(sourceId).channelId===parentId, 'Choose a message in this channel.')
        check(!Array.from(channels.values()).some(c=>c.sourceId===sourceId), 'This message already has a thread.')
      }
      const body=string(text ?? '',4000,!parent.forum)
      const id=randomUUID(), createdAt=Date.now()
      const thread={id,type:'text',serverId:parent.serverId,parentId,ownerId:userId,sourceId,
        name:string(name,64),createdAt,topic:'',category:'',archived:false}
      const records=[['channels',thread]]
      if(body)records.push(['messages',{id:randomUUID(),channelId:id,authorId:userId,createdAt,
        text:body,attachments:[],pinned:false,reactions:{}}])
      store.save(...records)
      return {id}
    })

    function manageThread(id) {
      const room=channel(id)
      check(room.parentId, 'Choose a thread.')
      check(mayManage(room) || (room.ownerId===userId &&
        canPost(servers.get(room.serverId),channels.get(room.parentId),userId)), 'You cannot manage this thread.')
      return room
    }
    on('editThread', ({id,name,archived})=>{
      const room=manageThread(id)
      check(archived===undefined || typeof archived==='boolean','Choose a valid archive setting.')
      store.save(['channels',{...room,name:string(name??room.name,64),archived:archived??room.archived}])
    })
    on('deleteThread',({id})=>{
      const room=manageThread(id)
      removeChannels(new Set([id]))
      return {channelId:room.parentId}
    })

    on('dm', ({ userId: other }) => {
      check(userId !== other && users.has(other), 'Choose another member.')
      check(canStartDirect(store,userId,other), 'You cannot start a conversation with this person.')
      const existing = Array.from(channels.values()).find(c =>
        c.type === 'dm' && !c.group && c.memberIds.includes(userId) && c.memberIds.includes(other))
      if (existing) return { id: existing.id }
      const id = randomUUID()
      store.save(['channels', {
        id, serverId: null, type: 'dm', name: '', topic: '', category: '', memberIds: [userId, other]
      }])
      return { id }
    })

    on('send', ({ channelId, text, replyTo, attachments = [] }) => {
      assertPost(channel(channelId))
      const body = string(text ?? '', 4000, true)
      check(Array.isArray(attachments) && attachments.length <= 8, 'Attach up to 8 files at once.')
      check(body || attachments.length, 'Write a message or attach a file.')
      if (replyTo) check(message(replyTo).channelId === channelId, 'Choose a reply in this channel.')
      const id = randomUUID()
      store.save(['messages', {
        id, channelId, authorId: userId, text: body, createdAt: Date.now(),
        ...(replyTo && { replyTo }), attachments: attachments.map(item => uploaded(item?.url)),
        reactions: {}, pinned: false
      }])
      return { id }
    })

    on('edit', ({ id, text }) => {
      const current = message(id)
      check(current.authorId === userId, 'Only the author can edit a message.')
      check(!current.poll, 'Polls cannot be edited.')
      assertPost(channel(current.channelId))
      const body = string(text, 4000, !!current.attachments?.length)
      store.save(['messages', { ...current, text: body, editedAt: Date.now() }])
    })

    on('delete', ({ id }) => {
      const current = message(id)
      check(current.authorId === userId || mayManage(channel(current.channelId)), 'You cannot delete this message.')
      store.delete('messages', id)
      discardUnused(current.attachments?.map(file => file.url) ?? [])
    })

    on('pin', ({ id }) => {
      const current = message(id)
      assertPost(channel(current.channelId))
      store.save(['messages', { ...current, pinned: !current.pinned }])
    })

    on('react', ({ id, emoji }) => {
      const current = message(id)
      assertPost(channel(current.channelId))
      const key = string(emoji, 32)
      check(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(key), 'Choose an emoji.')
      const reactions = { ...current.reactions }
      const ids = reactions[key] ?? []
      check(ids.length || Object.keys(reactions).length < 40, 'Too many different reactions.')
      reactions[key] = ids.includes(userId) ? ids.filter(id => id !== userId) : [...ids, userId]
      if (!reactions[key].length) delete reactions[key]
      store.save(['messages', { ...current, reactions }])
    })

    on('typing', ({ channelId, active }) => {
      const current = channel(channelId)
      assertPost(current)
      for (const peer of sockets.values()) {
        if (peer.data.userId !== userId && canRead(peer.data.userId, current)) {
          peer.emit('typing', { channelId, userId, active: !!active })
        }
      }
    }, false)

    // Bind moderation to the current call, including its join ID. Clearing a
    // restriction never enables someone else's microphone or speakers.
    on('moderateVoice', ({ id, channelId, joinId, action, enabled }) => {
      const room = channel(channelId)
      const group = servers.get(room.serverId)
      check(room.type === 'voice' && hasPermission(group,userId,'moderate') &&
        id !== userId && (group.ownerId === userId || !protectedMember(group,id)),
        'You cannot moderate this voice participant.')
      const participant = voice.get(id)
      check(participant?.channelId === channelId && participant.joinId === joinId, 'This person left the call.')
      check(['mute','deafen'].includes(action) && typeof enabled === 'boolean', 'Invalid voice control.')
      if (action === 'mute') participant.serverMuted = enabled
      else participant.serverDeafened = enabled
      if (enabled) {
        participant.speaking = false
        participant.muted = true
        if (action === 'deafen') participant.deafened = true
      }
    })

    on('voice', ({ channelId, muted, deafened, speaking, sharing, camera }) => {
      const previous = voice.get(userId)
      check(!previous || previous.socketId === socket.id, 'You are already connected in another tab.')
      if (channelId === null) {
        voice.delete(userId)
        return
      }
      const room = channel(channelId)
      check(room.type === 'voice' || room.type === 'dm', 'This is not a voice channel.')
      assertPost(room)
      const joinId = previous?.channelId === channelId ? previous.joinId : randomUUID()
      const entry = { channelId, userId, socketId: socket.id, joinId }
      entry.joinedAt = previous?.channelId === channelId ? previous.joinedAt : Date.now()
      for (const [key, value] of Object.entries({ muted, deafened, speaking, sharing, camera })) {
        entry[key] = !!(value ?? previous?.[key])
      }
      if (previous?.joinId === joinId) {
        if (previous.serverMuted) entry.serverMuted = true
        if (previous.serverDeafened) entry.serverDeafened = entry.deafened = true
      }
      if (entry.serverMuted || entry.deafened) entry.muted = true
      if (entry.muted) entry.speaking = false
      voice.set(userId, entry)
      return { joinId }
    })

    on('signal', ({ to, data }) => {
      const source = voice.get(userId)
      const target = voice.get(to)
      check(source?.socketId === socket.id && source.channelId === target?.channelId && to !== userId,
        'The other participant is not connected to this room.')
      assertPost(channel(source.channelId))
      sockets.get(target.socketId)?.emit('signal', { from: userId, data })
    }, false)

    socket.on('disconnect', () => {
      clearTimeout(expiry)
      if (voice.get(userId)?.socketId === socket.id) voice.delete(userId)
      broadcast()
    })
    broadcast()
  })
  return {broadcast,canSeeFile}
}

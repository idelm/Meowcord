import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { io } from 'socket.io-client'
import { createApp } from './app.mjs'
import { seed } from './seed.mjs'

async function fixture(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'meowcord-'))
  const clients = new Set()
  let app, url, invite, count = 0
  const setupKey = randomBytes(32).toString('base64url')
  async function start() {
    app = createApp({ dataDir, seed, setupKey })
    url = 'http://127.0.0.1:' + await app.listen(0)
  }
  async function close() {
    for (const client of clients) client.disconnect()
    clients.clear()
    await app.close()
  }
  t.after(async () => {
    await close()
    const target = realpathSync(dataDir)
    assert.equal(dirname(target), realpathSync(tmpdir()))
    assert.match(basename(target), /^meowcord-[a-z0-9]{6}$/i)
    rmSync(target, { recursive: true, force: true })
  })
  await start()
  async function auth(route, body, cookie, origin = url) {
    const res = await fetch(url + '/api/auth/' + route, {
      method: body ? 'POST' : 'GET',
      headers: {
        Origin: origin, 'Content-Type': 'application/json',
        ...(cookie && { Cookie: cookie })
      },
      body: body ? JSON.stringify(body) : undefined
    })
    const json = res.headers.get('content-type')?.includes('application/json') ? await res.json() : {}
    return { ...json, status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0] }
  }
  async function client(cookie, voiceUpdates = false, code = invite) {
    if (!cookie) {
      const registration = await auth('register', {
        username: 'person_' + (++count), password: randomBytes(24).toString('base64url'),
        ...(count === 1 ? { setupKey } : { invite: code })
      })
      assert.equal(registration.ok, true, registration.error)
      cookie = registration.cookie
    }
    const socket = io(url, {
      auth: { voiceUpdates }, extraHeaders: { Cookie: cookie, Origin: url },
      reconnection: false, forceNew: true, transports: ['websocket']
    })
    socket.cookie = cookie
    clients.add(socket)
    socket.on('state', state => { socket.state = state })
    socket.request = (event, data) => socket.timeout(3000).emitWithAck(event, data)
    socket.sendOk = async (event, data) => {
      const response = await socket.request(event, data)
      assert.equal(response.ok, true, response.error)
      return response
    }
    socket.reject = async (event, data) => assert.equal((await socket.request(event, data)).ok, false)
    await once(socket, 'state', { signal: AbortSignal.timeout(3000) })
    assert.ok(!('token' in socket.state))
    if (!invite) invite = socket.state.servers[0].invite
    return socket
  }
  return { auth, client, setupKey, get url() { return url }, restart: async () => { await close(); await start() } }
}

test('Threads follow the parent ACL across edits, archives, reconnects and deletion', async t => {
  const host=await fixture(t)
  const a=await host.client(), b=await host.client()
  const serverId=a.state.servers[0].id
  const main=a.state.channels.find(c=>c.type==='text')
  const {id:parentId}=await a.sendOk('createChannel',{serverId,name:'planning',type:'text'})
  const {id:sourceId}=await b.sendOk('send',{channelId:parentId,text:'Which day?'})
  const {id}=await b.sendOk('createThread',{parentId,name:'Friday',sourceId,text:'Friday works'})
  await b.reject('createThread',{parentId,name:'Duplicate',sourceId})
  await a.reject('createThread',{parentId:main.id,name:'Different room',sourceId})
  await a.reject('createThread',{parentId:id,name:'Nested'})
  await a.reject('editChannel',{id,name:'Rename using wrong method'})
  await b.sendOk('editThread',{id,archived:true})
  await a.reject('send',{channelId:id,text:'Archive bypass'})
  await b.reject('createPoll',{channelId:id,question:'Best day?',options:['A','B']})
  await b.sendOk('editThread',{id,archived:false})
  await a.sendOk('editChannel',{id:parentId,readOnly:true})
  await b.reject('send',{channelId:id,text:'Read-only bypass'})
  await a.sendOk('editChannel',{id:parentId,privateRoleIds:[]})
  await b.reject('typing',{channelId:id,active:true})
  await b.reject('deleteThread',{id})
  assert.ok(!b.state.channels.some(c=>c.id===id))
  assert.ok(!b.state.messages.some(m=>m.channelId===id))
  await a.reject('deleteChannel',{id:main.id})
  await host.restart()
  const owner=await host.client(a.cookie), guest=await host.client(b.cookie)
  assert.ok(owner.state.channels.some(c=>c.id===id && c.parentId===parentId))
  assert.ok(!guest.state.channels.some(c=>c.id===id))
  await owner.sendOk('deleteChannel',{id:parentId})
  assert.ok(!owner.state.channels.some(c=>c.id===id))
  assert.ok(!owner.state.messages.some(m=>m.channelId===id))
})

test('Forum posts require a body, are author-managed and never replace the public chat', async t => {
  const host=await fixture(t)
  const owner=await host.client(), guest=await host.client()
  const serverId=owner.state.servers[0].id
  const main=owner.state.channels.find(c=>c.type==='text')
  const {id:parentId}=await owner.sendOk('createChannel',{serverId,type:'text',name:'ideas',forum:true})
  await owner.reject('deleteChannel',{id:main.id})
  await owner.reject('editChannel',{id:main.id,privateRoleIds:[]})
  await owner.reject('send',{channelId:parentId,text:'No title'})
  await guest.reject('createThread',{parentId,name:'Empty'})
  const {id}=await owner.sendOk('createThread',{parentId,name:'An idea',text:'Game night'})
  await guest.reject('editThread',{id,name:'Changed'})
  await guest.sendOk('send',{channelId:id,text:'Sure'})
  await guest.reject('deleteThread',{id})
  await owner.sendOk('deleteThread',{id})
  assert.ok(!owner.state.messages.some(m=>m.channelId===id))
})

test('Only registered people appear in a fresh, message-free Friends server', async t => {
  const { client } = await fixture(t)
  const owner = await client(undefined, true)
  const { users, servers, channels, messages } = owner.state
  assert.equal(owner.state.meId, 'me')
  assert.ok(!('starterId' in owner.state))
  assert.deepEqual(users.map(u => u.id), [owner.state.meId])
  assert.equal(servers.length, 1)
  const [friends] = servers
  assert.equal(friends.name, 'Friends')
  assert.equal(friends.ownerId, owner.state.meId)
  assert.deepEqual(friends.memberIds, [owner.state.meId])
  assert.ok(friends.invite)
  assert.deepEqual(channels.map(c => [c.type, c.name]).sort(), [['text', 'general'], ['voice', 'Lounge']])
  assert.ok(channels.every(c => c.serverId === friends.id))
  assert.deepEqual(messages, [])
  const guest = await client(undefined, true)
  const participants = [owner.state.meId, guest.state.meId].sort()
  assert.deepEqual(guest.state.users.map(u => u.id).sort(), participants)
  assert.deepEqual(guest.state.servers.map(s => s.id), [friends.id])
  assert.deepEqual([...guest.state.servers[0].memberIds].sort(), participants)
  assert.deepEqual(guest.state.channels, channels)
  assert.deepEqual(guest.state.messages, [])
  const channelId = guest.state.channels.find(c => c.type === 'voice').id
  const update = once(owner, 'voiceUpdates', { signal: AbortSignal.timeout(3000) })
  await guest.sendOk('voice', { channelId })
  assert.equal((await update)[0][0].userId, guest.state.meId)
  assert.equal(guest.state.voice.length, 0)
  const { id } = await owner.sendOk('createServer', { name: 'Private' })
  const hidden = owner.state.channels.find(c => c.type === 'voice' && c.serverId === id)
  await guest.reject('voice', { channelId: hidden.id })
  const change = once(guest, 'voiceUpdates', { signal: AbortSignal.timeout(3000) })
  await owner.sendOk('voice', { channelId: hidden.id })
  assert.deepEqual((await change)[0].map(v => v.userId), [guest.state.meId])
})

test('Deleting the only server stays effective after restart and voids its invitation', async t => {
  const context = await fixture(t)
  const owner = await context.client()
  const [{ id, invite }] = owner.state.servers
  const channelId = owner.state.channels.find(c => c.type === 'text').id
  await owner.sendOk('send', { channelId, text: 'Remove this with the server' })
  assert.equal((await owner.sendOk('deleteServer', { id })).channelId, null)
  await context.restart()
  const resumed = await context.client(owner.cookie)
  assert.deepEqual(resumed.state.users.map(u => u.id), [owner.state.meId])
  assert.deepEqual(resumed.state.servers, [])
  assert.deepEqual(resumed.state.channels, [])
  assert.deepEqual(resumed.state.messages, [])
  await resumed.reject('join', { invite })
  const attempt = await context.auth('register', {
    invite, username: 'invited', password: randomBytes(24).toString('base64url')
  })
  assert.equal(attempt.status, 403)
  const next = await resumed.sendOk('createServer', { name: 'New group' })
  assert.notEqual(next.id, id)
  assert.deepEqual(resumed.state.servers.map(s => s.id), [next.id])
  assert.notEqual(resumed.state.servers[0].invite, invite)
})

async function waitFor(socket, condition) {
  const signal = AbortSignal.timeout(3000)
  while (!condition(socket.state)) await once(socket, 'state', { signal })
}

test('Two users share only the servers they join and keep data after restart', async t => {
  const context = await fixture(t)
  const first = await context.client()
  const second = await context.client()
  assert.equal(first.state.meId, 'me')
  assert.notEqual(first.state.meId, second.state.meId)
  assert.equal(second.state.messages.length, 0)
  const mainId = first.state.servers[0].id
  const sharedText = first.state.channels.find(c => c.type === 'text').id
  await second.reject('createChannel', { serverId: mainId, type: 'text', name: 'restricted' })
  await second.sendOk('profile', { name: 'Mia', status: 'idle', avatar: '/art/16.webp', bio: 'Hello!' })
  await second.reject('profile', { name: ' ', avatar: '/invalid' })
  const { id, channelId } = await first.sendOk('createServer', { name: 'Cozy Gaming' })
  const { invite } = first.state.servers.find(s => s.id === id)
  const { id: extra } = await first.sendOk('createChannel', { serverId: id, type: 'text', name: 'plants' })
  await first.sendOk('editChannel', { id: extra, name: 'garden', topic: 'Grows here' })
  await second.reject('send', { channelId, text: 'hidden' })
  await second.reject('join', { invite: 'nope' })
  assert.equal(second.state.servers.length, 1)
  const joined = await second.sendOk('join', { invite: context.url + '/?invite=' + invite })
  assert.equal(joined.channelId, channelId)
  assert.equal(second.state.channels.find(c => c.id === extra).name, 'garden')
  await second.reject('editChannel', { id: extra, name: 'unauthorized' })

  const a = await first.sendOk('send', { channelId, text: 'Welcome!' })
  const b = await second.sendOk('send', { channelId, replyTo: a.id, text: 'Hi' })
  await second.reject('edit', { id: a.id, text: 'oops' })
  await second.reject('delete', { id: a.id })
  await second.reject('send', { channelId: sharedText, text: 'oops', replyTo: a.id })
  await second.sendOk('edit', { id: b.id, text: 'Hi!' })
  await second.sendOk('pin', { id: a.id })
  await second.sendOk('react', { id: a.id, emoji: '🐈' })
  await waitFor(first, state => state.messages.some(m => m.reactions?.['🐈']))
  assert.deepEqual(first.state.messages.find(m => m.id === a.id).reactions['🐈'], [second.state.meId])
  await second.sendOk('react', { id: a.id, emoji: '🐈' })
  const cookie = second.cookie
  const secondId = second.state.meId
  second.disconnect()
  await waitFor(first, state => state.users.find(u => u.id === secondId).status === 'offline')
  await context.restart()

  const resumed = await context.client(cookie)
  assert.equal(resumed.state.meId, secondId)
  assert.equal(resumed.state.users.find(u => u.id === secondId).name, 'Mia')
  const before = resumed.state.messages.find(m => m.id === a.id)
  const after = resumed.state.messages.find(m => m.id === b.id)
  assert.ok(before.pinned)
  assert.deepEqual(before.reactions, {})
  assert.equal(after.replyTo, a.id)
  assert.equal(after.text, 'Hi!')
  assert.ok(after.editedAt)
  await resumed.sendOk('delete', { id: b.id })
  assert.equal(resumed.state.messages.some(m => m.id === b.id), false)
})

test('DM history, typing and voice signaling are scoped to participants', async t => {
  const { client } = await fixture(t)
  const a = await client(), b = await client(), c = await client()
  const to = b.state.meId
  const { id } = await a.sendOk('dm', { userId: to })
  assert.equal((await b.sendOk('dm', { userId: a.state.meId })).id, id)
  const typing = once(b, 'typing', { signal: AbortSignal.timeout(3000) })
  await a.sendOk('typing', { channelId: id, active: true })
  assert.deepEqual((await typing)[0], { channelId: id, userId: a.state.meId, active: true })
  const privateMessage = await b.sendOk('send', { channelId: id, text: 'DM' })
  await c.reject('send', { channelId: id, text: 'uninvited' })
  await c.reject('typing', { channelId: id, active: true })
  await c.reject('react', { id: privateMessage.id, emoji: '❤️' })
  await c.sendOk('profile', { name: 'Third' })
  assert.ok(!c.state.channels.some(channel => channel.id === id))
  assert.ok(!c.state.messages.some(m => m.id === privateMessage.id))
  const channelId = a.state.channels.find(c => c.type === 'voice').id
  const joined = await a.sendOk('voice', { channelId })
  const initialJoin = a.state.voice[0].joinId
  assert.equal(joined.joinId, initialJoin)
  await a.sendOk('voice', { channelId, speaking: true })
  assert.equal(a.state.voice[0].joinId, initialJoin)
  await a.sendOk('voice', { channelId: null })
  await a.sendOk('voice', { channelId })
  assert.notEqual(a.state.voice[0].joinId, initialJoin)
  const sameUser = await client(a.cookie)
  await sameUser.reject('voice', { channelId })
  await a.reject('signal', { to, data: { offer: 'test' } })
  await b.sendOk('voice', { channelId, muted: true, sharing: true })
  await c.reject('signal', { to, data: {} })
  const signal = once(b, 'signal', { signal: AbortSignal.timeout(3000) })
  await a.sendOk('signal', { to, data: { offer: 'test' } })
  assert.deepEqual((await signal)[0], { from: a.state.meId, data: { offer: 'test' } })
  assert.ok(a.state.voice.find(v => v.userId === to).sharing)
  b.disconnect()
  await waitFor(a, state => state.voice.length === 1)
  await a.sendOk('voice', { channelId: null })
  assert.deepEqual(a.state.voice, [])
})

test('Voice moderation blocks self-unmute and never enables audio when restrictions are lifted', async t => {
  const { client } = await fixture(t)
  const owner = await client(), guest = await client()
  assert.equal(guest.state.voiceModeration, true)
  const channelId = guest.state.channels.find(c => c.type === 'voice').id
  const id = guest.state.meId
  const talking = { channelId, muted: false, deafened: false, speaking: true }
  const { joinId } = await guest.sendOk('voice', talking)
  const moderate = (action, enabled) => owner.sendOk('moderateVoice', { id, channelId, joinId, action, enabled })
  const participant = socket => socket.state.voice.find(v => v.userId === id)
  assert.equal(participant(guest).speaking, true)

  for (const action of ['mute', 'deafen']) {
    const flag = action === 'mute' ? 'serverMuted' : 'serverDeafened'
    function checkAudio(socket, restricted) {
      const entry = participant(socket)
      assert.equal(entry.joinId, joinId)
      assert.equal(!!entry[flag], restricted)
      assert.equal(entry.muted, true)
      assert.equal(entry.deafened, action === 'deafen')
      assert.equal(entry.speaking, false)
    }
    await moderate(action, true)
    await waitFor(guest, state => state.voice.some(v => v.userId === id && v[flag]))
    checkAudio(owner, true)
    checkAudio(guest, true)
    await guest.sendOk('voice', { ...talking, [flag]: false })
    checkAudio(guest, true)
    await moderate(action, false)
    await waitFor(guest, state => state.voice.some(v => v.userId === id && !v[flag]))
    checkAudio(owner, false)
    checkAudio(guest, false)
    await guest.sendOk('voice', talking)
    assert.equal(participant(guest).speaking, true)
    assert.equal(participant(guest).deafened, false)
  }
})

test('Voice moderation requires permission and applies only to the current server call', async t => {
  const { client } = await fixture(t)
  const owner = await client(), guest = await client(), member = await client()
  const channelId = guest.state.channels.find(c => c.type === 'voice').id
  const id = guest.state.meId
  const { joinId } = await guest.sendOk('voice', { channelId })
  const mute = { id, channelId, joinId, action: 'mute', enabled: true }
  await member.reject('moderateVoice', mute)
  await owner.reject('moderateVoice', { ...mute, action: 'invalid' })
  await owner.reject('moderateVoice', { ...mute, enabled: 'false' })
  await owner.sendOk('moderateVoice', mute)
  await member.reject('moderateVoice', { ...mute, enabled: false })
  await guest.sendOk('voice', { channelId: null })
  const rejoined = await guest.sendOk('voice', { channelId, speaking: true })
  assert.notEqual(rejoined.joinId, joinId)
  await owner.reject('moderateVoice', mute)
  assert.equal(guest.state.voice[0].speaking, true)
  assert.ok(!guest.state.voice[0].serverMuted)

  const { id: dm } = await owner.sendOk('dm', { userId: id })
  const joined = await guest.sendOk('voice', { channelId: dm })
  await owner.reject('moderateVoice', { ...mute, channelId: dm, joinId: joined.joinId })
})

test('Uploads retain canonical metadata and unknown media is download-only', async t => {
  const context = await fixture(t)
  const a = await context.client(), b = await context.client()
  const resource = context.url + '/api/upload'
  const headers = { Cookie: a.cookie, Origin: context.url }
  assert.equal((await fetch(resource, { method: 'POST', headers: { Origin: context.url } })).status, 401)
  assert.equal((await fetch(resource, { method: 'POST', headers: { ...headers, Origin: 'https://other.example' } })).status, 403)
  const file = new FormData()
  file.set('file', new Blob(['<script>test</script>'], { type: 'image/png' }), 'example.png')
  const attachment = await (await fetch(resource, { method: 'POST', headers, body: file })).json()
  assert.equal((await fetch(context.url + attachment.url)).status, 401)
  assert.equal((await fetch(context.url + attachment.url, { headers: { Cookie: b.cookie } })).status, 404)
  const content = await fetch(context.url + attachment.url, { headers })
  assert.equal(content.headers.get('Content-Type'), 'application/octet-stream')
  assert.match(content.headers.get('Content-Disposition'), /^attachment/)
  assert.equal(await content.text(), '<script>test</script>')
  await a.reject('profile', { avatar: attachment.url })
  const channelId = a.state.channels.find(c => c.type === 'text').id
  await b.reject('send', { channelId, attachments: [attachment] })
  await a.sendOk('send', { channelId, attachments: [{ ...attachment, type: 'text/html' }] })
  assert.deepEqual(a.state.messages.at(-1).attachments, [attachment])
  file.set('file', new Blob([Buffer.from('474946383961', 'hex')], { type: 'image/gif' }), 'test.gif')
  const image = await (await fetch(resource, { method: 'POST', headers, body: file })).json()
  assert.equal(image.type, 'image/gif')
  await a.sendOk('profile', { avatar: image.url })
  const { id } = await a.sendOk('send', { channelId, attachments: [image] })
  await a.sendOk('delete', { id })
  assert.equal((await fetch(context.url + image.url, { headers })).status, 200)
  await a.sendOk('profile', { avatar: '/art/7.webp' })
  assert.equal((await fetch(context.url + image.url, { headers })).status, 404)
})

test('Server owners can edit and remove rooms without leaking access or orphaning history', async t => {
  const context = await fixture(t)
  const owner = await context.client(undefined, true)
  const guest = await context.client()
  const guestId = guest.state.meId
  const cookie = owner.cookie
  const mainId = owner.state.servers[0].id
  const mainText = owner.state.channels.find(c => c.type === 'text').id
  await guest.reject('deleteServer', { id: mainId })
  await owner.reject('leaveServer', { id: mainId })
  await owner.reject('deleteChannel', { id: mainText })

  const { id, channelId } = await owner.sendOk('createServer', { name: 'Garden' })
  const locate = socket => socket.state.servers.find(server => server.id === id)
  const { invite } = locate(owner)
  await owner.reject('leaveServer', { id })
  await guest.reject('leaveServer', { id })
  await guest.sendOk('join', { invite })
  await guest.reject('deleteServer', { id })
  await guest.reject('editServer', { id, name: 'Hijacked' })
  await guest.reject('deleteChannel', { id: channelId })
  await owner.reject('editServer', { id, name: '   ' })
  await owner.reject('editServer', { id, icon: 'unavailable' })
  await owner.sendOk('editServer', { id, name: 'Garden Club', icon: 'leaf', ownerId: guestId, memberIds: [] })
  await waitFor(guest, state => state.servers.some(s => s.name === 'Garden Club'))
  assert.equal(locate(guest).icon, 'leaf')
  assert.equal(locate(guest).ownerId, 'me')
  assert.ok(!locate(guest).invite)

  const upload = async name => {
    const body = new FormData()
    body.set('file', new Blob([name]), name)
    const response = await fetch(context.url + '/api/upload', {
      method: 'POST', headers: { Cookie: cookie, Origin: context.url }, body
    })
    assert.equal(response.status, 201)
    return response.json()
  }
  const status = async file => (await fetch(context.url + file.url, { method: 'HEAD', headers: { Cookie: cookie } })).status
  const first = await upload('first.txt')
  const second = await upload('second.txt')
  const shared = await upload('shared.txt')
  await owner.sendOk('send', { channelId, attachments: [first, shared] })
  const { id: other } = await owner.sendOk('createChannel', { serverId: id, name: 'plants', type: 'text' })
  await owner.sendOk('send', { channelId: other, attachments: [second, shared] })
  const { id: dm } = await owner.sendOk('dm', { userId: guestId })
  await owner.reject('deleteChannel', { id: dm })
  await owner.sendOk('send', { channelId: dm, text: 'Keep this', attachments: [shared] })
  const removed = await owner.sendOk('deleteChannel', { id: channelId })
  assert.equal(removed.channelId, other)
  assert.equal(await status(first), 404)
  assert.equal(await status(shared), 200)
  assert.ok(!owner.state.messages.some(m => m.channelId === channelId))
  await guest.reject('send', { channelId, text: 'gone' })
  await owner.reject('deleteChannel', { id: other })
  const { id: kept } = await guest.sendOk('send', { channelId: other, text: 'A little rosemary' })
  const voiceId = owner.state.channels.find(c => c.serverId === id && c.type === 'voice').id
  await owner.sendOk('voice', { channelId: voiceId })
  await guest.sendOk('voice', { channelId: voiceId })
  const left = await guest.sendOk('leaveServer', { id })
  assert.equal(left.channelId, mainText)
  assert.equal(locate(guest), undefined)
  assert.ok(!guest.state.messages.some(m => m.id === kept))
  assert.ok(guest.state.messages.some(m => m.channelId === dm))
  await guest.reject('send', { channelId: other, text: 'no access' })
  await guest.reject('signal', { to: 'me', data: {} })
  await waitFor(owner, state => !state.servers.find(s => s.id === id).memberIds.includes(guestId))
  assert.equal(owner.state.voice.length, 1)
  assert.ok(owner.state.messages.some(m => m.id === kept))
  assert.ok(owner.state.users.some(u => u.id === guestId))
  await owner.reject('signal', { to: guestId, data: {} })
  const rejoined = await guest.sendOk('join', { invite })
  assert.equal(rejoined.channelId, other)
  await guest.sendOk('voice', { channelId: voiceId })
  assert.equal((await owner.sendOk('deleteChannel', { id: voiceId })).channelId, other)
  await waitFor(guest, state => !state.voice.length)
  assert.deepEqual(owner.state.voice, [])
  await guest.reject('voice', { channelId: voiceId })
  await owner.reject('signal', { to: guestId, data: {} })
  const { id: room } = await owner.sendOk('createChannel', { serverId: id, type: 'voice', name: 'Garden chat' })
  await guest.sendOk('voice', { channelId: room })
  await owner.sendOk('voice', { channelId: room })
  assert.equal((await owner.sendOk('deleteServer', { id })).channelId, mainText)
  await waitFor(guest, state => state.servers.every(s => s.id !== id))
  assert.ok(!guest.state.channels.some(c => c.serverId === id))
  assert.ok(!guest.state.messages.some(m => m.channelId === other))
  assert.ok(guest.state.messages.some(m => m.channelId === dm))
  assert.deepEqual(guest.state.voice, [])
  await guest.reject('join', { invite })
  await guest.reject('signal', { to: 'me', data: {} })
  assert.equal(await status(second), 404)
  assert.equal(await status(shared), 200)
  await context.restart()
  const resumed = await context.client(cookie)
  assert.equal(locate(resumed), undefined)
  assert.equal(resumed.state.channels.some(c => c.serverId === id), false)
  assert.ok(resumed.state.messages.some(m => m.channelId === dm))
  assert.equal(await status(first), 404)
  assert.equal(await status(second), 404)
  assert.equal(await status(shared), 200)
})

test('Registration is limited to the invited server and revoked links stop working', async t => {
  const context = await fixture(t)
  const owner = await context.client()
  const mainId = owner.state.servers[0].id
  const mainText = owner.state.channels.find(c => c.type === 'text').id
  const { id } = await owner.sendOk('createServer', { name: 'A separate community' })
  const invite = () => owner.state.servers.find(s => s.id === id).invite
  const oldCode = invite()
  const friend = await context.client(undefined, true, context.url + '/?invite=' + oldCode)
  assert.deepEqual(friend.state.servers.map(s => s.id), [id])
  assert.ok(!friend.state.servers[0].invite)
  assert.ok(friend.state.channels.every(c => c.serverId === id))
  assert.equal(friend.state.messages.length, 0)
  await friend.reject('send', { channelId: mainText, text: 'uninvited' })
  await friend.reject('rotateInvite', { id })
  await owner.sendOk('rotateInvite', { id })
  assert.notEqual(invite(), oldCode)
  const credentials = { invite: oldCode, username: 'another_user', password: randomBytes(16).toString('hex') }
  assert.equal((await context.auth('register', credentials)).status, 403)
  const result = await friend.sendOk('leaveServer', { id })
  assert.ok(!result.channelId)
  assert.equal(friend.state.servers.length, 0)
  assert.equal(friend.state.channels.length, 0)
  assert.equal(friend.state.users.length, 1)
  await friend.reject('join', { invite: oldCode })
  await friend.sendOk('join', { invite: invite() })
  const newFriend = await context.client()
  await newFriend.sendOk('leaveServer', { id: mainId })
  assert.equal(newFriend.state.servers.length, 0)
})

test('Revoking a login immediately closes live sockets and anonymous connections cannot read state', async t => {
  const context = await fixture(t)
  const owner = await context.client()
  const secondTab = await context.client(owner.cookie)
  const expectDisconnected = [owner, secondTab].map(s => once(s, 'disconnect', { signal: AbortSignal.timeout(5000) }))
  const result = await context.auth('logout', {}, owner.cookie)
  assert.ok(result.ok)
  await Promise.all(expectDisconnected)
  assert.equal((await context.auth('session', undefined, owner.cookie)).account, null)
  for (const cookie of [undefined, owner.cookie]) {
    const blocked = io(context.url, {
      forceNew: true, reconnection: false, transports: ['websocket'],
      extraHeaders: { Origin: context.url, ...(cookie && { Cookie: cookie }) }
    })
    try {
      const [error] = await once(blocked, 'connect_error', { signal: AbortSignal.timeout(5000) })
      assert.equal(error.message, 'Sign in required.')
    } finally {
      blocked.disconnect()
    }
  }
})

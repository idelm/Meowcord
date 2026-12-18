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
  const dataDir = mkdtempSync(join(tmpdir(), 'meowcord-social-'))
  const clients = new Set()
  const setupKey = randomBytes(32).toString('hex')
  let app, url, invite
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
    assert.match(basename(target), /^meowcord-social-[a-z0-9]{6}$/i)
    rmSync(target, { recursive: true, force: true })
  })
  await start()
  async function connect(username, cookie) {
    if (!cookie) {
      const result = await fetch(url + '/api/auth/register', {
        method: 'POST', headers: {Origin: url, 'Content-Type': 'application/json'},
        body: JSON.stringify({username, password: randomBytes(24).toString('hex'),
          ...(invite ? {invite} : {setupKey})})
      })
      assert.ok(result.ok)
      cookie = result.headers.get('set-cookie').split(';')[0]
      await result.json()
    }
    const socket = io(url, {
      extraHeaders: { Cookie: cookie, Origin: url },
      transports: ['websocket'], reconnection: false, forceNew: true
    })
    clients.add(socket)
    socket.on('state', snapshot => { socket.snapshot = snapshot })
    socket.waitFor = async predicate => {
      const signal = AbortSignal.timeout(6000)
      while (!predicate(socket.snapshot)) await once(socket, 'state', {signal})
    }
    socket.request = async (event, data, success = true) => {
      const response = await socket.timeout(6000).emitWithAck(event, data)
      assert.equal(response.ok, success, event + ': ' + (response.error || 'unexpected success'))
      return response
    }
    socket.friend = (action, user, success) => socket.request('friend', action === 'request'
      ? { action, username: '@' + user.handle.toUpperCase() } : { action, userId: user.uid }, success)
    socket.relation = user => socket.snapshot.relationships.find(r => r.userId === user.uid)?.status
    socket.group = id => socket.snapshot.channels.find(c => c.id === id)
    await socket.waitFor(Boolean)
    invite ||= socket.snapshot.servers[0].invite
    socket.handle = username
    socket.uid = socket.snapshot.meId
    socket.cookie = cookie
    return socket
  }
  return {connect, async restart() { await close(); await start() }}
}

test('Requests have directional permissions and survive restart privately. A block ends private calls and prevents contact both ways.', async t => {
  const f = await fixture(t)
  const a = await f.connect('alpha'), b = await f.connect('beta'), c = await f.connect('gamma')
  await a.friend('request', a, false)
  await a.friend('request', b)
  await b.waitFor(() => b.relation(a) === 'incoming')
  assert.equal(a.relation(b), 'outgoing')
  await c.request('profile', {name:'Gamma'})
  assert.deepEqual(c.snapshot.relationships, [])
  await a.friend('accept', b, false)
  await b.friend('cancel', a, false)
  await b.friend('decline', a)
  await a.friend('request', b)
  await a.friend('cancel', b)
  await b.friend('accept', a, false)
  await a.friend('request', b)
  await b.friend('accept', a)
  await a.waitFor(() => a.relation(b) === 'friend')
  await b.request('leaveServer', {id: b.snapshot.servers[0].id})
  assert.ok(b.snapshot.users.some(u => u.id === a.uid))
  assert.ok(!b.snapshot.users.some(u => u.id === c.uid))
  await f.restart()
  const first = await f.connect(a.handle, a.cookie), second = await f.connect(b.handle, b.cookie)
  assert.equal(first.relation(second), 'friend')
  assert.equal(second.relation(first), 'friend')
  const {id} = await first.request('dm', {userId:second.uid})
  const post = await first.request('send', {channelId:id, text:'Test conversation'})
  await first.request('voice', {channelId:id})
  await second.request('voice', {channelId:id})
  await second.friend('remove', first)
  await first.friend('block', second)
  await second.waitFor(s => s.voice.length === 0)
  assert.ok(second.snapshot.messages.some(m => m.id === post.id))
  assert.equal(first.relation(second),'blocked')
  assert.equal(second.relation(first), undefined)
  await second.friend('unblock', first, false)
  for (const [person,other] of [[first,second],[second,first]]) {
    await person.friend('request', other, false)
    await person.request('dm', {userId:other.uid}, false)
    await person.request('send', {channelId:id,text:'Denied'}, false)
    await person.request('typing', {channelId:id,active:true}, false)
    await person.request('react', {id:post.id,emoji:'🍰'}, false)
    await person.request('voice', {channelId:id}, false)
    await person.request('signal', {to:other.uid,data:{}}, false)
  }
  await second.friend('block', first)
  await first.friend('unblock', second)
  await first.request('send', {channelId:id,text:'Denied'}, false)
  await second.friend('unblock', first)
  await first.request('send', {channelId:id,text:'Restored'})
  assert.deepEqual(first.snapshot.relationships, [])
})

test('Group DMs limit invitations, isolate messages and calls, enforce owner removal and transfer ownership', async t => {
  const {connect} = await fixture(t)
  const a = await connect('alpha'), b = await connect('beta'), c = await connect('gamma'), d = await connect('delta')
  const members = [b.uid,c.uid]
  await a.request('createGroup', {memberIds:members}, false)
  for (const guest of [b,c,d]) {
    await a.friend('request', guest)
    await guest.friend('accept', a)
  }
  for (const memberIds of [[b.uid],[b.uid,b.uid],[a.uid,c.uid],Array(10).fill(b.uid)]) {
    await a.request('createGroup', {memberIds}, false)
  }
  await c.friend('block', b)
  await a.request('createGroup', {memberIds:members}, false)
  await c.friend('unblock', b)
  const {id} = await a.request('createGroup', {memberIds:members,name:'Movie club'})
  await b.request('renameGroup', {id, name:'Watch party'})
  const {id:messageId} = await a.request('send', {channelId:id,text:'Welcome!'})
  await b.waitFor(s => s.messages.some(m => m.id === messageId))
  assert.equal(b.group(id).name, 'Watch party')
  await b.request('removeGroupMember', {id,userId:c.uid}, false)
  await b.request('addGroupMembers', {id,memberIds:[d.uid]}, false)
  await d.request('profile', {name:'Delta'})
  assert.ok(!d.group(id))
  assert.ok(!d.snapshot.messages.some(m => m.id === messageId))
  await d.request('renameGroup', {id,name:'Denied'}, false)
  await d.request('voice', {channelId:id}, false)
  await d.request('send', {channelId:id,text:'Denied'}, false)
  await a.request('addGroupMembers', {id,memberIds:[d.uid]})
  await b.request('voice', {channelId:id})
  await d.request('voice', {channelId:id})
  const signal = once(b,'signal',{signal:AbortSignal.timeout(6000)})
  await d.request('signal', {to:b.uid,data:{hello:1}})
  assert.deepEqual((await signal)[0], {from:d.uid,data:{hello:1}})
  await a.request('removeGroupMember', {id,userId:d.uid})
  await d.waitFor(() => !d.group(id))
  assert.ok(!d.snapshot.messages.some(m => m.id === messageId))
  assert.ok(!a.snapshot.voice.some(v => v.userId === d.uid))
  await d.request('signal', {to:b.uid,data:{}}, false)
  await a.request('leaveGroup', {id})
  await b.waitFor(() => b.group(id)?.ownerId === b.uid)
  const dm = await b.request('dm', {userId:c.uid})
  assert.notEqual(dm.id,id)
  await b.request('leaveGroup', {id})
  await c.request('leaveGroup', {id})
  assert.ok(!c.group(id))
})

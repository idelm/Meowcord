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

test('Poll choices persist, respect permissions and cannot be changed after close', async t => {
  const key = () => randomBytes(32).toString('base64url')
  const setupKey = key()
  const dataDir = mkdtempSync(join(tmpdir(), 'meowcord-polls-'))
  const sockets = []
  let server, origin
  async function start() {
    server = createApp({dataDir, seed, setupKey})
    origin = 'http://127.0.0.1:' + await server.listen(0)
  }
  async function stop() {
    for (const s of sockets.splice(0)) s.disconnect()
    await server.close()
  }
  t.after(async () => {
    await stop()
    const dir = realpathSync(dataDir)
    assert.equal(dirname(dir), realpathSync(tmpdir()))
    assert.match(basename(dir), /^meowcord-polls-[a-z0-9]{6}$/i)
    rmSync(dir, {recursive:true, force:true})
  })
  async function register(username, invite) {
    const response = await fetch(origin + '/api/auth/register', {
      method:'POST', headers:{Origin:origin, 'Content-Type':'application/json'},
      body: JSON.stringify({username, password: key(), ...(invite ? {invite} : {setupKey})})
    })
    assert.equal((await response.json()).ok,true)
    return connect(response.headers.get('set-cookie').split(';')[0])
  }
  async function connect(cookie) {
    const socket = io(origin, {
      transports:['websocket'], forceNew:true, reconnection:false,
      extraHeaders:{Cookie:cookie, Origin:origin}
    })
    sockets.push(socket)
    socket.cookie = cookie
    socket.on('state',state => socket.state = state)
    await once(socket, 'state', {signal:AbortSignal.timeout(5000)})
    socket.run = async (event, payload, ok=true) => {
      const response = await socket.timeout(5000).emitWithAck(event, payload)
      assert.equal(response.ok, ok, event + ' ' + (response.error || ''))
      return response
    }
    return socket
  }
  await start()
  const owner = await register('poll_owner')
  const group = owner.state.servers[0]
  const voter = await register('poll_voter',group.invite)
  const channelId = owner.state.channels.find(c=>c.type==='text').id
  const create = {channelId,question:'Which day?',options:['Monday','Tuesday']}
  for (const invalid of [
    {hours:0},{hours:999},{question:' '},{options:['only']},{options:[' A','a']},
    {options:['first', '']},{options:['a'.repeat(56),'b']},{options:Array(11).fill('option')},
    {multiple:'no'},{channelId:'missing'},{replyTo:'missing'},
  ]) await voter.run('createPoll', {...create,...invalid},false)
  const {id} = await owner.run('createPoll',create)
  await owner.run('edit',{id,text:'Changed question'},false)
  await voter.run('endPoll',{id},false)
  for (const choices of [[0,1],[2],[-1],[1.5],['1'],null]) await voter.run('votePoll',{id,choices},false)
  await voter.run('votePoll',{id,choices:[0],userId:owner.state.meId})
  await voter.run('votePoll',{id,choices:[1]})
  const votes = (socket, post) => socket.state.messages.find(m=>m.id===post).poll.answers.map(a=>a.voters)
  assert.deepEqual(votes(voter,id), [[],[voter.state.meId]])
  await voter.run('votePoll',{id,choices:[]})
  assert.deepEqual(votes(voter,id), [[],[]])
  const other = await voter.run('createPoll',{...create, multiple:true,replyTo:id})
  await voter.run('votePoll',{id:other.id, choices:[0,0]},false)
  await voter.run('votePoll',{id:other.id, choices:[0,1]})
  await owner.run('endPoll',{id:other.id})
  await voter.run('votePoll',{id:other.id,choices:[]},false)
  await owner.run('editChannel',{id:channelId,readOnly:true})
  await voter.run('createPoll',create,false)
  await voter.run('votePoll',{id,choices:[1]},false)
  const hidden = await owner.run('createChannel',{serverId:group.id,name:'restricted',type:'text',privateRoleIds:[]})
  const privatePoll = await owner.run('createPoll',{...create,channelId:hidden.id})
  await voter.run('votePoll',{id:privatePoll.id,choices:[1]},false)
  assert.ok(!voter.state.messages.some(m=>m.id===privatePoll.id))
  await owner.run('endPoll',{id})
  await stop()
  await start()
  const restored = await connect(owner.cookie)
  assert.deepEqual(votes(restored,other.id),[[voter.state.meId],[voter.state.meId]])
  await restored.run('votePoll',{id:other.id,choices:[0]},false)
  await restored.run('delete',{id:other.id})
  assert.ok(!restored.state.messages.some(m=>m.id===other.id))
})

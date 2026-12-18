import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { io } from 'socket.io-client'
import { createApp } from './app.mjs'
import { seed } from './seed.mjs'
import { canPost, canView, hasPermission } from './permissions.mjs'

async function fixture(t) {
  const dataDir = mkdtempSync(join(tmpdir(),'meowcord-roles-'))
  const setupKey = randomBytes(32).toString('base64url')
  const clients = new Set()
  let app, origin, invite
  async function start() {
    app = createApp({dataDir,seed,setupKey})
    origin = 'http://127.0.0.1:' + await app.listen(0)
  }
  async function stop() {
    for (const socket of clients) socket.disconnect()
    clients.clear()
    await app.close()
  }
  t.after(async()=>{
    await stop()
    const target=realpathSync(dataDir)
    assert.equal(dirname(target),realpathSync(tmpdir()))
    assert.match(basename(target),/^meowcord-roles-[a-z0-9]{6}$/i)
    rmSync(target,{recursive:true,force:true})
  })
  await start()
  async function connect(username,cookie) {
    if (!cookie) {
      const registered = await fetch(origin+'/api/auth/register',{
        method:'POST', headers:{ Origin:origin,'Content-Type':'application/json' },
        body: JSON.stringify({ username, password:randomBytes(24).toString('hex'),
          ...(invite?{invite}:{setupKey}) })
      })
      const result = await registered.json()
      assert.equal(result.ok,true,result.error)
      cookie = registered.headers.get('set-cookie').split(';')[0]
    }
    const socket = io(origin,{forceNew:true,reconnection:false,transports:['websocket'],
      extraHeaders:{Cookie:cookie, Origin:origin}})
    clients.add(socket)
    socket.cookie=cookie
    socket.resource=(path,body)=>fetch(origin+path,{
      method:body?'POST':'GET',headers:{Cookie:cookie,Origin:origin},body
    })
    socket.on('state',value=>{ socket.snap=value })
    socket.call=async(event,payload,ok=true)=>{
      const response=await socket.timeout(5000).emitWithAck(event,payload)
      assert.equal(response.ok,ok,response.error || event)
      return response
    }
    socket.reject=(event,payload)=>socket.call(event,payload,false)
    // Ensure this client's latest snapshot incorporates changes made elsewhere.
    socket.sync=()=>socket.call('profile',{})
    await once(socket,'state',{signal:AbortSignal.timeout(5000)})
    if (!invite) invite=socket.snap.servers[0].invite
    socket.uid=socket.snap.meId
    return socket
  }
  return { connect, restart:async()=>{await stop(); await start()} }
}

test('Private rooms, posting and role revocation are enforced for every participant',async t=>{
  const { connect } = await fixture(t)
  const a=await connect('owner'), b=await connect('regular'), c=await connect('manager')
  const serverId=a.snap.servers[0].id
  const general=a.snap.channels.find(room=>room.type==='text').id
  const role={serverId,name:'Hosts',color:'#ffaa90',permissions:['manageChannels','manageMessages']}
  await b.reject('saveRole',role)
  await a.reject('saveRole',{...role,permissions:['owner']})
  const {id}=await a.call('saveRole',role)
  await a.reject('saveRole',role)
  await a.reject('editChannel',{id:general,privateRoleIds:[id]})
  await a.reject('createChannel',{serverId,type:'text',name:'bad',privateRoleIds:['unknown']})
  await a.call('assignRole',{serverId,id,memberId:c.uid,enabled:true})
  const {id:room}=await a.call('createChannel',{serverId,type:'text',name:'staff',privateRoleIds:[id]})
  const {id:secret}=await a.call('send',{channelId:room,text:'Private note'})
  const body=new FormData()
  body.append('file',new Blob(['Members only']),'agenda.txt')
  const file=await (await a.resource('/api/upload',body)).json()
  assert.ok(file.url)
  await a.call('send',{channelId:room,attachments:[file]})
  assert.equal((await b.resource(file.url)).status,404)
  assert.equal(await (await c.resource(file.url)).text(),'Members only')
  await b.sync()
  await c.sync()
  assert.ok(c.snap.messages.some(m=>m.id===secret))
  assert.ok(!b.snap.channels.some(x=>x.id===room))
  assert.ok(!b.snap.messages.some(m=>m.id===secret))
  assert.ok(!b.snap.servers[0].audit)
  assert.ok(!c.snap.servers[0].invite)
  await b.reject('send',{channelId:room,text:'Hi'})
  await b.reject('react',{id:secret,emoji:'💚'})
  await b.reject('typing',{channelId:room,active:true})
  await b.reject('editChannel',{id:room,name:'unlocked'})
  await c.reject('editChannel',{id:room,privateRoleIds:null})
  await c.reject('assignRole',{serverId,id,memberId:b.uid,enabled:true})
  await c.call('editChannel',{id:room,name:'secret'})
  await c.call('createChannel',{serverId,type:'voice',name:'Chat'})
  await c.reject('deleteChannel',{id:general})
  await a.call('editChannel',{id:general,readOnly:true})
  const {id:notice}=await c.call('send',{channelId:general,text:'Important dates'})
  const {id:ownerNote}=await a.call('send',{channelId:general,text:'House rules'})
  await b.reject('send',{channelId:general,text:'Spam'})
  await b.reject('pin',{id:notice})
  await b.reject('react',{id:notice,emoji:'💚'})
  await b.reject('delete',{id:notice})
  await c.call('delete',{id:secret})
  const {id:voice}=await a.call('createChannel',{serverId,type:'voice',name:'Lounge',privateRoleIds:[id]})
  await c.call('voice',{channelId:voice})
  await b.reject('voice',{channelId:voice})
  await a.call('assignRole',{serverId,id,memberId:c.uid,enabled:false})
  assert.equal(a.snap.voice.length,0)
  assert.equal((await c.resource(file.url)).status,404)
  await c.reject('voice',{channelId:voice})
  await c.reject('send',{channelId:room,text:'Hello'})
  await c.reject('delete',{id:ownerNote})
  await c.call('delete',{id:notice})
  await a.call('deleteRole',{serverId,id})
  assert.deepEqual(a.snap.channels.find(x=>x.id===room).privateRoleIds,[])
  await c.sync()
  assert.ok(!c.snap.channels.some(x=>x.id===room))
})

test('Moderation respects authority, current membership and timeouts across rejoin and restart',async t=>{
  const { connect,restart } = await fixture(t)
  const a=await connect('owner'), b=await connect('member'), c=await connect('moderator')
  const {id:serverId,invite}=a.snap.servers[0]
  const text=a.snap.channels.find(x=>x.type==='text').id
  const voice=a.snap.channels.find(x=>x.type==='voice').id
  const {id}=await a.call('saveRole',{serverId,name:'Mods',color:'#ffcc88',permissions:['moderate']})
  const assign=member=>a.call('assignRole',{serverId,id,memberId:member.uid,enabled:true})
  await assign(c)
  const moderate=(member,action,seconds)=>({serverId,memberId:member.uid,action,seconds,reason:'Review'})
  await b.reject('moderateMember',moderate(c,'kick'))
  await c.reject('moderateMember',moderate(c,'kick'))
  await c.reject('moderateMember',moderate(a,'ban'))
  await c.reject('moderateMember',moderate(b,'timeout',-10))
  await b.call('voice',{channelId:voice})
  await c.call('moderateMember',moderate(b,'timeout',600))
  assert.equal(c.snap.voice.length,0)
  await b.reject('voice',{channelId:voice})
  await b.reject('send',{channelId:text,text:'No'})
  await b.sync()
  assert.ok(b.snap.servers[0].timeouts[b.uid]>Date.now())
  assert.ok(!b.snap.servers[0].audit)
  await b.call('leaveServer',{id:serverId})
  await b.call('join',{invite})
  await b.reject('send',{channelId:text,text:'Still no'})
  await c.call('moderateMember',moderate(b,'timeout',0))
  await b.call('send',{channelId:text,text:'Yes'})
  await assign(b)
  await c.reject('moderateMember',moderate(b,'ban'))
  await a.call('moderateMember',moderate(b,'kick'))
  await b.call('join',{invite})
  assert.ok(!b.snap.servers[0].roles[0].memberIds.includes(b.uid))
  await c.call('moderateMember',moderate(b,'ban'))
  await b.reject('join',{invite})
  await restart()
  const returning=await connect('member',b.cookie)
  await returning.reject('join',{invite})
  const mod=await connect('moderator',c.cookie)
  assert.equal(mod.snap.servers[0].bans[0].id,b.uid)
  assert.equal(mod.snap.servers[0].audit[0].action,'Banned')
  await mod.call('moderateMember',moderate(b,'unban'))
  await returning.call('join',{invite})
  assert.ok(!returning.snap.servers[0].bans)
  assert.ok(!returning.snap.servers[0].audit)
})

test('Permission checks fall back safely and an expired timeout needs no database write',()=>{
  const server={id:'club', ownerId:'owner',memberIds:['owner','user'],timeouts:{user:Date.now()-1}}
  const channel={type:'text',serverId:'club'}
  assert.equal(canView(undefined,channel,'user'),false)
  assert.equal(canPost(server,channel,'user'),true)
  assert.equal(hasPermission(undefined,'owner','moderate'),false)
  assert.equal(canPost(server,{...channel,readOnly:true},'user'),false)
  assert.equal(canView(server,{...channel,privateRoleIds:[]},'user'),false)
  assert.equal(canPost(server,{...channel,readOnly:true,privateRoleIds:[]},'owner'),true)
})

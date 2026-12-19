import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { io } from 'socket.io-client'
import { createApp } from './app.mjs'
import { seed } from './seed.mjs'

const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64')
test('Custom emoji and stickers use private uploads, persist across cleanup and release only unreferenced files',async t=>{
  const dataDir = mkdtempSync(join(tmpdir(),'meowcord-emoji-'))
  const setupKey = randomBytes(32).toString('hex')
  const clients = new Set()
  let app,origin
  async function start(){
    app=createApp({dataDir,seed,setupKey})
    origin='http://127.0.0.1:'+await app.listen(0)
  }
  async function stop(){
    for (const s of clients) s.disconnect()
    clients.clear()
    await app.close()
  }
  t.after(async()=>{
    await stop()
    const target=realpathSync(dataDir)
    assert.equal(dirname(target),realpathSync(tmpdir()))
    assert.match(basename(target),/^meowcord-emoji-[a-z0-9]{6}$/i)
    rmSync(target,{recursive:true,force:true})
  })
  async function connect(username,invite,cookie){
    if (!cookie) {
      const res=await fetch(origin+'/api/auth/register',{
        method:'POST', headers:{Origin:origin,'Content-Type':'application/json'},
        body: JSON.stringify({username,password:randomBytes(20).toString('hex'),...(invite?{invite}:{setupKey})})
      })
      assert.ok((await res.json()).ok)
      cookie=res.headers.get('set-cookie').split(';')[0]
    }
    const headers={Origin:origin,Cookie:cookie}
    const s=io(origin,{extraHeaders:headers,transports:['websocket'],forceNew:true,reconnection:false})
    clients.add(s)
    s.cookie=cookie
    s.on('state',state=>{s.snap=state})
    s.call=async(event,payload,valid=true)=>{
      const result=await s.timeout(5000).emitWithAck(event,payload)
      assert.equal(result.ok,valid,result.error || event)
      return result
    }
    s.upload=async bytes=>{
      const body=new FormData()
      body.append('file',new Blob([bytes],{type:'image/gif'}),'test.gif')
      const response=await fetch(origin+'/api/upload',{method:'POST',headers,body})
      assert.equal(response.status,201)
      return response.json()
    }
    s.access=async url=>(await fetch(origin+url,{headers})).status
    await once(s,'state',{signal:AbortSignal.timeout(5000)})
    return s
  }
  await start()
  let owner=await connect('owner')
  const [home]=owner.snap.servers
  let guest=await connect('guest',home.invite)
  const {id:serverId}=await owner.call('createServer',{name:'Private'})
  const image=await owner.upload(gif)
  const url=image.url
  const emoji={serverId,url,name:'Cat_Loop'}
  await guest.call('addEmoji',{...emoji,serverId:home.id},false)
  await owner.call('addEmoji',{...emoji,url:(await guest.upload(gif)).url},false)
  await owner.call('addEmoji',{...emoji,url:(await owner.upload('just text')).url},false)
  await owner.call('addEmoji',{...emoji,url:(await owner.upload(Buffer.concat([gif,Buffer.alloc(1024*1024)]))).url},false)
  for (const name of ['meow3','🐱','bad code','a'.repeat(33)]) await owner.call('addEmoji',{...emoji,name},false)
  const {id}=await owner.call('addEmoji',emoji)
  await owner.call('addEmoji',{...emoji,name:'cat_loop'},false)
  await owner.call('addEmoji',{...emoji,name:'cat_loop',kind:'sticker'},false)
  await owner.call('addEmoji',{...emoji,name:'bad_kind',kind:'other'},false)
  const sticker=await owner.call('addEmoji',{...emoji,name:'hello_sticker',kind:'sticker'})
  assert.equal(await guest.access(url),404)
  await guest.call('join',{invite:owner.snap.servers.find(s=>s.id===serverId).invite})
  assert.deepEqual(guest.snap.servers.find(s=>s.id===serverId).emojis,[
    {id,url,name:'cat_loop'}, {id:sticker.id,url,name:'hello_sticker',kind:'sticker'}
  ])
  assert.equal(await guest.access(url),200)
  await guest.call('removeEmoji',{serverId,id},false)
  await guest.call('removeEmoji',{serverId,id:sticker.id},false)
  await guest.call('leaveServer',{id:serverId})
  assert.equal(await guest.access(url),404)

  // A server emote can be the sole surviving reference to an older upload.
  await stop()
  const db = new DatabaseSync(join(dataDir,'meowcord-v2.sqlite'))
  db.prepare("UPDATE records SET body=json_set(body,'$.createdAt',1) WHERE collection='uploads'").run()
  db.close()
  await start()
  owner=await connect('owner',null,owner.cookie)
  guest=await connect('guest',null,guest.cookie)
  assert.equal(await owner.access(url),200)
  assert.equal(owner.snap.servers.find(s=>s.id===serverId).emojis[1].kind,'sticker')
  await owner.call('removeEmoji',{serverId,id:sticker.id})
  assert.equal(await owner.access(url),200)
  const homeEmoji=await owner.call('addEmoji',{...emoji,serverId:home.id})
  await owner.call('deleteServer',{id:serverId})
  assert.equal(await guest.access(url),200)
  const channelId=owner.snap.channels.find(c=>c.serverId===home.id && c.type==='text').id
  const note=await owner.call('send',{channelId,attachments:[image]})
  await owner.call('removeEmoji',{serverId:home.id,id:homeEmoji.id})
  assert.equal(await guest.access(url),200)
  await owner.call('delete',{id:note.id})
  assert.equal(await owner.access(url),404)

  const lastFile=await owner.upload(gif)
  const last=await owner.call('addEmoji',{serverId:home.id,url:lastFile.url,name:'last_one'})
  await owner.call('removeEmoji',{serverId:home.id,id:last.id})
  assert.equal(await owner.access(lastFile.url),404)
})

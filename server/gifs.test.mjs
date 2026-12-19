import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { reactionQuery, registerGifs } from './gifs.mjs'
import { io } from 'socket.io-client'
import { createApp } from './app.mjs'
import { seed } from './seed.mjs'

const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64')
test('GIF favorites remain private, persist across sessions and only reference visible GIF uploads',async t=>{
  const dataDir = mkdtempSync(join(tmpdir(),'meowcord-gif-'))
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
    assert.match(basename(target),/^meowcord-gif-[a-z0-9]{6}$/i)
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
  const {id:channelId}=owner.snap.channels.find(c=>c.type==='text' && c.serverId===home.id)
  const image=await owner.upload(gif)
  const favorite={url:image.url,title:'Hello'}
  const save=item=>guest.call('favoriteGif',{...item,saved:true})
  await guest.call('favoriteGif',favorite,false) // not sent yet
  const invalid=await guest.upload('a text file')
  await guest.call('favoriteGif',{url:invalid.url,title:'invalid'},false)
  await guest.call('favoriteGif',{url:'http://example.com/not-private.gif',title:'invalid'},false)
  const note=await owner.call('send',{channelId,attachments:[image]})
  await save(favorite)
  await save(favorite)
  const local={url:'meow:hello',title:'Hello!'}
  await save(local)
  const remote={url:'https://nekos.best/api/v2/wave/1a23bcde-1111-2222-3333-444444444444.gif',title:'Wave'}
  await save(remote)
  assert.deepEqual(guest.snap.gifFavorites,[remote,local,favorite])
  assert.deepEqual(owner.snap.gifFavorites,[])
  await stop()
  await start()
  owner=await connect('owner',null,owner.cookie)
  guest=await connect('guest',null,guest.cookie)
  const second=await connect('guest',null,guest.cookie)
  assert.deepEqual(owner.snap.gifFavorites,[])
  assert.deepEqual(second.snap.gifFavorites,[remote,local,favorite])
  const updated=once(second,'state',{signal:AbortSignal.timeout(5000)})
  await guest.call('favoriteGif',{url:remote.url,saved:false})
  const [state]=await updated
  assert.deepEqual(state.gifFavorites,[local,favorite])

  // A resend uses a new upload owned by the recipient, never a forged attachment.
  await guest.call('send',{channelId,attachments:[image]},false)
  const copy=await guest.upload(gif)
  await guest.call('send',{channelId,attachments:[copy]})
  await owner.call('delete',{id:note.id})
  assert.equal(await guest.access(image.url),404)
  assert.equal(await owner.access(copy.url),200)
  await guest.call('favoriteGif',{url:image.url,saved:false})
  assert.deepEqual(guest.snap.gifFavorites,[local])
})

test('Reaction search understands anime titles, categories and reaction aliases',()=>{
  assert.equal(reactionQuery('Anime',()=>0).pathname,'/api/v2/happy')
  assert.equal(reactionQuery('anime hello').pathname,'/api/v2/wave')
  assert.equal(reactionQuery('anime high five').pathname,'/api/v2/highfive')
  assert.equal(reactionQuery('One Piece thumbs up').searchParams.get('query'),'one piece')
  assert.equal(reactionQuery('One Piece thumbs up').searchParams.get('category'),'thumbsup')
  assert.equal(reactionQuery('Naruto').searchParams.get('query'),'naruto')
  const url=reactionQuery('One Piece LOL')
  assert.equal(url.origin,'https://nekos.best')
  assert.equal(url.pathname,'/api/v2/search')
  assert.deepEqual(Object.fromEntries(url.searchParams),{query:'one piece',type:'2',amount:'10',category:'laugh'})
})

test('Reaction search requires a session, sends only valid queries and returns provider GIFs only',async()=>{
  const gif='https://nekos.best/api/v2/wave/1a23bcde-1111-2222-3333-444444444444.gif'
  let handler,requests=0
  registerGifs({get:(path,fn)=>{
    assert.equal(path,'/api/gifs')
    handler=fn
  }},{session:req=>req.session},async (url,options)=>{
    requests++
    assert.equal(url.hostname,'nekos.best')
    assert.equal(options.redirect,'error')
    if (url.pathname.endsWith('/cry')) return new Response(null,{status:404})
    if (url.pathname.endsWith('/angry')) throw Error()
    return Response.json({results:[
      {url:gif,anime_name:'Title'}, {url:gif.replace('nekos.best','example.org')},
      {url:gif.replace('gif','exe')}, {url:gif+'#fragment'}, null, {url:gif}
    ]})
  })
  async function search(q,session=true) {
    const result={statusCode:200}
    await handler({session,query:{q}},{
      sendStatus(code){result.statusCode=code},
      status(code){result.statusCode=code;return this},
      json(body){result.body=body}
    })
    return result
  }
  assert.equal((await search('wave',false)).statusCode,401)
  for(const input of ['','x'.repeat(81),'https://example.com/private','@name','#private']){
    assert.deepEqual((await search(input)).body,{items:[]})
  }
  assert.equal(requests,0)
  assert.deepEqual((await search('wave')).body,{items:[{url:gif,title:'Title'}]})
  assert.deepEqual((await search('cry')).body,{items:[]})
  assert.equal((await search('mad')).statusCode,503)
  for(let i=3;i<7;i++)await search('Naruto')
  assert.equal((await search('Naruto')).statusCode,429)
  assert.equal(requests,7)
})

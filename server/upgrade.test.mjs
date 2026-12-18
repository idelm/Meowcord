import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from './store.mjs'
import { seed } from './seed.mjs'

function older(t, claimed = true) {
  const dir = mkdtempSync(join(tmpdir(), 'meowcord-upgrade-'))
  const path = join(dir, 'old.sqlite')
  const store = new Store(path, seed)
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  store.save(
    ['users', {id:'me', name:'Owner'}],
    ['users', {id:'example', sample:true}],
    ['servers', {id:'cafe', icon:'cafe', name:'The Cat Café', memberIds:['me','example'], ownerId:'me'}],
    ['channels', {id:'general', type:'text', serverId:'cafe', name:'general'}],
    ['channels', {id:'dm-example', type:'dm', memberIds:['me','example']}],
    ['messages', {id:'post-1', authorId:'me', channelId:'general'}],
    ['messages', {id:'post-4', authorId:'example', channelId:'general'}],
    ['messages', {id:'post-16', authorId:'example', channelId:'dm-example'}]
  )
  if (claimed) store.save(['accounts',{id:'me',username:'owner'}],['sessions',{id:'session',userId:'me'}])
  return {store, reopen() { store.close(); return new Store(path,seed) }, path}
}
test('Pre-registration demo owner disappears without creating an account or server', t => {
  const f = older(t,false)
  const s = f.reopen()
  try {
    for (const map of [s.users,s.accounts,s.channels,s.servers,s.messages]) assert.equal(map.size,0)
  } finally { s.close() }
})
test('The owner retains one private group and login across upgrade and restart', t => {
  const f = older(t)
  const s = f.reopen()
  assert.equal(s.users.size,1)
  assert.equal(s.users.get('me').name,'Owner')
  assert.equal(s.sessions.get('session').userId,'me')
  assert.equal(s.messages.size,0)
  assert.equal(s.channels.size,2)
  assert.equal(s.servers.size,1)
  const [group] = s.servers.values()
  assert.deepEqual(group.memberIds,['me'])
  assert.equal(group.name,'Friends')
  assert.equal(s.servers.has('cafe'),false)
  s.close()
  const next = new Store(f.path,seed)
  try { assert.deepEqual([...next.servers.values()],[group]) } finally { next.close() }
})
test('Preserve real memberships, private messages, uploads and edits and remove dangling demo replies', t => {
  const f = older(t)
  const group = f.store.servers.get('cafe')
  f.store.save(
    ['users',{id:'friend',name:'Example'}],
    ['accounts',{id:'friend',username:'example'}],
    ['servers',{...group,memberIds:[...group.memberIds,'friend']}],
    ['messages',{id:'post-1',authorId:'me',channelId:'general',text:'An edit',editedAt:1}],
    ['messages',{id:'real-message',authorId:'friend',channelId:'general',replyTo:'post-4',reactions:{'⭐':['example','me']}}],
    ['messages',{id:'owner-note',authorId:'me',channelId:'dm-example',attachments:[{url:'/uploads/photo'}]}],
    ['uploads',{id:'/uploads/photo',ownerId:'me'}]
  )
  const s = f.reopen()
  try {
    assert.deepEqual(s.servers.get('cafe').memberIds,['me','friend'])
    assert.equal(s.messages.size,3)
    assert.deepEqual(s.messages.get('real-message').reactions,{'⭐':['me']})
    assert.equal(s.messages.get('real-message').replyTo,undefined)
    assert.equal(s.messages.get('post-1').text,'An edit')
    assert.deepEqual(s.channels.get('dm-example').memberIds,['me'])
    assert.equal(s.channels.get('dm-example').type,'dm')
    assert.ok(s.uploads.has(s.messages.get('owner-note').attachments[0].url))
  } finally { s.close() }
})

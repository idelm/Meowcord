import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHash, randomBytes } from 'node:crypto'
import express from 'express'
import { registerAuth } from './auth.mjs'
import { Store } from './store.mjs'
import { seed } from './seed.mjs'

const random = () => randomBytes(24).toString('base64url')
const sha = input => createHash('sha256').update(input).digest('hex')

async function fixture(t, { secure = false, setupKey = random() } = {}) {
  const app = express()
  const store = new Store(':memory:', seed)
  const revoked = []
  registerAuth(app, store, {
    setupKey, isSecure: () => secure, onRevoke: id => revoked.push(id)
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await once(server, 'close')
    store.close()
  })
  const host = '127.0.0.1:' + server.address().port
  const origin = (secure ? 'https://' : 'http://') + host
  async function request(path, body, cookie, override = {}) {
    const res = await fetch('http://' + host + '/api/auth/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json', Origin: origin,
        ...(cookie && { Cookie: cookie }), ...override
      },
      body: body ? JSON.stringify(body) : undefined
    })
    assert.equal(res.headers.get('cache-control'), 'no-store')
    const attributes = res.headers.get('set-cookie')
    return { ...(await res.json()), status: res.status, attributes, cookie: attributes?.split(';')[0] }
  }
  const username = 'Some_User'
  const password = random()
  return { request, store, revoked, owner: { username, password, setupKey } }
}

test('Setup requires the private key and one winner, even for concurrent registrations', async t => {
  const { request, store, owner } = await fixture(t)
  const status = await request('session')
  assert.equal(status.account, null)
  assert.equal(status.setupRequired, true)
  for (const collection of ['accounts', 'users', 'servers', 'channels', 'messages']) {
    assert.equal(store[collection].size, 0, 'Unconfigured host should have no ' + collection)
  }
  assert.equal((await request('register', { ...owner, setupKey: undefined })).status, 403)
  assert.equal((await request('register', { ...owner, username: 'x' })).status, 400)
  assert.equal((await request('register', { ...owner, password: 'abcd' })).status, 400)
  assert.equal((await request('register', owner, null, { Origin: 'https://other.example' })).status, 403)
  assert.equal((await request('register', owner, null, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal((await request('register', { ...owner, excessive: 'a'.repeat(4096) })).status, 413)
  const race = await Promise.all([
    request('register', owner),
    request('register', { ...owner, username: 'competitor' })
  ])
  assert.deepEqual(race.map(x => x.status).sort(), [200, 409])
  const first = race.find(r => r.ok)
  assert.equal(first.account.id, 'me')
  assert.equal(first.setupRequired, false)
  assert.match(first.attributes, /^meowcord-local=.+; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax$/)
  const current = await request('session', null, first.cookie)
  assert.deepEqual(current.account, first.account)
  assert.ok(!current.recoveryKey)
  const raw = first.cookie.split('=')[1]
  assert.equal(store.sessions.get(sha(raw)).userId, 'me')
  const disk = JSON.stringify(store.db.prepare('SELECT * FROM records').all())
  for (const secret of [owner.password, owner.setupKey, first.recoveryKey, raw]) {
    assert.ok(!disk.includes(secret))
  }
  const second = { ...owner, username: 'guest_123' }
  assert.equal((await request('register', second)).status, 403)
  assert.equal((await request('register', { ...second, invite: 'bad-code' })).status, 403)
  assert.equal(store.accounts.size, 1)
  assert.equal(store.users.size, 1)
  assert.equal(store.servers.size, 1)
  const [friends] = store.servers.values()
  assert.deepEqual(friends.memberIds, [first.account.id])
  const { invite } = friends
  const invited = await request('register', { ...second, invite: 'https://chat.example/invite/' + invite })
  assert.ok(invited.ok)
  assert.equal(store.accounts.size, 2)
  assert.equal(store.users.size, 2)
  assert.equal(store.servers.size, 1)
  assert.deepEqual(store.servers.get(friends.id).memberIds, [first.account.id, invited.account.id])
  assert.equal((await request('register', { ...second, username: 'GUEST_123', invite })).status, 409)
})

test('Authentication rotates secrets, revokes sessions and gives recovery keys one use', async t => {
  const { request, store, revoked, owner } = await fixture(t, { secure: true })
  const first = await request('register', { ...owner, name: 'Alex' })
  assert.equal(first.account.name, 'Alex')
  assert.equal(first.account.username, owner.username.toLowerCase())
  assert.match(first.attributes, /^__Host-meowcord=.+; HttpOnly; SameSite=Lax; Secure$/)
  const unknown = await request('login', { ...owner, username: 'no_such_user' })
  const incorrect = await request('login', { ...owner, password: random() })
  assert.equal(unknown.status, 401)
  assert.deepEqual(incorrect, unknown)
  const next = await request('login', { username: 'SOME_USER', password: owner.password })
  assert.deepEqual(next.account, first.account)
  assert.notEqual(next.cookie, first.cookie)
  const check = async (session, active) => {
    const result = await request('session', null, session.cookie)
    assert.equal(!!result.account, active)
  }
  await check(first, true)
  assert.equal((await request('revoke', {})).status, 401)
  assert.ok((await request('revoke', {}, next.cookie)).ok)
  await check(first, false)
  await check(next, true)
  assert.equal(revoked.length, 1)
  const another = await request('login', owner)
  const newPassword = random()
  assert.equal((await request('password', { password: random(), newPassword }, next.cookie)).status, 401)
  const changed = await request('password', { password: owner.password, newPassword }, next.cookie)
  assert.ok(changed.ok)
  assert.notEqual(changed.recoveryKey, first.recoveryKey)
  await check(next, false)
  await check(another, false)
  await check(changed, true)
  assert.equal((await request('login', owner)).status, 401)
  const recovery = { username: owner.username, newPassword: random(), recoveryKey: changed.recoveryKey }
  assert.equal((await request('recover', { ...recovery, recoveryKey: first.recoveryKey })).status, 401)
  const restored = await request('recover', recovery)
  assert.ok(restored.ok)
  await check(changed, false)
  assert.equal((await request('recover', recovery)).status, 401)
  assert.notEqual(restored.recoveryKey, changed.recoveryKey)
  const logout = await request('logout', {}, restored.cookie)
  assert.ok(logout.ok)
  assert.match(logout.attributes, /Max-Age=0/)
  await check(restored, false)
  assert.equal(store.sessions.size, 0)
  const final = await request('login', { username: owner.username, password: recovery.newPassword })
  await check(final, true)
  const session = store.sessions.values().next().value
  store.save(['sessions', { ...session, expiresAt: Date.now() - 1 }])
  await check(final, false)
})

test('An unconfigured host fails closed and repeated account requests are bounded', async t => {
  const { request, owner } = await fixture(t, { setupKey: '' })
  assert.equal((await request('register', owner)).status, 403)
  for (let i = 0; i < 8; i++) {
    const result = await request('recover', { username: owner.username, recoveryKey: random(), newPassword: random() })
    assert.equal(result.status, 401)
  }
  assert.equal((await request('recover', owner)).status, 429)
  for (let i = 0; i < 30; i++) {
    assert.equal((await request('register', owner)).status, 403)
  }
  assert.equal((await request('register', owner)).status, 429)
  assert.equal((await request('session')).setupRequired, true)
})

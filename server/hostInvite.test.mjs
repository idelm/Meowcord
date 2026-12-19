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

const token = () => randomBytes(24).toString('base64url')

test('Host invitations create standalone accounts, remain private and rotate independently of server links', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'meowcord-host-invite-'))
  const setupKey = token()
  const clients = []
  let app, origin
  async function start() {
    app = createApp({ dataDir, seed, setupKey })
    origin = 'http://127.0.0.1:' + await app.listen(0)
  }
  async function close() {
    for (const client of clients.splice(0)) client.disconnect()
    await app.close()
  }
  t.after(async () => {
    await close()
    const path = realpathSync(dataDir)
    assert.equal(dirname(path), realpathSync(tmpdir()))
    assert.match(basename(path), /^meowcord-host-invite-[a-z0-9]{6}$/i)
    rmSync(path, { recursive: true, force: true })
  })
  async function register(username, invitation, expected = 200) {
    const response = await fetch(origin + '/api/auth/register', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: token(), ...invitation })
    })
    const body = await response.json()
    assert.equal(response.status, expected, body.error)
    assert.ok(!('accountInvite' in body))
    if (expected !== 200) assert.equal(response.headers.get('set-cookie'), null)
    return response.headers.get('set-cookie')?.split(';')[0]
  }
  async function connect(cookie) {
    const client = io(origin, {
      extraHeaders: { Origin: origin, Cookie: cookie }, forceNew: true,
      transports: ['websocket'], reconnection: false
    })
    clients.push(client)
    client.snapshots = []
    client.on('state', state => {
      client.snapshots.push(state)
      client.state = state
    })
    client.request = (name, payload = {}) => client.timeout(15000).emitWithAck(name, payload)
    await once(client, 'state', { signal: AbortSignal.timeout(15000) })
    return client
  }
  function standalone(client) {
    assert.deepEqual(client.state.users.map(u => u.id), [client.state.meId])
    for (const key of ['servers', 'channels', 'messages', 'relationships', 'voice'])
      assert.deepEqual(client.state[key], [])
  }

  await start()
  await register('early', { accountInvite: token() }, 403)
  const hostCookie = await register('owner', { setupKey })
  const host = await connect(hostCookie)
  assert.equal(host.state.meId, 'me')
  const { accountInvite } = host.state
  const [{ invite, id }] = host.state.servers
  assert.match(accountInvite, /^[a-zA-Z0-9_-]{32}$/)
  assert.notEqual(accountInvite, invite)
  for (const invalid of [
    { invite: accountInvite }, { accountInvite: invite }, { accountInvite: token() },
    { accountInvite, invite }, { accountInvite: 'https://example.org/#invite=' + accountInvite },
    { accountInvite: 'https://example.org/?account=' + accountInvite },
    { accountInvite: 'http://example.org/#account=' + accountInvite },
    { accountInvite: 'http://127.0.0.1:1/#account=' + accountInvite }
  ]) await register('invalid', invalid, 403)

  const link = 'https://example.org/#account=' + accountInvite
  const guestCookie = await register('solo', { accountInvite: link })
  const solo = await connect(guestCookie)
  standalone(solo)
  assert.equal((await solo.request('join', { invite: link })).ok, false)
  assert.equal((await solo.request('rotateAccountInvite', { userId: 'me' })).ok, false)
  const member = await connect(await register('member', { invite }))
  assert.deepEqual(member.state.servers.map(s => s.id), [id])
  assert.equal((await member.request('createServer', { name: 'My own server' })).ok, true)
  assert.equal((await member.request('rotateAccountInvite')).ok, false)
  assert.equal(host.state.accountInvite, accountInvite)
  assert.equal((await host.request('rotateAccountInvite')).ok, true)
  const replacement = host.state.accountInvite
  assert.match(replacement, /^[a-zA-Z0-9_-]{32}$/)
  assert.notEqual(replacement, accountInvite)
  assert.equal(host.state.servers[0].invite, invite)
  await register('expired', { accountInvite: link }, 403)
  const raw = await connect(await register('rawcode', { accountInvite: replacement }))
  standalone(raw)
  assert.equal((await host.request('favoriteGif', { url: 'meow:lol', title: 'LOL' })).ok, true)
  assert.equal((await host.request('rotateInvite', { id })).ok, true)
  assert.notEqual(host.state.servers[0].invite, invite)
  assert.equal(host.state.accountInvite, replacement)
  await register('expired', { invite }, 403)
  for (const state of [...solo.snapshots, ...member.snapshots, ...raw.snapshots]) {
    assert.ok(!('accountInvite' in state))
    const serialized = JSON.stringify(state)
    assert.ok(!serialized.includes(accountInvite) && !serialized.includes(replacement))
  }
  await close()
  await start()
  const resumed = await connect(hostCookie)
  assert.equal(resumed.state.accountInvite, replacement)
  assert.equal(resumed.state.gifFavorites[0].url, 'meow:lol')
  standalone(await connect(guestCookie))
  standalone(await connect(await register('after_restart', { accountInvite: origin + '/#account=' + replacement })))
})

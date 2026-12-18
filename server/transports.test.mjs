import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { request } from 'node:http'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { io } from 'socket.io-client'
import { createApp } from './app.mjs'
import { seed } from './seed.mjs'

const poll = '/socket.io/?EIO=4&transport=polling'
const wait = (socket, event) => once(socket, event, { signal: AbortSignal.timeout(5000) })

async function fixture(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'meowcord-poll-'))
  const setupKey = randomBytes(32).toString('base64url')
  const credentials = { username: 'owner', password: randomBytes(24).toString('hex') }
  const app = createApp({ dataDir, seed, setupKey, desktop: true })
  const url = 'http://127.0.0.1:' + await app.listen(0)
  const clients = []
  t.after(async () => {
    for (const socket of clients) socket.disconnect()
    await app.close()
    const target = realpathSync(dataDir)
    assert.equal(dirname(target), realpathSync(tmpdir()))
    assert.match(basename(target), /^meowcord-poll-[a-z0-9]{6}$/i)
    rmSync(target, { recursive: true, force: true })
  })

  // Always connect to this test listener, including for simulated HTTPS
  // requests with the Host and forwarding headers set by a trusted proxy.
  function send(path, headers, body) {
    return new Promise((resolve, reject) => {
      const req = request(url + path, {
        method: body === undefined ? 'GET' : 'POST', headers, agent: false,
        signal: AbortSignal.timeout(5000)
      }, res => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { data += chunk })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, data }))
        res.on('error', reject)
      })
      req.on('error', reject)
      req.end(body)
    })
  }
  async function auth(route, headers = {}) {
    const body = route === 'register' ? { ...credentials, setupKey } : route === 'login' ? credentials : {}
    const res = await send('/api/auth/' + route, {
      'Content-Type': 'application/json', Origin: url, ...headers
    }, JSON.stringify(body))
    assert.equal(res.status, 200)
    return res.headers['set-cookie'][0].split(';')[0]
  }
  const Cookie = await auth('register')
  async function connect(websocket) {
    const socket = io(url, {
      transports: ['polling', 'websocket'], tryAllTransports: true,
      forceNew: true, reconnection: false, autoConnect: false,
      extraHeaders: { Origin: url, Cookie },
      transportOptions: websocket ? { websocket: { extraHeaders: websocket } } : {}
    })
    clients.push(socket)
    socket.connect()
    const [[state]] = await Promise.all([
      wait(socket, 'state'),
      wait(socket.io.engine, websocket ? 'upgradeError' : 'upgrade')
    ])
    return { socket, state }
  }
  return { app, url, Cookie, connect, auth, send }
}

test('A rejected WebSocket upgrade keeps polling alive alongside normal WebSockets', async t => {
  const { url, Cookie, auth, connect } = await fixture(t)
  const { socket: direct } = await connect()
  assert.equal(direct.io.engine.transport.name, 'websocket')
  const { socket: fallback, state } = await connect({ Origin: 'https://other.example', Cookie })
  assert.equal(fallback.io.engine.transport.name, 'polling')
  // A different login, even for the same account, cannot claim this SID.
  const secondCookie = await auth('login')
  const { socket: other } = await connect({ Origin: url, Cookie: secondCookie })
  assert.equal(other.io.engine.transport.name, 'polling')
  const channelId = state.channels.find(c => c.type === 'text').id
  for (const [sender, receiver] of [[fallback, direct], [direct, fallback]]) {
    const received = wait(receiver, 'state')
    const ack = await sender.timeout(3000).emitWithAck('send', { channelId, text: 'hello' })
    assert.equal(ack.ok, true)
    assert.equal((await received)[0].messages.at(-1)?.id, ack.id)
  }
  const closing = [direct, fallback, other].map(s => wait(s, 'disconnect'))
  await auth('logout', { Cookie })
  await Promise.all(closing)
})

test('Every poll and POST needs the same live login, authority and allowed origin', async t => {
  const { url, Cookie, auth, send } = await fixture(t)
  const other = await auth('login')
  const same = { Cookie, 'Sec-Fetch-Site': 'same-origin' }
  assert.equal((await send(poll, {})).status, 400)
  assert.equal((await send(poll + '&j=0', same)).status, 400)
  assert.equal((await send(poll, { Cookie, 'Sec-Fetch-Site': 'cross-site' })).status, 400)
  assert.equal((await send(poll, { Cookie, 'X-Forwarded-For': '127.0.0.1' })).status, 400)
  // Same-origin GETs commonly omit Origin. POSTs must still include it.
  const opened = await send(poll, same)
  assert.equal(opened.status, 200)
  assert.match(opened.headers['cache-control'], /no-store/)
  assert.equal(opened.headers['cross-origin-resource-policy'], 'same-origin')
  const path = poll + '&sid=' + JSON.parse(opened.data.slice(1)).sid
  const valid = { ...same, Origin: url }
  for (const headers of [{}, { Cookie: other }, { Cookie, Host: 'localhost' },
    { Cookie, Origin: 'https://other.example' }, { Cookie, 'Sec-Fetch-Site': 'same-site' }]) {
    assert.equal((await send(path, headers)).status, 400)
  }
  for (const headers of [same, { ...valid, Cookie: other }, { ...same, Origin: 'https://other.example' }]) {
    assert.equal((await send(path, headers, '40')).status, 400)
  }
  assert.equal((await send(path, valid, '40')).status, 200)
  assert.match((await send(path, same)).data, /"state"/)
  assert.equal((await send(path, valid, '1')).status, 200)
  await auth('logout', { Cookie })
  assert.equal((await send(poll, same)).status, 400)
})

test('Polling through a proxy honors the current public address and keeps local clients online', async t => {
  const { app, connect, send, auth } = await fixture(t)
  const { socket } = await connect()
  const Host = 'chat.example'
  const Origin = 'https://' + Host
  const proxy = { Host, 'X-Forwarded-Proto': 'https', 'CF-Connecting-IP': '192.0.2.6' }
  app.setPublicUrl(Origin)
  const Cookie = await auth('login', { ...proxy, Origin })
  const opened = await send(poll, { ...proxy, Cookie })
  assert.equal(opened.status, 200)
  const path = poll + '&sid=' + JSON.parse(opened.data.slice(1)).sid
  assert.equal((await send(path, { ...proxy, Cookie, Origin }, '40')).status, 200)
  assert.match((await send(path, { ...proxy, Cookie })).data, /"state"/)
  const changed = wait(socket, 'state')
  app.setPublicUrl('')
  assert.equal((await changed)[0].publicUrl, '')
  assert.equal((await send(path, { ...proxy, Cookie })).status, 400)
  assert.equal((await send(poll, { ...proxy, Cookie })).status, 400)
  assert.equal(socket.connected, true)
})

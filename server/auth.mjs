import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import express from 'express'
import { privateGroup } from './seed.mjs'

const derive = promisify(scrypt)
const scryptParams = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }
const lifetime = 14 * 24 * 60 * 60
const randomToken = () => randomBytes(32).toString('base64url')
const digest = value => createHash('sha256').update(value).digest('hex')
const equal = (a, b) => timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
const loginError = 'Incorrect username or password.'
const recoveryError = 'Incorrect username or recovery key.'
const signIn = 'Sign in required.'

class Failure extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function requireInput(condition, message, status = 400) {
  if (!condition) throw new Failure(status, message)
}

function handle(value) {
  const username = typeof value === 'string' ? value.trim().toLowerCase() : ''
  requireInput(/^[a-z0-9_]{3,24}$/.test(username), 'Use 3–24 letters, numbers or underscores for your username.')
  return username
}

function password(value) {
  requireInput(typeof value === 'string' && value.isWellFormed() &&
    value.length >= 12 && value.length <= 128 && value.trim(),
    'Use a password of 12–128 characters.')
  return value
}

function inviteCode(input) {
  if (typeof input !== 'string' || input.length > 1024) return ''
  try {
    const url = new URL(input.trim())
    return url.searchParams.get('invite') || url.hash.replace(/^#(?:invite[=/])?/, '') ||
      url.pathname.split('/').filter(Boolean).at(-1)
  } catch {
    return input.trim()
  }
}

function accountCode(input, origin) {
  if (typeof input !== 'string' || input.length > 1024) return ''
  const value = input.trim()
  if (/^[A-Za-z0-9_-]{32}$/.test(value)) return value
  try {
    const url = new URL(value)
    // The host's local-only web UI copies its current loopback address.
    const local = url.protocol === 'http:' && url.origin === origin && ['127.0.0.1', 'localhost'].includes(url.hostname)
    if ((!local && url.protocol !== 'https:') || url.username || url.password || url.pathname !== '/' || url.search) return ''
    return /^#account=([A-Za-z0-9_-]{32})$/.exec(url.hash)?.[1] || ''
  } catch {
    return ''
  }
}

// Keep at most two 128 MiB scrypt jobs in flight. The combined per-IP and
// per-username bounds also cap the tracking map for untrusted input.
function throttle() {
  const buckets = new Map()
  return function take(key, limit, duration) {
    const now = Date.now()
    if (buckets.size >= 4096) {
      for (const [id, value] of buckets) if (value.until <= now) buckets.delete(id)
    }
    let bucket = buckets.get(key)
    if (!bucket || bucket.until <= now) {
      requireInput(buckets.size < 4096, 'Please try again in a minute.', 429)
      bucket = { count: 0, until: now + duration }
      buckets.set(key, bucket)
    }
    requireInput(++bucket.count <= limit, 'Too many attempts. Please try again in a few minutes.', 429)
    return () => buckets.delete(key)
  }
}

function cookieName(secure) {
  return secure ? '__Host-meowcord' : 'meowcord-local'
}

function setSessionCookie(res, secure, token) {
  const attributes = [
    cookieName(secure) + '=' + token,
    'Path=/',
    'Max-Age=' + (token ? lifetime : 0),
    'HttpOnly',
    'SameSite=Lax'
  ]
  if (secure) attributes.push('Secure')
  res.setHeader('Set-Cookie', attributes.join('; '))
}

export function registerAuth(app, store, {
  setupKey,
  allowSetup = () => true,
  isSecure = req => !!req.socket.encrypted,
  clientIp = req => req.socket.remoteAddress,
  onRevoke = () => {}
} = {}) {
  const take = throttle()
  const router = express.Router()
  let busy = 0

  async function hash(value, salt) {
    requireInput(busy < 2, 'Account service is busy. Try again in a moment.', 429)
    busy++
    try {
      return (await derive(value, Buffer.from(salt, 'hex'), 32, scryptParams)).toString('hex')
    } finally {
      busy--
    }
  }

  async function credentials(id, username, newPassword) {
    const salt = randomBytes(16).toString('hex')
    const recoveryKey = 'mc-' + randomToken()
    const account = {
      id, username, salt, passwordHash: await hash(newPassword, salt),
      recoveryHash: digest(recoveryKey)
    }
    return { account, recoveryKey }
  }

  async function verify(account, supplied) {
    // Checking a missing account also incurs the full cost of scrypt.
    const candidate = await hash(supplied, account?.salt ?? randomBytes(16).toString('hex'))
    requireInput(account && equal(candidate, account.passwordHash) &&
      store.accounts.get(account.id) === account, loginError, 401)
  }

  function session(req) {
    const prefix = cookieName(isSecure(req)) + '='
    const value = req.headers.cookie?.split(';').map(entry => entry.trim())
      .find(entry => entry.startsWith(prefix))?.slice(prefix.length)
    if (!value || !/^[a-zA-Z0-9_-]{43}$/.test(value)) return
    const current = store.sessions.get(digest(value))
    if (current && current.expiresAt > Date.now() && store.accounts.has(current.userId)) return current
  }

  function respond(res, userId, recoveryKey) {
    const user = store.users.get(userId)
    res.json({
      ok: true,
      setupRequired: store.accounts.size === 0,
      account: user ? { id: user.id, username: user.username, name: user.name } : null,
      recoveryKey
    })
  }

  function commit(changes, revoked) {
    store.apply(changes, revoked.map(s => ['sessions', s.id]))
    for (const s of revoked) onRevoke(s.id)
  }

  function issue(req, res, userId, changes = [], recoveryKey, replaceAll = false) {
    const previous = session(req)
    const now = Date.now()
    const token = randomToken()
    const next = { id: digest(token), userId, expiresAt: now + lifetime * 1000 }
    const revoked = []
    const keep = []
    for (const s of store.sessions.values()) {
      if (s.expiresAt <= now || s.id === previous?.id || (replaceAll && s.userId === userId)) {
        revoked.push(s)
      } else if (s.userId === userId) {
        keep.push(s)
      }
    }
    // Retain the newest twelve sessions, including the new one.
    revoked.push(...keep.slice(0, Math.max(0, keep.length - 11)))
    commit([...changes, ['sessions', next]], revoked)
    setSessionCookie(res, isSecure(req), token)
    respond(res, userId, recoveryKey)
  }

  const expired = [...store.sessions.values()].filter(s => s.expiresAt <= Date.now())
  if (expired.length) commit([], expired)

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (req.method === 'POST') {
      // Validate the browser's exact origin before parsing or processing any
      // requests. The host/proxy allowlist belongs to the outer HTTP server.
      const origin = (isSecure(req) ? 'https://' : 'http://') + req.headers.host
      requireInput(req.headers.origin === origin, 'Use the same site to sign in.', 403)
      requireInput(req.is('application/json'), 'Expected a JSON request.', 415)
      const ip = clientIp(req)
      take('ip:' + ip, 40, 60_000)
    }
    next()
  })
  router.use(express.json({ limit: '4kb', inflate: false }))

  router.get('/session', (req, res) => respond(res, session(req)?.userId))

  function invitation(code) {
    const server = code && Array.from(store.servers.values()).find(s => s.invite === code)
    requireInput(server, 'Use a valid invitation to create an account.', 403)
    return server
  }

  router.post('/register', async (req, res) => {
    const first = store.accounts.size === 0
    const body = req.body ?? {}
    // Registration modes are disjoint. Never try another invitation type
    // after validation fails, including if the link changed during scrypt.
    const accountOnly = body.accountInvite !== undefined && body.accountInvite !== ''
    const code = accountOnly ? accountCode(body.accountInvite, req.headers.origin) : inviteCode(body.invite)
    function validateInvite() {
      if (!accountOnly) return invitation(code)
      const current = store.accountInvites.get('me')?.code
      requireInput((body.invite === undefined || body.invite === '') && code && current &&
        store.accounts.has('me') && equal(digest(current), digest(code)),
        'Use a valid account invitation to create an account.', 403)
      return null
    }
    if (first) {
      requireInput(allowSetup(req), 'The host must set up this server on their own computer first.', 403)
      requireInput(typeof setupKey === 'string' && setupKey.length > 0 && typeof body.setupKey === 'string' &&
        equal(digest(setupKey), digest(body.setupKey)), 'A valid private setup key is required.', 403)
    } else {
      validateInvite()
    }
    const username = handle(body.username)
    const name = typeof body.name === 'string' ? body.name.trim() || username : username
    requireInput(name.length <= 32 && name.isWellFormed(), 'Display names must be at most 32 characters.')
    const id = first ? 'me' : randomUUID()
    const { account, recoveryKey } = await credentials(id, username, password(body.password))
    // Other authentication requests or invitation changes can finish while
    // scrypt runs. Validate ownership and membership against current records.
    requireInput(!first || store.accounts.size === 0, 'This host is already set up. Ask for an invitation.', 409)
    requireInput(!store.accountByName(username), 'That username is already in use.', 409)
    const avatars = [1,14,15,16,11,8,9,10,12,13,3,4,5,6,7]
    const avatar = avatars[store.accounts.size % avatars.length]
    const user = {
      color: first ? '#ffa3c7' : '#91c9fa', status: 'online', avatar: '/art/' + (first ? 1 : avatar) + '.webp',
      ...store.users.get(id), id, username, name, bio: '', activity: ''
    }
    const changes = [['users', user], ['accounts', account]]
    if (first) {
      changes.push(...privateGroup(id))
    } else {
      const server = validateInvite()
      if (server) changes.push(['servers', { ...server, memberIds: [...server.memberIds, id] }])
    }
    issue(req, res, id, changes, recoveryKey)
  })

  router.post('/login', async (req, res) => {
    const username = handle(req.body?.username)
    const supplied = password(req.body.password)
    const reset = take('login:' + username, 8, 5 * 60_000)
    const account = store.accountByName(username)
    await verify(account, supplied)
    reset()
    issue(req, res, account.id)
  })

  router.post('/logout', (req, res) => {
    const current = session(req)
    if (current) commit([], [current])
    setSessionCookie(res, isSecure(req), '')
    respond(res)
  })

  router.post('/revoke', (req, res) => {
    const current = session(req)
    requireInput(current, signIn, 401)
    const others = [...store.sessions.values()].filter(s => s.userId === current.userId && s.id !== current.id)
    if (others.length) commit([], others)
    respond(res, current.userId)
  })

  router.post('/password', async (req, res) => {
    const current = session(req)
    requireInput(current, signIn, 401)
    const account = store.accounts.get(current.userId)
    const next = password(req.body?.newPassword)
    const reset = take('change:' + account.username, 8, 5 * 60_000)
    await verify(account, password(req.body.password))
    requireInput(next !== req.body.password, 'Choose a different new password.')
    const result = await credentials(account.id, account.username, next)
    requireInput(session(req) === current && store.accounts.get(account.id) === account, signIn, 401)
    reset()
    issue(req, res, account.id, [['accounts', result.account]], result.recoveryKey, true)
  })

  router.post('/recover', async (req, res) => {
    const username = handle(req.body?.username)
    const reset = take('recover:' + username, 8, 5 * 60_000)
    const account = store.accountByName(username)
    const key = typeof req.body.recoveryKey === 'string' ? req.body.recoveryKey.trim() : ''
    const match = equal(digest(key), account?.recoveryHash ?? digest(''))
    requireInput(account && key && match, recoveryError, 401)
    const result = await credentials(account.id, account.username, password(req.body.newPassword))
    requireInput(store.accounts.get(account.id) === account, recoveryError, 401)
    reset()
    issue(req, res, account.id, [['accounts', result.account]], result.recoveryKey, true)
  })

  router.use((err, req, res, next) => {
    if (res.headersSent) return next(err)
    if (err instanceof Failure) return res.status(err.status).json({ ok: false, error: err.message })
    if (err.status && err.status < 500) return res.status(err.status).json({ ok: false, error: 'Invalid request.' })
    // Never log request bodies, authorization cookies, passwords or recovery keys.
    console.error('Account operation failed.', err.code || err.name)
    res.status(500).json({ ok: false, error: 'Could not complete that account operation.' })
  })
  app.use('/api/auth', router)
  return { session }
}

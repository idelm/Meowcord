import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import multer from 'multer'
import { Server } from 'socket.io'
import { Store } from './store.mjs'
import { registerChat } from './chat.mjs'
import { registerAuth } from './auth.mjs'
import { registerGifs } from './gifs.mjs'
import { registerEmbeds } from './embeds.mjs'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const files = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 + 1, files: 1, fields: 0 }
}).single('file')

// Only display known media inline. In particular, never serve HTML or SVG
// under the app's origin as an executable document, even under a fake MIME type.
function mediaType(data) {
  const starts = prefix => data.subarray(0, prefix.length).equals(Buffer.from(prefix, 'latin1'))
  if (starts('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (starts('\xff\xd8\xff')) return 'image/jpeg'
  if (starts('GIF87a') || starts('GIF89a')) return 'image/gif'
  const format = data.toString('latin1', 8, 12)
  if (starts('RIFF') && format === 'WEBP') return 'image/webp'
  if (starts('RIFF') && format === 'WAVE') return 'audio/wav'
  if (starts('ID3') || starts('\xff\xfb')) return 'audio/mpeg'
  if (starts('OggS')) return 'audio/ogg'
  if (starts('\x1a\x45\xdf\xa3')) return 'video/webm'
  if (data.toString('latin1', 4, 8) === 'ftyp') {
    if (format === 'avif' || format === 'avis') return 'image/avif'
    if (format === 'M4A ') return 'audio/mp4'
    return 'video/mp4'
  }
  return 'application/octet-stream'
}

function safeName(original) {
  const decoded = Buffer.from(original, 'latin1').toString('utf8')
  const name = decoded.includes('\ufffd') ? original : decoded
  return name.replace(/[\x00-\x1f\\/<>:"|?*\x7f]/g, '_').trim().slice(0, 180) || 'attachment'
}

function parseOrigin(value) {
  if (!value) return ''
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.origin !== value.replace(/\/$/, '') || url.username || url.password)
    throw Error('MEOWCORD_PUBLIC_URL must be an HTTPS origin without a path.')
  return url.origin
}

export function createApp({ dataDir, seed, host = '127.0.0.1', setupKey,
  publicUrl = '', desktop = false, iceServers = [], maxUploadBytes = 2 * 1024 ** 3 }) {
  publicUrl = parseOrigin(publicUrl)
  const uploads = resolve(dataDir, 'uploads-v2')
  mkdirSync(uploads, { recursive: true })
  const store = new Store(resolve(dataDir, 'meowcord-v2.sqlite'), seed)
  const app = express()
  const http = createServer(app)

  const local = req => ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
    /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(req.headers.host || '') &&
    !['cf-connecting-ip','cf-ray','x-forwarded-proto','x-forwarded-for','forwarded'].some(key=>key in req.headers)
  const isSecure = req => !!publicUrl && 'https://' + req.headers.host === publicUrl &&
    (req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https')
  function clientIp(req) {
    if (!isSecure(req)) return req.socket.remoteAddress
    const supplied = desktop ? req.headers['cf-connecting-ip'] :
      req.headers['x-forwarded-for']?.split(',').at(-1)?.trim()
    return isIP(supplied || '') ? supplied : req.socket.remoteAddress
  }
  // One explicit HTTPS origin behind a trusted TLS-terminating proxy. Any
  // forwarded request claiming to be localhost fails the local-only test.
  function allowed(req) {
    const { host: authority, origin } = req.headers
    const site = local(req) ? 'http://' + authority : isSecure(req) ? publicUrl : ''
    if (!site || (origin && origin !== site)) return false
    if (req.method !== 'GET' && req.method !== 'HEAD' && !origin) return false
    if (req.headers.upgrade && !origin) return false
    return true
  }

  const io = new Server(http, {
    serveClient: false,
    maxHttpBufferSize: 64 * 1024,
    transports: ['polling', 'websocket']
  })
  // Remove files only after their final reference disappears. Unsent uploads
  // from abandoned drafts are collected at launch after a day of grace.
  function discardUnused(urls) {
    const pending = new Set(urls.filter(url => /^\/uploads\/[a-f0-9]{48}$/.test(url) && store.uploads.has(url)))
    if (!pending.size) return
    for (const user of store.users.values()) pending.delete(user.avatar)
    for (const s of store.servers.values()) for (const emoji of s.emojis??[]) pending.delete(emoji.url)
    for (const message of store.messages.values()) {
      for (const item of message.attachments ?? []) pending.delete(item.url)
    }
    for (const url of pending) {
      try {
        store.delete('uploads', url)
        unlinkSync(resolve(uploads, url.slice('/uploads/'.length)))
      } catch (error) {
        if (error.code !== 'ENOENT') console.error('Could not remove unused attachment', error)
      }
    }
  }
  const cutoff = Date.now() - 24 * 3600 * 1000
  discardUnused(Array.from(store.uploads.values()).filter(file => file.createdAt < cutoff).map(file => file.id))
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    if (!allowed(req)) return res.sendStatus(403)
    res.set({
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://static.klipy.com https://static1.klipy.com https://static2.klipy.com https://media.klipy.com https://nekos.best; media-src 'self' blob:; frame-src https://www.youtube-nocookie.com https://player.vimeo.com; connect-src 'self' https://api.klipy.com " +
        (isSecure(req) ? 'wss://' : 'ws://') + req.headers.host + "; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Frame-Options': 'DENY'
    })
    if (req.path.startsWith('/uploads/') || req.path.startsWith('/api/') || req.path.startsWith('/invite/'))
      res.set('Cache-Control', 'private, no-store')
    next()
  })
  const auth = registerAuth(app, store, {
    setupKey, isSecure, clientIp, allowSetup: req => !desktop || local(req),
    onRevoke(id) {
      for (const socket of io.of('/').sockets.values()) {
        if (socket.data.sessionId === id) socket.disconnect(true)
      }
    }
  })
  // Engine.IO handles these requests outside Express. Its allowRequest hook
  // only sees initial handshakes, so check every poll, POST and upgrade here.
  io.engine.use((req, res, next) => {
    const { sid, transport, j } = req._query
    const site = req.headers['sec-fetch-site']
    if (!allowed(req) || j !== undefined || (site && site !== 'same-origin')) {
      return next(new Error('Invalid transport origin or format.'))
    }
    // Direct WebSockets get the usual sign-in error in registerChat. For
    // polling, each follow-up request must belong to the original login.
    if (transport === 'polling' || sid) {
      const session = auth.session(req)
      if (!session) return next(new Error('Sign in required.'))
      if (sid) {
        const initial = Object.hasOwn(io.engine.clients, sid) && io.engine.clients[sid].request
        if (!initial || initial.headers.host !== req.headers.host || auth.session(initial)?.id !== session.id) {
          return next(new Error('Invalid transport session.'))
        }
      }
    }
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    next()
  })
  const { broadcast, canSeeFile } = registerChat(io, store, discardUnused, auth,
    () => ({publicUrl, iceServers: publicUrl ? iceServers : []}))
  registerEmbeds(app,auth)
  registerGifs(app,auth)
  app.get('/api/health', (req, res) => res.json({ ok: true, app: 'Meowcord', needsSetup: !store.accounts.size, publicUrl }))
  const uploading = new Map()
  app.post('/api/upload', (req, res) => {
    const ownerId = auth.session(req)?.userId
    if (!ownerId) return res.status(401).json({ error: 'Please reconnect to upload files.' })
    if ((uploading.get(ownerId)||0) >= 3 || uploading.size >= 8)
      return res.status(429).json({error:'Wait a moment for the other uploads to finish.'})
    uploading.set(ownerId,(uploading.get(ownerId)||0)+1)
    let reserved = true
    function release() {
      if (!reserved) return
      reserved = false
      const active = uploading.get(ownerId)-1
      if (active) uploading.set(ownerId,active)
      else uploading.delete(ownerId)
    }
    res.once('close', release)
    files(req, res, error => {
      release()
      if (res.destroyed) return
      if (auth.session(req)?.userId !== ownerId) return res.sendStatus(401)
      if (error?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Files must be 12 MB or smaller.' })
      if (error || !req.file) return res.status(400).json({ error: 'Choose one file to upload.' })
      const { buffer, originalname: name, size } = req.file
      let used = 0
      for (const item of store.uploads.values()) if (item.ownerId === ownerId) used += item.attachment.size
      if (used + size > maxUploadBytes) return res.status(413).json({error:'Your upload storage is full.'})
      const key = randomBytes(24).toString('hex')
      const url = '/uploads/' + key
      const attachment = { url, name: safeName(name), type: mediaType(buffer), size }
      const filename = resolve(uploads, key)
      try {
        writeFileSync(filename, buffer, { flag: 'wx' })
        try {
          store.save(['uploads', { id: url, ownerId, attachment, createdAt: Date.now() }])
        } catch (e) {
          unlinkSync(filename)
          throw e
        }
        res.status(201).json(attachment)
      } catch (e) {
        console.error('Cannot save attachment', e)
        res.status(500).json({ error: 'Cannot save the file. Check available disk space.' })
      }
    })
  })
  app.get('/uploads/:key', (req, res) => {
    const userId = auth.session(req)?.userId
    if (!userId) return res.sendStatus(401)
    const { key } = req.params
    const file = store.uploads.get('/uploads/' + key)?.attachment
    if (!file || !canSeeFile(userId,file.url)) return res.sendStatus(404)
    res.set('Content-Security-Policy', "sandbox; default-src 'none'")
    if (file.type === 'application/octet-stream' || req.query.download !== undefined) res.attachment(file.name)
    res.type(file.type).sendFile(resolve(uploads, key))
  })
  app.use(express.static(dist))
  app.get('/invite/:code', (req, res) => res.redirect('/#invite=' + encodeURIComponent(req.params.code)))

  return {
    get needsSetup(){return store.accounts.size===0},
    setPublicUrl(value) {
      const next = parseOrigin(value)
      if (next === publicUrl) return
      // The initial polling request's TCP socket can already have closed by
      // the time sharing changes. Identify the old public connections first.
      const remote = [...io.of('/').sockets.values()].filter(s => isSecure(s.request))
      publicUrl = next
      for (const socket of remote) socket.disconnect(true)
      broadcast()
    },
    listen(port) {
      return new Promise((accept, reject) => {
        http.once('error', reject)
        http.listen(port, host, () => {
          http.off('error', reject)
          accept(http.address().port)
        })
      })
    },
    async close() {
      await io.close()
      store.close()
    }
  }
}

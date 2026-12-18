import { randomBytes } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { get } from 'node:https'
import { BlockList, isIP } from 'node:net'

const maxHtml = 384 * 1024
const maxMedia = 16 * 1024 * 1024
const budget = 64 * 1024 * 1024
const minute = 60_000

// We use only public A records. No IP literals, OS search suffixes, proxies,
// fallback address families, alternate ports, or unvalidated redirects.
const excluded = new BlockList()
for (const subnet of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8',
  '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24',
  '192.31.196.0/24', '192.52.193.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '192.175.48.0/24', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24',
  '224.0.0.0/4', '240.0.0.0/4'
]) {
  const [network, bits] = subnet.split('/')
  excluded.addSubnet(network, Number(bits))
}
excluded.addAddress('168.63.129.16') // Azure host services

class Rejected extends Error {}

function webUrl(value, base) {
  if (typeof value !== 'string' || !value || value.length > 4096 ||
      /[\x00-\x20\x7f\\]/.test(value) ||
      (!base && !/^https:\/\//i.test(value)) ||
      /^(?:https:)?\/\/[^/?#]*@/i.test(value)) throw new Rejected()
  let url
  try { url = new URL(value, base) } catch { throw new Rejected() }
  const host = url.hostname
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      host.length > 253 || !host.includes('.') || isIP(host) ||
      !host.split('.').every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) ||
      /\.(?:localhost|localdomain|local|internal|lan|home|onion|test|invalid|example|arpa)$/.test(host) ||
      url.href.length > 4096) throw new Rejected()
  // URL fragments can carry private client state. Never send or cache them.
  url.hash = ''
  return url
}

async function addresses(host, signal) {
  const resolver = new Resolver({ timeout: 2500, tries: 1 })
  const stop = () => resolver.cancel()
  signal.addEventListener('abort', stop, { once: true })
  try { return await resolver.resolve4(host + '.') }
  finally { signal.removeEventListener('abort', stop) }
}

async function fetchPublic(target, network, consume) {
  const signal = AbortSignal.timeout(12_000)
  let url = webUrl(target)
  for (let redirects = 0; redirects <= 3; redirects++) {
    signal.throwIfAborted()
    const candidates = await network.resolve(url.hostname, signal)
    if (!candidates.length || candidates.some(ip => isIP(ip) !== 4 || excluded.check(ip))) throw new Rejected()
    // Connect directly to the exact checked address. SNI, certificate validation
    // and the Host header use the original hostname. No client headers are sent.
    const response = await new Promise((resolve, reject) => {
      const req = network.get({
        hostname: candidates[0], port: 443, family: 4, agent: false, signal,
        servername: url.hostname, rejectUnauthorized: true,
        path: url.pathname + url.search, maxHeaderSize: 32 * 1024,
        headers: {
          Host: url.hostname, 'User-Agent': 'MeowcordBot/2.0 (Link preview)',
          Accept: '*/*', 'Accept-Encoding': 'identity'
        }
      }, resolve)
      req.on('error', reject)
    })
    try {
      const { statusCode, headers } = response
      if ([301, 302, 303, 307, 308].includes(statusCode)) {
        url = webUrl(headers.location, url)
        continue
      }
      if (statusCode !== 200 || (headers['content-encoding'] || 'identity') !== 'identity') {
        throw new Error('Preview unavailable')
      }
      return await consume(url, response)
    } finally {
      response.destroy()
    }
  }
  throw new Rejected()
}

// Trust neither the external Content-Type nor the filename on its own.
// Only these binary formats can ever be served through the media endpoint.
function mediaType(data) {
  const first = data.toString('latin1', 0, 12)
  if (first.startsWith('GIF87a') || first.startsWith('GIF89a')) return 'image/gif'
  if (first.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (first.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (first.startsWith('RIFF') && first.endsWith('WEBP')) return 'image/webp'
  if (first.startsWith('RIFF') && first.endsWith('WAVE')) return 'audio/wav'
  if (first.startsWith('ID3') || /^\xff[\xfa\xfb\xf2\xf3]/.test(first)) return 'audio/mpeg'
  if (first.startsWith('OggS')) return 'audio/ogg'
  if (first.startsWith('\x1a\x45\xdf\xa3')) return 'video/webm'
  if (first.slice(4, 8) === 'ftyp' && first.length === 12) {
    if (['avif', 'avis'].includes(first.slice(8))) return 'image/avif'
    if (['M4A ', 'M4B '].includes(first.slice(8))) return 'audio/mp4'
    if (/^(?:mp4.|iso.|avc1|M4V |dash)$/.test(first.slice(8))) return 'video/mp4'
  }
  throw new Rejected()
}

function plain(value = '', size = 240) {
  const names = { amp: '&', quot: '"', lt: '<', gt: '>', apos: "'", nbsp: ' ', ndash: '–', mdash: '—' }
  return value.replace(/&(#(?:x[0-9a-f]{1,6}|\d{1,7})|[a-z]{2,8});/gi, (text, key) => {
    if (key[0] !== '#') return Object.hasOwn(names, key) ? names[key] : text
    const n = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1))
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
  }).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, size)
}

function provider(url) {
  if (/(^|\.)klipy\.com$/.test(url.hostname)) return 'KLIPY'
  if (/(^|\.)giphy\.com$/.test(url.hostname)) return 'GIPHY'
  if (/(^|\.)tenor\.com$/.test(url.hostname)) return 'Tenor'
}

function basic(url) {
  const site = provider(url) || url.hostname
  const slug = url.pathname.split('/').filter(Boolean).at(-1) || ''
  return {
    kind: 'link', url: url.href, site,
    title: provider(url) && slug ? plain(slug.replace(/[-_]+/g, ' '), 100) + ' · ' + site : site
  }
}

// A bounded scan of public metadata, never a browser. Do not interpret
// script, iframe, embed HTML, oEmbed markup, links or tracking pixels.
function metadata(html, url) {
  const fields = new Map()
  for (const [tag] of html.matchAll(/<meta\b[^<>]{1,8192}>/gi)) {
    const attrs = Object.create(null)
    for (const match of tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4]
    }
    const key = (attrs.property || attrs.name || '').toLowerCase()
    if (!attrs.content || !/^(?:og:|twitter:|description$)/.test(key)) continue
    const values = fields.get(key) || []
    if (values.length < 5) values.push(plain(attrs.content, 4096))
    fields.set(key, values)
  }
  const values = (...keys) => keys.flatMap(key => fields.get(key) || []).filter(Boolean)
  const urls = (...keys) => values(...keys).flatMap(src => {
    try { return [webUrl(src, url).href] } catch { return [] }
  })
  const card = basic(url)
  const heading = /<title\b[^>]{0,256}>([^<]{1,1024})<\/title>/i.exec(html)?.[1]
  card.title = (values('og:title', 'twitter:title')[0] || plain(heading) || card.title).slice(0, 180)
  card.description = values('og:description', 'twitter:description', 'description')[0]?.slice(0, 300)
  card.site = provider(url) || values('og:site_name')[0]?.slice(0, 80) || url.hostname
  const pictures = urls('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src')
  const thumb = pictures[0]
  if (provider(url)) {
    const gif = pictures.find(pic => /\.gif$/i.test(new URL(pic).pathname))
    const video = urls('og:video:secure_url', 'og:video', 'og:video:url', 'twitter:player:stream')
      .find(src => /\.(?:mp4|webm)$/i.test(new URL(src).pathname))
    if (gif) return { ...card, kind: 'image', media: gif, loop: true }
    if (video) return { ...card, kind: 'video', media: video, thumbnail: thumb, loop: true }
    if (thumb) return { ...card, kind: 'image', media: thumb, loop: true }
  }
  return { ...card, thumbnail: thumb }
}

function sendMedia(req, res, { data, type }) {
  const size = data.length
  res.set({
    'Content-Type': type, 'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin'
  })
  const range = req.headers.range
  if (!range) return res.send(data)
  // Serve a single inclusive range from the bounded local copy. The caller's
  // Range header is never passed to the external server.
  const parts = /^bytes=(\d*)-(\d*)$/.exec(range)
  const start = parts?.[1] ? Number(parts[1]) : Math.max(0, size - Number(parts?.[2]))
  const end = parts?.[1] && parts[2] ? Math.min(size - 1, Number(parts[2])) : size - 1
  if (!Number.isSafeInteger(start) || start > end || start >= size) {
    return res.set('Content-Range', 'bytes */' + size).status(416).end()
  }
  return res.status(206).set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
    .send(data.subarray(start, end + 1))
}

export function registerEmbeds(app, auth, network = { resolve: addresses, get }) {
  const cache = new Map()
  const pending = new Map()
  const tickets = new Map()
  const limits = new Map()
  let inflight = 0
  let cached = 0

  function forget(key) {
    cached -= cache.get(key)?.data?.length || 0
    cache.delete(key)
  }

  async function load(key) {
    const existing = cache.get(key)
    if (existing?.until > Date.now()) return existing
    if (pending.has(key)) return pending.get(key)
    if (pending.size >= 14) throw new Error('Server busy')

    async function consume(url, response) {
      const mime = (response.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
      const html = ['text/html', 'application/xhtml+xml'].includes(mime)
      if (!html && !/^(?:image\/|video\/|audio\/|application\/octet-stream$)/.test(mime)) throw new Rejected()
      if (!html && Number(response.headers['content-length']) > maxMedia) throw new Rejected()
      const chunks = []
      let bytes = 0
      try {
        for await (const chunk of response) {
          if (!html && bytes + chunk.length > maxMedia) throw new Rejected()
          const part = html ? chunk.subarray(0, maxHtml - bytes) : chunk
          if (inflight + part.length > budget) throw new Error('Server busy')
          inflight += part.length
          bytes += part.length
          chunks.push(part)
          if (html && (bytes >= maxHtml || /<\/head>/i.test(part.toString('latin1')))) break
        }
        const data = Buffer.concat(chunks, bytes)
        if (html) return { card: metadata(data.toString('utf8'), url) }
        const type = mediaType(data)
        const kind = type.split('/')[0]
        return { type, data, card: {
          kind, url: url.href, site: provider(url) || url.hostname,
          media: key, loop: type === 'image/gif' || (kind === 'video' && !!provider(url))
        } }
      } finally {
        inflight -= bytes
      }
    }

    const task = fetchPublic(key, network, consume).then(result => {
      forget(key)
      cached += result.data?.length || 0
      while (cached > budget || cache.size >= 512) forget(cache.keys().next().value)
      cache.set(key, { ...result, until: Date.now() + 10 * minute })
      return result
    }).finally(() => pending.delete(key))
    pending.set(key, task)
    return task
  }

  function ticket(sessionId, url, kind) {
    const key = randomBytes(24).toString('base64url')
    if (tickets.size >= 4096) tickets.delete(tickets.keys().next().value)
    tickets.set(key, { sessionId, url, kind, until: Date.now() + 60 * minute })
    return '/api/embed/media/' + key
  }

  function route(handler) {
    return async (req, res) => {
      res.set('Cache-Control', 'private, no-store')
      if (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) {
        return res.sendStatus(403)
      }
      const session = auth.session(req)
      if (!session) return res.sendStatus(401)
      const now = Date.now()
      let usage = limits.get(session.userId)
      if (!usage || usage.until <= now) {
        for (const [id, value] of limits) if (value.until <= now) limits.delete(id)
        if (limits.size >= 4096) return res.sendStatus(429)
        usage = { count: 0, until: now + minute }
        limits.set(session.userId, usage)
      }
      if (++usage.count > 180) return res.sendStatus(429)
      try {
        await handler(req, res, session)
      } catch (error) {
        if (!res.headersSent) res.status(error instanceof Rejected ? 400 : 502)
          .json({ error: 'Preview unavailable.' })
      }
    }
  }

  app.get('/api/embed', route(async (req, res, session) => {
    const url = webUrl(req.query.url)
    if (url.hostname === req.hostname) throw new Rejected()
    let result
    try {
      result = await load(url.href)
    } catch (error) {
      if (error instanceof Rejected) throw error
      // Providers may restrict automated previews. Keep the original website
      // clickable without forwarding an error document to the client.
      return res.json(basic(url))
    }
    if (auth.session(req)?.id !== session.id) return res.sendStatus(401)
    const card = { ...result.card, url: url.href }
    if (card.media) card.media = ticket(session.id, card.media, card.kind)
    if (card.thumbnail) card.thumbnail = ticket(session.id, card.thumbnail, 'image')
    res.json(card)
  }))

  app.get('/api/embed/media/:key', route(async (req, res, session) => {
    const item = tickets.get(req.params.key)
    if (!item || item.sessionId !== session.id || item.until <= Date.now()) return res.sendStatus(404)
    const media = await load(item.url)
    if (!media.data || media.card.kind !== item.kind) return res.sendStatus(404)
    if (auth.session(req)?.id !== session.id) return res.sendStatus(401)
    sendMedia(req, res, media)
  }))
}

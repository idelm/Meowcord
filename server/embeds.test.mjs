import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { Readable } from 'node:stream'
import express from 'express'
import { registerEmbeds } from './embeds.mjs'

const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
const mp4 = Buffer.from('\x00\x00\x00\x18ftypmp42video', 'latin1')
const audio = Buffer.from('ID3\x03\x00\x00recording')
const content = (type, body, headers = {}) => ({
  statusCode: 200, headers: { 'content-type': type, ...headers }, body: Buffer.from(body)
})
const redirect = location => ({ statusCode: 302, headers: { location } })

// Every outside request here uses a fake DNS resolver and a fake HTTPS
// transport. No tests need the internet or contact the example providers.
async function start(t, handle, addresses = () => ['93.184.216.34']) {
  const app = express()
  const calls = []
  const network = {
    async resolve(host) { return addresses(host) },
    get(options, onResponse) {
      calls.push(options)
      const result = handle(options)
      const response = Readable.from(result.body ? [result.body] : [])
      response.statusCode = result.statusCode
      response.headers = result.headers
      queueMicrotask(() => onResponse(response))
      return new EventEmitter()
    }
  }
  registerEmbeds(app, {
    session(req) {
      if (req.headers.cookie) return { id: req.headers.cookie, userId: 'test-user' }
    }
  }, network)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port
  function request(path, cookie = 'first', extra = {}) {
    return fetch(base + path, { headers: { ...(cookie && { Cookie: cookie }), ...extra } })
  }
  function embed(url, ...args) {
    return request('/api/embed?url=' + encodeURIComponent(url), ...args)
  }
  return { calls, request, embed }
}

test('Embeds reject nonpublic endpoints, invalid redirects and mixed DNS answers before connecting', async t => {
  const { calls, embed } = await start(t, () => redirect('https://secret.example.org/internal'),
    host => host === 'redirect.example.org' ? ['93.184.216.34'] : ['93.184.216.34', '169.254.169.254'])
  const blocked = [
    'file:///tmp/a.png', 'http://example.com/image.jpg', 'https://localhost/',
    'https://127.0.0.1/a', 'https://0x7f000001/a', 'https://[::1]/',
    'https://[::ffff:7f00:1]/', 'https://example.com:9090/a', 'https://alice:pass@example.com/',
    'https://some.local/page', 'https://metadata.google.internal/', 'https://mixed.example.org/'
  ]
  for (const url of blocked) assert.equal((await embed(url)).status, 400)
  assert.equal(calls.length, 0)
  assert.equal((await embed('https://redirect.example.org/')).status, 400)
  assert.equal(calls.length, 1)
})

test('Direct GIF and audio/video playback use pinned TLS, a bounded cache and session-specific media URLs', async t => {
  const { embed, calls, request } = await start(t, ({ path }) => {
    if (path === '/sound') return content('audio/mpeg', audio)
    if (path === '/clip') return content('video/mp4', mp4)
    return content('image/gif', gif)
  })
  const link = 'https://media.example.org/cat.gif#private'
  assert.equal((await embed(link, null)).status, 401)
  assert.equal((await embed(link, 'first', { 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  assert.equal(calls.length, 0)
  const item = await (await embed(link)).json()
  assert.equal(item.kind, 'image')
  assert.equal(item.loop, true)
  assert.match(item.media, /^\/api\/embed\/media\/[a-zA-Z0-9_-]+$/)
  assert.equal(JSON.stringify(item).includes('#private'), false)
  assert.equal(calls[0].hostname, '93.184.216.34')
  assert.equal(calls[0].servername, 'media.example.org')
  assert.equal(calls[0].path, '/cat.gif')
  assert.equal(calls[0].headers.Host, 'media.example.org')
  assert.ok(calls[0].rejectUnauthorized)
  assert.ok(!Object.keys(calls[0].headers).some(k => /cookie|origin|referer|authorization/i.test(k)))
  assert.equal((await request(item.media, null)).status, 401)
  assert.equal((await request(item.media, 'second')).status, 404)
  const image = await request(item.media)
  assert.equal(image.headers.get('content-type'), 'image/gif')
  assert.match(image.headers.get('content-security-policy'), /sandbox/)
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), gif)
  assert.equal(calls.length, 1)
  const clip = await (await embed('https://media.example.org/clip')).json()
  assert.equal(clip.kind, 'video')
  const segment = await request(clip.media, 'first', { Range: 'bytes=4-7' })
  assert.equal(segment.status, 206)
  assert.equal(await segment.text(), 'ftyp')
  assert.equal((await request(clip.media, 'first', { Range: 'bytes=999999-' })).status, 416)
  const sound = await (await embed('https://media.example.org/sound')).json()
  assert.equal(sound.kind, 'audio')
  assert.equal((await request(sound.media)).headers.get('content-type'), 'audio/mpeg')
})

test('GIF pages resolve through public Open Graph and Twitter tags alone, with safe blocked-site fallback', async t => {
  const { embed, request } = await start(t, ({ servername, path }) => {
    if (path === '/blocked') return { statusCode: 403, headers: {} }
    if (path === '/cat.gif') return content('image/gif', gif)
    if (path === '/clip.mp4') return content('video/mp4', mp4)
    if (servername === 'klipy.com') return content('text/html',
      '<meta content="LOL &#x1f602;" property="og:title"><meta name="og:video" content="https://static.klipy.com/clip.mp4">')
    return content('text/html',
      '<meta name="twitter:image" content="/cat.jpg"><meta content="/cat.gif" property="og:image">')
  })
  const klipy = await (await embed('https://klipy.com/gifs/lol-6903')).json()
  assert.equal(klipy.kind, 'video')
  assert.equal(klipy.title, 'LOL 😂')
  assert.equal(klipy.site, 'KLIPY')
  assert.equal(klipy.loop, true)
  assert.equal((await request(klipy.media)).headers.get('content-type'), 'video/mp4')
  for (const domain of ['tenor.com', 'giphy.com']) {
    const result = await (await embed('https://' + domain + '/view/cat')).json()
    assert.equal(result.kind, 'image')
    assert.equal((await request(result.media)).headers.get('content-type'), 'image/gif')
  }
  const blocked = await (await embed('https://klipy.com/blocked')).json()
  assert.equal(blocked.kind, 'link')
  assert.equal(blocked.media, undefined)
})

test('Web cards return plain metadata, reject unsupported media and recheck thumbnail DNS', async t => {
  const { embed, calls, request } = await start(t, ({ path }) => {
    if (path === '/script') return content('image/png', '<script>bad</script>')
    if (path === '/huge') return content('image/jpeg', gif, { 'content-length': String(32 * 1024 * 1024) })
    return content('text/html; charset=UTF-8', [
      '<meta property="og:title" content="Cats &amp; Dogs">',
      '<meta name="description" content="Two pals">',
      '<meta property="og:image" content="https://files.example.org/private">',
      '<iframe src="https://evil.example.org/"></iframe>'
    ].join(''))
  }, host => [host === 'files.example.org' ? '10.0.0.1' : '93.184.216.34'])
  const card = await (await embed('https://example.org/home')).json()
  assert.equal(card.kind, 'link')
  assert.equal(card.title, 'Cats & Dogs')
  assert.equal(card.description, 'Two pals')
  assert.equal(JSON.stringify(card).includes('iframe'), false)
  assert.equal((await request(card.thumbnail)).status, 400)
  assert.equal(calls.length, 1)
  assert.equal((await embed('https://example.org/script')).status, 400)
  assert.equal((await embed('https://example.org/huge')).status, 400)
})

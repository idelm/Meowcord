import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { createApp } from './app.mjs'
import { seed } from './seed.mjs'

const desktop = process.env.MEOWCORD_DESKTOP === '1'
const host = desktop ? '127.0.0.1' : process.env.MEOWCORD_HOST || '127.0.0.1'
const publicUrl = desktop ? '' : process.env.MEOWCORD_PUBLIC_URL || ''
if (host !== '127.0.0.1' && !publicUrl) throw Error('Non-loopback binding requires MEOWCORD_PUBLIC_URL behind an HTTPS proxy.')
if ((desktop || publicUrl) && (process.env.MEOWCORD_SETUP_KEY || '').length < 32)
  throw Error('Set a private MEOWCORD_SETUP_KEY of at least 32 random characters on the host.')
const setupKey = process.env.MEOWCORD_SETUP_KEY || randomBytes(32).toString('base64url')
const iceServers = JSON.parse(process.env.MEOWCORD_ICE_SERVERS || '[{"urls":"stun:stun.cloudflare.com:3478"}]')
if (!Array.isArray(iceServers) || !iceServers.every(s => s?.urls && [s.urls].flat().every(u=> typeof u==='string' && /^(?:stun|turn|turns):/.test(u))))
  throw Error('MEOWCORD_ICE_SERVERS must contain an array of valid STUN or TURN settings.')
const dataDir = process.env.MEOWCORD_DATA || fileURLToPath(new URL('../data/', import.meta.url))
const app = createApp({ dataDir, host, seed, setupKey, publicUrl, desktop, iceServers })
export function setPublicUrl(url) {
  if (!desktop) throw Error('Runtime origin changes require desktop mode.')
  app.setPublicUrl(url)
}
try {
  const port = await app.listen(Number(process.env.PORT || '4178'))
  const origin = publicUrl || 'http://' + host + ':' + port
  console.log('Meowcord is running at ' + origin)
  if (!desktop && app.needsSetup && !publicUrl && !process.env.MEOWCORD_SETUP_KEY)
    console.log('Private first-run link (do not share): ' + origin + '/#setup=' + setupKey)
} catch (error) {
  console.error(error.code === 'EADDRINUSE' ? 'That port is already in use. Set PORT to another value.' : error.message)
  await app.close()
  process.exitCode = 1
}

let closing = false
async function stop() {
  if (closing) return
  closing = true
  await app.close()
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)

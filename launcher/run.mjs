// Only the local Windows launcher owns this pipe. Never expose its control
// channel through HTTP, Socket.IO or a file under the static site.
import {createInterface} from 'node:readline'
import {setPublicUrl} from '../server/index.mjs'

if (!process.exitCode) {
  let closing = false
  function stop() {
    if (closing) return
    closing = true
    process.emit('SIGTERM')
    setTimeout(() => process.exit(1), 4500).unref()
  }
  const input = createInterface({input: process.stdin, crlfDelay: Infinity})
  input.on('close', stop)
  process.stdin.on('error', stop)
  input.on('line', line => {
    const command = /^PUBLIC=(https:\/\/[a-z0-9-]{1,63}\.trycloudflare\.com|)$/.exec(line)
    if (!command || process.env.MEOWCORD_DESKTOP !== '1') return
    try {
      setPublicUrl(command[1])
      console.log('MEOWCORD_ORIGIN_SET')
    } catch {
      console.log('MEOWCORD_ORIGIN_REJECTED')
    }
  })
  // Reached only after this exact Node child has bound its own listener.
  console.log('MEOWCORD_READY')
}

// Only the local Windows launcher owns this pipe. Never expose its control
// channel through HTTP, Socket.IO or a file under the static site.
import {createInterface} from 'node:readline'
import {setPublicUrl} from '../server/index.mjs'
import {watchLink} from './link-check.mjs'

if (!process.exitCode) {
  let closing = false
  let stopChecks
  function stop() {
    if (closing) return
    closing = true
    stopChecks?.()
    process.emit('SIGTERM')
    setTimeout(() => process.exit(1), 4500).unref()
  }
  const input = createInterface({input: process.stdin, crlfDelay: Infinity})
  input.on('close', stop)
  process.stdin.on('error', stop)
  input.on('line', line => {
    const command = /^PUBLIC=(https:\/\/[a-z0-9.-]{1,253}|)$/.exec(line)
    if (process.env.MEOWCORD_DESKTOP !== '1') return
    try {
      if (!command) throw Error('Invalid control message')
      const pinned = process.env.MEOWCORD_NAMED_ORIGIN || ''
      if (command[1] && (pinned ? command[1] !== pinned : !/^https:\/\/[a-z0-9-]{1,63}\.trycloudflare\.com$/.test(command[1])))
        throw Error('Unrecognized sharing address')
      setPublicUrl(command[1])
      stopChecks?.()
      stopChecks = undefined
      console.log('MEOWCORD_LINK_CHECKING')
      console.log('MEOWCORD_ORIGIN_SET')
      if (command[1]) stopChecks = watchLink(command[1], result => console.log('MEOWCORD_LINK_' + result))
    } catch {
      console.log('MEOWCORD_ORIGIN_REJECTED')
    }
  })
  // Reached only after this exact Node child has bound its own listener.
  console.log('MEOWCORD_READY')
}

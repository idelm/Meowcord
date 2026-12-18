// A registered tunnel can still time out at the edge. Check the public
// HTTPS path without cookies, invites, account details or local setup keys.
export function watchLink(origin, report, options = {}) {
  const get = options.fetch || fetch
  const schedule = options.schedule || ((cb, ms) => setTimeout(cb, ms).unref())
  const now = options.now || Date.now
  const start = now()
  const controller = new AbortController()
  let verified = false, misses = 0, timer
  const stopped = () => controller.signal.aborted
  async function check() {
    if (stopped()) return
    let ok = false
    try {
      const result = await get(origin + '/api/health?check=' + now(), {
        method: 'GET', cache: 'no-store', credentials: 'omit', redirect: 'error',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8500)])
      })
      const reader = result.body?.getReader()
      if (reader) {
        const chunks = []
        let bytes = 0
        try {
          if (result.ok && result.headers.get('content-type')?.startsWith('application/json')) {
            for (;;) {
              const {done, value} = await reader.read()
              if (done) break
              if ((bytes += value.length) > 4096) throw Error('Oversize response')
              chunks.push(value)
            }
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            ok = body.ok === true && body.app === 'Meowcord' && body.publicUrl === origin
          }
        } finally { await reader.cancel().catch(() => {}) }
      }
    } catch { /* Failed checks are retried without cycling the address. */ }
    if (stopped()) return
    if (ok) {
      verified = true
      misses = 0
      report('OK')
    } else if (++misses >= 2 && (verified || now() - start >= 120000)) {
      report('FAILED')
    }
    timer = schedule(check, ok ? 30000 : 12000)
  }
  // Let new Quick Tunnel hostnames propagate before the first DNS lookup.
  timer = schedule(check, origin.endsWith('.trycloudflare.com') ? 20000 : 3000)
  return () => {
    controller.abort()
    clearTimeout(timer)
  }
}

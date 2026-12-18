import test from 'node:test'
import assert from 'node:assert/strict'
import { watchLink } from '../launcher/link-check.mjs'

const origin = 'https://test-meowcord.trycloudflare.com'
const healthy = { ok: true, app: 'Meowcord', publicUrl: origin }
const success = () => Response.json(healthy)

// Drive each scheduled check explicitly, including slow and out-of-order
// responses. No DNS queries, wall-clock delays or live tunnel are involved.
function fixture(t, address = origin) {
  let time = 0, timer, reply
  const calls = [], reports = [], deadlines = []
  t.mock.method(AbortSignal, 'timeout', ms => {
    const controller = new AbortController()
    deadlines.push({ ms, controller })
    return controller.signal
  })
  const stop = watchLink(address, status => reports.push(status), {
    now: () => time,
    schedule(fn, delay) {
      timer = { fn, delay }
      return timer
    },
    async fetch(url, options) {
      calls.push({ url, options })
      if (reply instanceof Error) throw reply
      return reply
    }
  })
  t.after(stop)
  function tick(ms, response) {
    assert.equal(timer?.delay, ms)
    const { fn } = timer
    timer = undefined
    time += ms
    reply = response
    return fn()
  }
  return { tick, stop, calls, reports, deadlines, get pending() { return !!timer } }
}

test('Public checks validate the active host and use fresh, credential-free requests', async t => {
  const h = fixture(t)
  assert.equal(h.calls.length, 0)
  await h.tick(20000, success())
  assert.deepEqual(h.reports, ['OK'])
  const { url, options } = h.calls[0]
  assert.equal(url, origin + '/api/health?check=20000')
  assert.equal(options.method, 'GET')
  assert.equal(options.credentials, 'omit')
  assert.equal(options.cache, 'no-store')
  assert.equal(options.redirect, 'error')
  assert.equal(options.headers, undefined)
  assert.equal(options.body, undefined)
  assert.equal(h.deadlines[0].ms, 8500)
  await h.tick(30000, success())
  assert.equal(h.calls[1].url, origin + '/api/health?check=50000')
  assert.deepEqual(h.reports, ['OK', 'OK'])
})

test('Initial tunnel registration allows two minutes for DNS and then recovers', async t => {
  const h = fixture(t)
  const failure = new Error('DNS pending')
  await h.tick(20000, failure)
  for (let n = 0; n < 8; ++n) await h.tick(12000, failure)
  assert.deepEqual(h.reports, []) // 116 seconds from registration
  await h.tick(12000, failure)
  assert.deepEqual(h.reports, ['FAILED'])
  await h.tick(12000, success())
  assert.deepEqual(h.reports, ['FAILED', 'OK'])
})

test('A verified address needs consecutive misses, then resumes normal checks on recovery', async t => {
  const h = fixture(t)
  await h.tick(20000, success())
  await h.tick(30000, new Error('temporary outage'))
  assert.deepEqual(h.reports, ['OK'])
  await h.tick(12000, success())
  await h.tick(30000, Response.json(healthy, { status: 503 }))
  assert.deepEqual(h.reports, ['OK', 'OK'])
  await h.tick(12000, Response.json({ ...healthy, publicUrl: 'https://stale.example' }))
  assert.deepEqual(h.reports, ['OK', 'OK', 'FAILED'])
  await h.tick(12000, success())
  await h.tick(30000, new Error('one miss'))
  assert.deepEqual(h.reports, ['OK', 'OK', 'FAILED', 'OK'])
})

test('An unrelated app, malformed body or oversized response never verifies a link', async t => {
  const h = fixture(t)
  await h.tick(20000, Response.json({ ...healthy, app: 'Other' }))
  await h.tick(12000, Response.json({ ...healthy, ok: 'true' }))
  await h.tick(12000, new Response(JSON.stringify(healthy), { headers: { 'Content-Type': 'text/html' } }))
  await h.tick(12000, new Response('{', { headers: { 'Content-Type': 'application/json' } }))
  await h.tick(12000, Response.json({ ...healthy, padding: 'x'.repeat(4096) }))
  assert.deepEqual(h.reports, [])
})

test('A timed-out request aborts only that probe and schedules a retry', async t => {
  const h = fixture(t)
  await h.tick(20000, success())
  const deferred = Promise.withResolvers()
  const checking = h.tick(30000, deferred.promise)
  const signal = h.calls[1].options.signal
  signal.addEventListener('abort', () => deferred.reject(signal.reason), { once: true })
  h.deadlines[1].controller.abort(new DOMException('Deadline', 'TimeoutError'))
  assert.equal(signal.aborted, true)
  await checking
  assert.deepEqual(h.reports, ['OK'])
  await h.tick(12000, success())
  assert.equal(h.calls[2].options.signal.aborted, false)
  assert.deepEqual(h.reports, ['OK', 'OK'])
})

test('Stopping cancels the next check even if its callback was already queued', async t => {
  const h = fixture(t, 'https://chat.example')
  h.stop()
  await h.tick(3000, success())
  assert.equal(h.calls.length, 0)
  assert.equal(h.pending, false)
  assert.deepEqual(h.reports, [])
})

test('A stale response after cancellation cannot overwrite the new host status or restart checks', async t => {
  const h = fixture(t)
  const deferred = Promise.withResolvers()
  const checking = h.tick(20000, deferred.promise)
  const signal = h.calls[0].options.signal
  assert.equal(signal.aborted, false)
  h.stop()
  assert.equal(signal.aborted, true)
  deferred.resolve(success())
  await checking
  assert.equal(h.pending, false)
  assert.deepEqual(h.reports, [])
})

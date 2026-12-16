// Exercise the real paired-profile API on a disposable loopback instance.
// The fixture uses no household data, production listener, camera or screen.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
const sample = readFileSync(
  new URL('./fixtures/board.json', import.meta.url),
  'utf8',
).trim()
const server = spawn(process.execPath, ['server.mjs'], {
  cwd: new URL('../', import.meta.url),
  env: { PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const network = new AbortController()
try {
  const origin = String((await once(server.stdout, 'data'))[0]).trim()
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  async function post(token, path, data, expect = 200) {
    const res = await fetch(origin + '/' + path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      signal: network.signal,
      body: JSON.stringify(data),
    })
    assert.equal(res.status, expect, path)
    if (expect === 200 && ['stream', 'view'].includes(path)) return res
    return res.json()
  }
  async function pair(id) {
    const { code } = await post('', 'code', { id })
    const { token } = await post('', 'pair', { code })
    const res = await post(token, 'stream', {})
    const events = []
    const listener = createInterface({ input: Readable.fromWeb(res.body) })
    listener.on('line', (line) => events.push(JSON.parse(line)))
    listener.on('error', (error) => {
      if (!network.signal.aborted) throw error
    })
    return {
      post: (...args) => post(token, ...args),
      act: (data, status) => post(token, 'action', data, status),
      events,
      async next(kind) {
        for (let i = 0; i < 300; i++) {
          const n = events.findIndex((e) => e.kind === kind)
          if (n >= 0) return events.splice(n, 1)[0].value
          await delay(10)
        }
        throw Error('Missing ' + kind)
      },
    }
  }
  const [owner, viewer, other] = await Promise.all([1, 0, 2].map(pair))
  await owner.act({ type: 'viewInvite', peer: 0, game: 'window' })
  const offer = await viewer.next('view')
  const { id } = offer
  assert.equal(offer.owner, 1)
  assert.equal(offer.viewer, 0)
  await viewer.post('view', { id }, 409)
  await other.act({ type: 'viewAccept', id }, 409)
  await owner.post('frame', { id, frame: sample }, 409)
  await viewer.act({ type: 'viewAccept', id })
  await other.post('view', { id }, 409)
  await owner.post('view', { id }, 409)
  const response = await viewer.post('view', { id })
  assert.equal((await owner.next('viewReady')).id, id)
  for (const device of [other, viewer])
    await device.post('frame', { id, frame: sample }, 409)
  await owner.post('frame', { id, frame: sample })
  await post('', 'revoke', { id: 1 })
  assert.deepEqual((await response.text()).trim().split('\n'), [
    sample,
    '{"type":"stream_stop"}',
  ])
  await owner.post('frame', { id, frame: sample }, 401)
  await viewer.post('view', { id }, 409)
  assert(!other.events.some((e) => e.kind.startsWith('view')))
  assert(!JSON.stringify(other.events).includes(id))
  console.log(
    'Live API on isolated loopback passed pairing, consent, exclusive publishing, viewing and revoke.',
  )
} finally {
  network.abort()
  server.kill()
}

// Standalone loopback fixture. It never opens the live service or a desktop.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { createGameViews } from './gateway.mjs'

const engines = await import(process.env.PLAYWRIGHT_PATH || 'playwright')
const files = new Map([
  ['/', ['text/html', '<!doctype html><canvas width="2" height="2"></canvas>']],
])
for (const path of [
  'view.mjs',
  'watch.mjs',
  'wire.mjs',
  'pkg/side_by_side_view.js',
  'pkg/side_by_side_view_bg.wasm',
]) {
  files.set('/' + path, [
    path.endsWith('wasm') ? 'application/wasm' : 'text/javascript',
    readFileSync(new URL(path, import.meta.url)),
  ])
}
const sample = readFileSync(new URL('./fixtures/board.json', import.meta.url))
const peers = [0, 1, 2].map((id) => ({
  id,
  res: { events: [] },
  expires: Date.now() + 60000,
  token: randomUUID(),
}))
const [owner, viewer, other] = peers
let active, cut
const views = createGameViews({
  lookup: (id) => peers[id],
  emit: (res, kind, msg) => res.events.push(msg),
  openSource: async function* ({ signal }) {
    active = signal
    yield sample.subarray(0, 100)
    yield Buffer.concat([sample.subarray(100), Buffer.from('\n')])
    if (cut) {
      await cut.promise
      yield sample.subarray(0, 200)
      return
    }
    if (!signal.aborted) await once(signal, 'abort')
  },
})
const server = createServer((req, res) => {
  const file = files.get(req.url)
  if (req.method === 'GET' && file)
    return res.writeHead(200, { 'Content-Type': file[0] }).end(file[1])
  if (req.method === 'POST' && req.url === '/view') {
    const device = peers.find(
      (d) => 'Bearer ' + d.token === req.headers.authorization,
    )
    if (!device) return res.writeHead(401).end()
    if (!views.subscribe(device, req.headers['x-view-id'], res))
      res.writeHead(409).end()
    return
  }
  res.writeHead(404).end()
}).listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  for (const engine of ['chromium', 'webkit']) {
    const browser = await engines[engine].launch()
    try {
      const page = await browser.newPage()
      page.setDefaultTimeout(6000)
      const base = 'http://127.0.0.1:' + server.address().port
      await page.goto(base)
      for (const end of [
        'cancel',
        'disconnect',
        'cancel viewer',
        'partial EOF',
      ]) {
        cut = end === 'partial EOF' ? Promise.withResolvers() : null
        assert(
          views.act(owner, {
            type: 'viewInvite',
            peer: viewer.id,
            game: 'window',
          }),
        )
        const { id } = viewer.res.events.at(-1)
        assert(views.act(viewer, { type: 'viewAccept', id }))
        assert.equal(
          (
            await fetch(base + '/view', {
              method: 'POST',
              headers: {
                Authorization: 'Bearer ' + other.token,
                'x-view-id': id,
              },
            })
          ).status,
          409,
        )
        await page.evaluate(
          async ({ id, token }) => {
            const { watchGame } = await import('/watch.mjs')
            const canvas = document.querySelector('canvas')
            window.closedReason = null
            window.grant = new AbortController()
            window.view = await watchGame(canvas, {
              signal: grant.signal,
              onClose: (reason) => (window.closedReason = reason),
              open: (signal) =>
                fetch('/view', {
                  method: 'POST',
                  headers: {
                    Authorization: 'Bearer ' + token,
                    'x-view-id': id,
                  },
                  signal,
                }),
            })
            window.pixel = () =>
              canvas.getContext('2d').getImageData(39, 87, 1, 1).data
          },
          { id, token: viewer.token },
        )
        await page.waitForFunction(() => pixel()[1] > 180 && pixel()[3] === 255)
        assert(views.canPublish(owner, id))
        if (end === 'cancel') assert(views.act(owner, { type: 'viewStop', id }))
        if (end === 'disconnect') views.disconnect(owner)
        if (end === 'cancel viewer') await page.evaluate(() => grant.abort())
        if (end === 'partial EOF') cut.resolve()
        await page.waitForFunction(
          () => view.closed && closedReason && pixel()[3] === 0,
        )
        await page.evaluate(() => view.done)
        for (let i = 0; i < 120 && !active.aborted; i++) await delay(20)
        assert(active.aborted, end + ' should revoke source')
        assert(!views.canPublish(owner, id))
        assert.equal(other.res.events.length, 0)
      }
      console.log(
        engine,
        browser.version(),
        'window gateway → HTTP → Wasm paint, stop, loss, viewer abort and truncated stream passed',
      )
    } finally {
      await browser.close()
    }
  }
} finally {
  views.disconnect(owner)
  server.closeAllConnections()
  server.close()
}

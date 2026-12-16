import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const { chromium, webkit } = await import(
  process.env.PLAYWRIGHT_PATH || 'playwright'
)
const files = new Map([
  [
    '/',
    ['text/html', '<!doctype html><canvas width="112" height="96"></canvas>'],
  ],
])
for (const path of [
  'view.mjs',
  'fixtures/unavailable.json',
  'pkg/side_by_side_view.js',
  'pkg/side_by_side_view_bg.wasm',
  'fixtures/board.json',
  'fixtures/stop.json',
]) {
  files.set('/' + path, [
    path.endsWith('wasm')
      ? 'application/wasm'
      : path.endsWith('js')
        ? 'text/javascript'
        : 'application/json',
    readFileSync(new URL(path, import.meta.url)),
  ])
}
const server = createServer((req, res) => {
  const file = files.get(req.url)
  if (!file) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': file[0] }).end(file[1])
}).listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage()
      await page.goto('http://127.0.0.1:' + server.address().port)
      const result = await page.evaluate(async () => {
        const { prepareGameView, attachGameView } = await import('/view.mjs')
        await Promise.all([prepareGameView(), prepareGameView()])
        const sample = async (name) =>
          new Uint8Array(
            await (await fetch('/fixtures/' + name + '.json')).arrayBuffer(),
          )
        const [board, stop, unavailable] = await Promise.all(
          ['board', 'stop', 'unavailable'].map(sample),
        )
        const canvas = document.querySelector('canvas'),
          ctx = canvas.getContext('2d')
        const pixel = () => ctx.getImageData(39, 87, 1, 1).data
        const blank = () => pixel()[3] === 0
        const wait = async (fn) => {
          for (let i = 0; i < 100; i++) {
            if (fn()) return
            await new Promise((resolve) => setTimeout(resolve, 15))
          }
          throw Error('Timed out waiting for frame')
        }
        const check = (ok, msg) => {
          if (!ok) throw Error(msg)
        }
        const closures = []
        const open = (controller = new AbortController(), timeoutMs = 5000) =>
          attachGameView(canvas, {
            signal: controller.signal,
            timeoutMs,
            onClose: (reason) => closures.push(reason),
          })
        const view = open()
        check(view.receive(board), 'fixture rejected')
        await wait(() => !blank())
        check(
          canvas.width === 112 &&
            canvas.height === 96 &&
            pixel()[1] > 180 &&
            pixel()[1] > pixel()[0],
          'wrong pixels',
        )
        check(!view.receive(board) && !view.closed, 'stale frame')
        view.receive(stop)
        check(view.closed && blank() && !view.receive(board), 'stop failed')
        const original = createImageBitmap
        let unblock,
          finished = 0
        window.createImageBitmap = async (blob) => {
          await new Promise((resolve) => {
            unblock = resolve
          })
          const frame = await original(blob)
          const close = frame.close.bind(frame)
          frame.close = () => {
            finished++
            close()
          }
          return frame
        }
        const controller = new AbortController()
        const first = open(controller)
        first.receive(board)
        controller.abort()
        const next = open()
        unblock()
        await wait(() => finished === 1)
        check(!next.closed && blank(), 'revoked decode affected next view')
        window.createImageBitmap = original
        next.receive(unavailable)
        check(next.closed && blank(), 'unavailable failed')
        const huge = open()
        check(
          !huge.receive(new Uint8Array(5 * 1024 * 1024 + 1)) && huge.closed,
          'message bound failed',
        )
        const malformed = open()
        check(
          !malformed.receive(new Uint8Array([123])) && malformed.closed,
          'invalid message',
        )
        const timed = open(undefined, 150)
        await wait(() => timed.closed)
        const pending = open()
        const observed = []
        let release
        const block = new Promise((resolve) => {
          release = resolve
        })
        window.createImageBitmap = async (blob) => {
          observed.push(blob.size)
          await block
          return original(blob)
        }
        for (let seq = 42; seq < 142; seq++) {
          const wire = new TextEncoder().encode(
            new TextDecoder().decode(board).replace('"seq":42', '"seq":' + seq),
          )
          check(pending.receive(wire), 'new frame rejected')
        }
        check(observed.length === 1, 'more than one active decode')
        release()
        await wait(() => observed.length === 2 && !blank())
        await new Promise((resolve) => setTimeout(resolve, 75))
        check(observed.length === 2, 'stale queue')
        window.dispatchEvent(new Event('pagehide'))
        check(pending.closed && blank(), 'pagehide failed')
        return closures
      })
      assert.deepEqual(result, [
        'ended',
        'revoked',
        'ended',
        'invalid',
        'invalid',
        'timeout',
        'hidden',
      ])
      console.log(
        engine.name(),
        browser.version(),
        'render, stale, stop, revoke during decode, remount, limits, timeout, burst and pagehide passed',
      )
    } finally {
      await browser.close()
    }
  }
} finally {
  server.close()
}

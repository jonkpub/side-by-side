// Feeds synthetic GStreamer frames from Linux to isolated browser routes.
// No local HTTP listener and no access to a desktop, camera or microphone.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
const engines = await import(process.env.PLAYWRIGHT_PATH || 'playwright')
const files = new Map([
  ['/', ['text/html', '<!DOCTYPE html><canvas></canvas>']],
])
for (const [path, mime] of [
  ['view.mjs', 'text/javascript'],
  ['pkg/side_by_side_view.js', 'text/javascript'],
  ['pkg/side_by_side_view_bg.wasm', 'application/wasm'],
]) {
  files.set('/' + path, [mime, readFileSync(new URL(path, import.meta.url))])
}
const host = process.env.LINUX_SSH
if (host) assert(/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/.test(host))
const source = readFileSync(new URL('linux_source.py', import.meta.url))
const count = 8
for (const name of ['chromium', 'webkit']) {
  const browser = await engines[name].launch()
  let child
  try {
    const page = await browser.newPage()
    await page.route('**/*', (route) => {
      const file = files.get(new URL(route.request().url()).pathname)
      return file
        ? route.fulfill({ contentType: file[0], body: file[1] })
        : route.abort()
    })
    await page.goto('https://game-view.invalid/')
    await page.evaluate(async () => {
      const { prepareGameView, attachGameView } = await import('/view.mjs')
      await prepareGameView()
      const canvas = document.querySelector('canvas')
      const view = attachGameView(canvas, {
        signal: new AbortController().signal,
      })
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      let draws = 0
      const draw = ctx.drawImage.bind(ctx)
      ctx.drawImage = (...args) => {
        draw(...args)
        draws++
      }
      window.testLine = async (line) => {
        const before = draws
        view.receive(new TextEncoder().encode(line))
        const deadline = performance.now() + 2500
        while (!view.closed && draws === before) {
          if (performance.now() > deadline) throw Error('No paint')
          await new Promise((r) => setTimeout(r, 8))
        }
        const { width, height } = canvas
        const px = ctx.getImageData(0, 0, width, height).data
        let lit = 0,
          sum = 0
        for (let i = 0; i < px.length; i += 4)
          if (px[i] > 180) {
            sum += (i / 4) % width
            lit++
          }
        return {
          width,
          height,
          closed: view.closed,
          draws,
          lit,
          x: lit ? sum / lit : 0,
          alpha: px[3],
        }
      }
    })
    const args = [
      'python3',
      '-BI',
      '-',
      '--synthetic',
      '--frames',
      String(count),
    ]
    child = host
      ? spawn(
          'ssh',
          ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', host, ...args],
          { stdio: ['pipe', 'pipe', 'inherit'], timeout: 20000 },
        )
      : spawn(args[0], args.slice(1), {
          stdio: ['pipe', 'pipe', 'inherit'],
          timeout: 20000,
        })
    const exited = once(child, 'close')
    child.stdin.end(source)
    const centers = []
    let ended = false
    for await (const line of createInterface({ input: child.stdout })) {
      assert(!ended && line.length < 5 * 1024 * 1024)
      const state = await page.evaluate((raw) => window.testLine(raw), line)
      if (state.closed) {
        assert.equal(JSON.parse(line).type, 'stream_stop')
        assert.equal(state.alpha, 0)
        assert.equal(state.lit, 0)
        ended = true
      } else {
        assert.equal(state.width, 480)
        assert.equal(state.height, 270)
        assert.equal(state.draws, centers.length + 1)
        assert(state.lit > 10 && state.alpha === 255)
        centers.push(state.x)
      }
    }
    assert.equal((await exited)[0], 0)
    assert(ended && centers.length === count)
    assert(
      Math.max(...centers) - Math.min(...centers) > 1,
      'Motion not visible',
    )
    console.log(
      name,
      browser.version(),
      centers.length,
      '480×270 moving frames and clear on stop passed',
      host ? 'over SSH' : 'on Linux',
    )
  } finally {
    if (child && child.exitCode === null) child.kill()
    await browser.close()
  }
}

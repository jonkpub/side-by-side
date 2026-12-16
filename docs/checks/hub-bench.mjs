// Synthetic loopback, one fresh profile per engine. Does not connect to any household devices.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'

const engines = await import(process.env.PLAYWRIGHT_PATH || 'playwright')
const server = spawn(process.execPath, ['server.mjs'], {
  cwd: new URL('../../', import.meta.url),
  env: { PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  const origin = String((await once(server.stdout, 'data'))[0]).trim()
  for (const engine of (process.env.ENGINES || 'chromium,webkit').split(',')) {
    const browser = await engines[engine].launch()
    try {
      const page = await browser.newPage({
        viewport: { width: 1024, height: 768 },
        hasTouch: true,
        reducedMotion: 'reduce',
        deviceScaleFactor: 1,
      })
      page.setDefaultTimeout(10000)
      const errors = [],
        responses = [],
        httpErrors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('response', (r) => {
        if (r.status() >= 400)
          httpErrors.push([r.status(), new URL(r.url()).pathname])
        if (new URL(r.url()).pathname.endsWith('.wasm'))
          responses.push([
            r.status(),
            r.headers()['content-type'],
            r.headers()['content-encoding'],
          ])
      })
      await page.addInitScript(() => {
        const sample = (window.bench = {
          ticks: 0,
          contexts: [],
          fallback: 0,
          panic: false,
        })
        const get = HTMLCanvasElement.prototype.getContext
        HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
          const ctx = get.call(this, kind, ...args)
          if (ctx && !sample.contexts.includes(kind)) sample.contexts.push(kind)
          return ctx
        }
        const request = window.requestAnimationFrame
        window.requestAnimationFrame = (callback) =>
          request.call(window, (t) => {
            sample.ticks++
            callback(t)
          })
        window.addEventListener(
          'runegpufallback',
          () => sample.fallback++,
          true,
        )
        window.addEventListener('runepanic', () => (sample.panic = true), true)
      })
      await page.goto(origin)
      const seat = page.locator('#seats button').first()
      await seat.waitFor({ state: 'visible' })
      const started = performance.now()
      await seat.tap()
      await page.locator('#hub').waitFor({ state: 'visible' })
      const hubMs = Math.round(performance.now() - started)
      await page
        .locator('canvas[data-rune-canvas]')
        .first()
        .waitFor({ state: 'attached' })
      await page.locator('#choices.live #picker').waitFor({ state: 'visible' })
      const mountedMs = Math.round(performance.now() - started)
      if (process.env.PREVIEW_DIR) {
        await mkdir(process.env.PREVIEW_DIR, { recursive: true })
        await page.screenshot({
          path: join(process.env.PREVIEW_DIR, engine + '-shelf.png'),
        })
      }
      await page.waitForTimeout(1000)
      const before = await page.evaluate(() => window.bench.ticks)
      await page.waitForTimeout(2000)
      const data = await page.evaluate(() => ({
        ...window.bench,
        cpu: !!document.querySelector('canvas[data-rune-cpu]'),
        error: !!document.querySelector('[data-rune-error]'),
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        wasm: performance
          .getEntriesByType('resource')
          .filter((e) => new URL(e.name).pathname.endsWith('.wasm'))
          .map((e) => ({
            encoded: e.encodedBodySize,
            decoded: e.decodedBodySize,
            ms: Math.round(e.duration),
          })),
      }))
      console.log(
        JSON.stringify({
          engine,
          version: browser.version(),
          hubMs,
          mountedMs,
          requestAnimationCallbacksIn2s: data.ticks - before,
          cpu: data.cpu,
          contexts: data.contexts,
          gpuFallbackEvents: data.fallback,
          wasm: data.wasm,
          responses,
          httpErrors,
          errors,
        }),
      )
      assert(
        responses.some(
          ([status, mime]) => status === 200 && mime === 'application/wasm',
        ),
      )
      assert(!data.error && !data.panic && !data.overflow)
      const picker = page.locator('#choices.live #picker')
      const bounds = await picker.boundingBox()
      const expected = [
        'Four in a row',
        'Chess',
        'Dots',
        'Reversi',
        'Animal pairs',
      ]
      for (const [index, name] of expected.entries()) {
        await page.touchscreen.tap(
          bounds.x + (bounds.width * (index + 0.5)) / 5,
          bounds.y + bounds.height * 0.5,
        )
        await page.locator('#confirm[open]').waitFor()
        const title = await page.locator('#question').textContent()
        assert(
          title.toLowerCase().includes(name.toLowerCase()),
          'unexpected invite ' + title,
        )
        await page.locator('#confirm .close').tap()
      }
      console.log('Direct game shelf taps opened all five invitations.')
      assert.deepEqual(httpErrors, [])
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  }
} finally {
  server.kill()
}

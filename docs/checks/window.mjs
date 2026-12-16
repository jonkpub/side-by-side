import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const pw = await import(process.env.PLAYWRIGHT_PATH || 'playwright')
const server = spawn(process.execPath, ['server.mjs'], {
  cwd: new URL('../../', import.meta.url),
  env: { PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  const url = String((await once(server.stdout, 'data'))[0]).trim()
  for (const name of (process.env.ENGINES || 'chromium,webkit').split(',')) {
    const browser = await pw[name].launch()
    try {
      const errors = []
      async function seat(id) {
        const page = await browser.newPage({
          viewport: { width: 540, height: 760 },
        })
        if (process.env.DEBUG_VIEW) {
          page.on('pageerror', (e) => console.log(e.message))
          page.on('console', (m) => console.log(m.text().slice(0, 110)))
          page.on('response', (r) => {
            if (r.status() >= 400) console.log(r.url(), r.status())
          })
        }
        page.setDefaultTimeout(15000)
        page.on('pageerror', (e) => errors.push(e.message))
        if (process.env.DEBUG_VIEW) {
          page.on('request', (r) => {
            if (r.url().endsWith('/action'))
              console.log(id, r.postData()?.slice(0, 34))
          })
        }
        await page.addInitScript(() => {
          const media = {}
          Object.defineProperty(navigator, 'mediaDevices', { value: media })
          window.surface = 'window'
          Object.defineProperty(media, 'getDisplayMedia', {
            value: async () => {
              const c = document.createElement('canvas')
              c.width = 380
              c.height = 224
              const ctx = c.getContext('2d')
              let tick = 0
              const timer = setInterval(() => {
                ctx.fillStyle = '#f01535'
                ctx.fillRect(0, 0, 380, 224)
                ctx.fillStyle = '#fff'
                ctx.fillRect(10 + (++tick % 80), 10, 10, 10)
              }, 75)
              const stream = c.captureStream(10)
              const [t] = stream.getVideoTracks()
              Object.defineProperty(t, 'getSettings', {
                value: () => ({ displaySurface: window.surface }),
              })
              window.checkTrack = t
              const stop = t.stop.bind(t)
              t.stop = () => {
                clearInterval(timer)
                stop()
              }
              return stream
            },
          })
        })
        await page.goto(url)
        await page.locator('#seats button').nth(id).click()
        await page.locator('#hub').waitFor()
        return page
      }
      const [a, b, c] = await Promise.all([seat(0), seat(1), seat(2)])
      let frames = 0
      a.on('request', (r) => {
        if (r.url().endsWith('/frame')) frames++
      })
      assert(
        await a.evaluate(
          () =>
            !String(navigator.mediaDevices.getDisplayMedia).includes(
              '[native code]',
            ),
        ),
      )
      await a.evaluate(() => {
        window.surface = 'monitor'
      })
      await a.locator('#showWindow').click()
      if (process.env.DEBUG_VIEW)
        console.log(
          await a.evaluate(() => [
            window.checkTrack?.readyState,
            document.querySelector('#toast').textContent,
            window.surface,
            String(navigator.mediaDevices.getDisplayMedia).slice(0, 55),
          ]),
        )
      await a.waitForFunction(
        () => window.checkTrack?.readyState === 'ended',
        null,
        { polling: 100 },
      )
      await a.evaluate(() => {
        window.surface = 'window'
      })
      await a.locator('#showWindow').click()
      await a.locator('#inviteView').click()
      if (process.env.DEBUG_VIEW) {
        await b.waitForTimeout(600)
        for (const p of [a, b])
          console.log(
            await p.evaluate(() => [
              document.hidden,
              document.querySelector('#watchTitle').innerText,
              document.querySelector('#notices').innerText,
              document.querySelector('#toast').innerText,
              window.checkTrack?.readyState,
            ]),
          )
      }
      await b.getByRole('button', { name: 'Watch', exact: true }).waitFor()
      assert.equal(frames, 0)
      assert.equal(await c.locator('#notices').innerText(), '')
      await b.getByRole('button', { name: 'Watch', exact: true }).click()
      if (process.env.DEBUG_VIEW) {
        await b.waitForTimeout(2100)
        console.log(
          frames,
          await a.locator('#toast').textContent(),
          await b.locator('#toast').textContent(),
        )
      }
      await b.waitForFunction(
        () => {
          const c = document.querySelector('#viewCanvas')
          return (
            c.width === 380 &&
            c.getContext('2d').getImageData(100, 100, 1, 1).data[0] > 180
          )
        },
        null,
        { polling: 100 },
      )
      await b.waitForTimeout(550)
      assert(frames >= 2)
      await b.locator('#closeView').click()
      await a.waitForFunction(
        () => window.checkTrack.readyState === 'ended',
        null,
        { polling: 100 },
      )
      assert.equal(
        await b.evaluate(
          () =>
            document
              .querySelector('#viewCanvas')
              .getContext('2d')
              .getImageData(20, 20, 1, 1).data[3],
        ),
        0,
      )
      assert.deepEqual(errors, [])
      console.log(
        name,
        'window only, preview, two-party consent, private Wasm playback, stop and clear passed',
      )
    } finally {
      await browser.close()
    }
  }
} finally {
  server.kill()
}

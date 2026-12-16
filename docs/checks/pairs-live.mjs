import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
const pw = await import(process.env.PLAYWRIGHT_PATH || 'playwright')
for (const engine of ['chromium', 'webkit']) {
  const svr = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('../../', import.meta.url),
    env: { PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const url = String((await once(svr.stdout, 'data'))[0]).trim()
  const b = await pw[engine].launch()
  try {
    const [a, c] = await Promise.all(
      [0, 1].map(async (i) => {
        const p = await b.newPage({
          viewport: i
            ? { width: 390, height: 844 }
            : { width: 1024, height: 768 },
          hasTouch: true,
        })
        p.setDefaultTimeout(12000)
        await p.goto(url)
        await p.locator('#seats button').nth(i).tap()
        await p.locator('#people button').first().waitFor()
        return p
      }),
    )
    await a.locator('#choices.live').waitFor()
    const picker = a.locator('#picker'),
      box = await picker.boundingBox()
    await picker.tap({ position: { x: box.width * 0.9, y: box.height / 2 } })
    assert.match(await a.locator('#question').innerText(), /Animal pairs/)
    await a.locator('#yes').tap()
    await c.locator('#notices .primary').tap()
    const card = (p, i) => p.locator('.sbs-card').nth(i)
    const state = async (p, i) => card(p, i).getAttribute('aria-label')
    for (let i = 0; i < 8; i++) {
      const [p, q] = i % 2 ? [c, a] : [a, c]
      for (const n of [2 * i, 2 * i + 1]) {
        await card(p, n).tap()
        await Promise.all(
          [p, q].map((page) =>
            page.waitForFunction(
              (idx) =>
                !document
                  .querySelectorAll('.sbs-card')
                  [idx]?.classList.contains('sbs-back') &&
                document.querySelectorAll('.sbs-card').length === 16,
              n,
              { polling: 50 },
            ),
          ),
        )
        assert.equal(await state(p, n), await state(q, n))
      }
      if (i === 1 && process.env.PREVIEW_DIR)
        await a.screenshot({
          animations: 'disabled',
          path: process.env.PREVIEW_DIR + '/' + engine + '-pairs.png',
        })
    }
    assert(await a.locator('#arena').isVisible())
    await a.locator('#leave').tap()
    await a.locator('#yes').tap()
    await c.locator('#hub').waitFor()
    console.log(
      engine,
      'Animal Pairs invite, 16 synchronized taps, alternating turns, and exit passed',
    )
  } finally {
    svr.kill()
    await b.close()
  }
}

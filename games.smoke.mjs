// Run with the same Playwright installation as smoke.mjs. Offline board fixture.
// Set PREVIEW_DIR to an existing output directory to save visual evidence.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { newGame, play } from './games.mjs'
const playwright = await import(process.env.PLAYWRIGHT_PATH || 'playwright')
for (const engine of (process.env.ENGINES || 'chromium,webkit').split(',')) {
  const browser = await playwright[engine].launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(4500)
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.route('http://127.0.0.1:4471/**', (route) => {
      const name = new URL(route.request().url()).pathname
      if (name === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: `
        <!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="style.css"><link rel="stylesheet" href="games.css">
        <style>body{background:#dff4f6;margin:0;display:flex;align-items:stretch;flex-direction:column;height:100dvh}
        #play{flex:1;min-height:0;display:flex;margin:40px 8px}</style><div id="play"></div>
        <script type="module">import {renderGame} from './games.js'
          window.draw=([game,seat])=>renderGame(document.getElementById('play'),game,seat,m=>window.action=m)
        </script>`,
        })
      if (!['/games.js', '/games.css', '/style.css'].includes(name))
        return route.abort()
      return route.fulfill({
        path: fileURLToPath(new URL('./public' + name, import.meta.url)),
      })
    })
    await page.goto('http://127.0.0.1:4471/')
    const draw = async (g, seat = g.turn) => {
      await page.evaluate(
        (arg) => {
          window.action = null
          window.draw(arg)
        },
        [g, seat],
      )
      const rect = await page.locator('.sbs-field>div').first().boundingBox()
      const size = page.viewportSize()
      assert(
        rect.width > 0 &&
          rect.height > 0 &&
          rect.x >= 0 &&
          rect.y >= 40 &&
          rect.x + rect.width <= size.width &&
          rect.y + rect.height <= size.height - 40,
        JSON.stringify({ size, rect }),
      )
      if (g.id === 'four') {
        const discs = page.locator('.sbs-disc')
        assert.equal(await discs.count(), 42)
        assert(
          (await discs.first().boundingBox())?.width > rect.width * 0.1,
          'missing discs',
        )
      }
      if (g.id === 'pairs') {
        assert.equal(await page.locator('.sbs-card').count(), 16)
        assert.equal(
          await page.locator('.sbs-back').count(),
          g.board.filter((v) => v === null).length,
        )
        assert.equal(await page.locator('.sbs-matched').count(), 2 * g.matches)
        if (g.matches)
          assert(
            await page
              .locator('.sbs-matched')
              .first()
              .evaluate((e) =>
                getComputedStyle(e, '::after').content.includes('✓'),
              ),
          )
        assert.equal(await page.locator('.sbs-missed').count(), g.peek.length)
        assert(
          (await page.locator('.sbs-card svg').first().boundingBox())?.width >
            rect.width * 0.1,
          'missing animal',
        )
      }
      if (g.id === 'reversi') {
        assert.equal(await page.locator('.sbs-pool').count(), 64)
        assert.equal(await page.locator('.sbs-stone').count(), g.moves + 4)
        assert.equal(
          await page.locator('.sbs-ring').count(),
          g.turn === seat ? g.legal.length : 0,
        )
        assert(
          (await page.locator('.sbs-stone').first().boundingBox())?.width >
            rect.width * 0.09,
          'missing stones',
        )
      }
      if (g.id === 'dots' && g.moves < 40) {
        const color = await page
          .locator('.sbs-edge.sbs-owner0')
          .first()
          .evaluate((e) => getComputedStyle(e, '::before').backgroundColor)
        assert.equal(color, 'rgb(174, 207, 216)')
      }
      assert(
        Math.min(rect.width, rect.height) >=
          0.8 * Math.min(size.width - 16, size.height - 80),
      )
    }
    async function preview(label) {
      if (process.env.PREVIEW_DIR)
        await page.screenshot({
          path: process.env.PREVIEW_DIR + '/' + engine + '-' + label + '.png',
        })
    }
    const move = async (g, selector, expected) => {
      await page.locator(selector).tap()
      const m = await page.evaluate(() => window.action)
      assert.equal(m, expected)
      assert(play(g, g.turn, m))
      await draw(g)
    }
    const pairs = newGame('pairs')
    const cards = Array.from({ length: 8 }, () => [])
    await draw(pairs, 2)
    assert.equal(await page.locator('.sbs-card:enabled').count(), 0)
    await draw(pairs)
    await preview('pairs-opening')
    for (let i = 0; i < 16; i++) {
      await move(pairs, '[data-card="' + i + '"]', i)
      cards[pairs.board[i]].push(i)
    }
    for (const [a, b] of cards) {
      if (pairs.board[a] !== null && !pairs.peek.includes(a)) continue
      await move(pairs, '[data-card="' + a + '"]', a)
      if (pairs.matches === 4) await preview('pairs-playing')
      await move(pairs, '[data-card="' + b + '"]', b)
    }
    assert.equal(pairs.turn, 0)
    assert.equal(pairs.matches, 8)
    assert.equal(await page.locator('.sbs-card:enabled').count(), 0)
    await preview('pairs')
    const reversi = newGame('reversi')
    await draw(reversi, 2)
    assert.equal(await page.locator('.sbs-pool:enabled').count(), 0)
    await draw(reversi)
    await preview('reversi-opening')
    await move(reversi, '[data-cell="19"]', 19)
    await page.locator('[data-cell="18"]').focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => window.action), 20)
    assert(play(reversi, 2, 20))
    for (let i = 0; i < 12; i++)
      assert(
        play(
          reversi,
          reversi.turn,
          reversi.legal[Math.floor(reversi.legal.length / 2)],
        ),
      )
    await draw(reversi)
    await preview('reversi')
    const chess = newGame('chess')
    await draw(chess)
    await page.locator('[data-square="e2"]').tap()
    await draw(chess)
    assert.equal(await page.locator('.sbs-target').count(), 2)
    await preview('chess')
    await move(chess, '[data-square="e4"]', 'e2e4')
    await page.locator('[data-square="e7"]').focus()
    for (const key of ['Enter', 'ArrowUp', 'ArrowUp', 'Enter'])
      await page.keyboard.press(key)
    assert.equal(await page.evaluate(() => window.action), 'e7e5')
    const promote = newGame('chess')
    for (const m of 'a2a4 h7h5 a4a5 h5h4 a5a6 h4h3 a6b7 h3g2'.split(' '))
      assert(play(promote, promote.turn, m))
    await draw(promote)
    await page.locator('[data-square="b7"]').tap()
    await page.locator('[data-square="a8"]').tap()
    await preview('promotion')
    await move(promote, '[aria-label="Promote to knight"]', 'b7a8n')
    const dots = newGame('dots')
    await draw(dots)
    for (const i of [
      0, 1, 4, 5, 20, 22, 21, 9, 25, 26, 27, 10, 13, 30, 31, 14, 32,
    ]) {
      await move(dots, '[data-edge="' + i + '"]', i)
    }
    await preview('dots')
    const four = newGame('four')
    await draw(four)
    for (const i of [2, 3, 4, 3, 2, 1, 4, 1])
      await move(four, '.sbs-column >> nth=' + i, i)
    await preview('four')
    for (const [width, height] of [
      [320, 568],
      [844, 390],
      [1024, 1366],
      [1366, 1024],
      [1440, 810],
    ]) {
      await page.setViewportSize({ width, height })
      for (const g of [dots, chess, four, reversi, pairs]) {
        await draw(g)
        if (width === 1024) await preview(g.id + '-tablet')
      }
    }
    assert.deepEqual(errors, [])
    console.log(
      engine +
        ' verified game taps, keyboard, promotion, chat refresh and 6 layouts',
    )
  } finally {
    await browser.close()
  }
}

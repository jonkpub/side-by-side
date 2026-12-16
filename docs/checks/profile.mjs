// Uses the square app icon as a harmless photo fixture. Never opens a real camera.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
const engines = await import(process.env.PLAYWRIGHT_PATH || 'playwright')
const fixture = fileURLToPath(
  new URL('../../public/icons/icon-192.png', import.meta.url),
)
for (const name of (process.env.ENGINES || 'chromium,webkit').split(',')) {
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('../../', import.meta.url),
    env: { PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let browser
  try {
    const origin = String((await once(server.stdout, 'data'))[0]).trim()
    browser = await engines[name].launch()
    const page = await browser.newPage({
      viewport: { width: 320, height: 568 },
      isMobile: true,
      hasTouch: true,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(6500)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(origin)
    await page.locator('#seats button').nth(1).tap()
    await page.locator('#people button').first().waitFor()
    const tap = (id) => page.locator('#' + id).tap()
    await tap('account')
    assert.equal(await page.locator('#capture').getAttribute('capture'), 'user')
    await page.locator('#faces button').nth(0).tap()
    await page.locator('#name').fill('Tester')
    await tap('save')
    await page.locator('#account').filter({ hasText: '🐯' }).waitFor()
    await tap('account')
    assert.equal(await page.locator('#name').inputValue(), 'Tester')
    const chosen = page.waitForEvent('filechooser')
    await tap('upload')
    await (await chosen).setFiles(fixture)
    await page.locator('#preview img').waitFor()
    await tap('save')
    const icon = page.locator('#account img')
    await icon.waitFor()
    const shape = await icon.evaluate(async (img) => {
      await img.decode()
      return [
        img.naturalWidth,
        img.naturalHeight,
        img.src.startsWith('data:image/jpeg;base64,'),
      ]
    })
    assert.deepEqual(shape, [144, 144, true])
    await tap('account')
    await page.locator('#faces button').nth(1).tap()
    await page.locator('#settings .close').tap()
    assert(await icon.isVisible(), 'cancel changed the icon')
    const bubble = page.locator('#bubble')
    const before = await bubble.boundingBox()
    await page.mouse.move(before.x + 15, before.y + 15)
    await page.mouse.down()
    await page.mouse.move(30, 240, { steps: 8 })
    await page.mouse.up()
    assert(!(await page.locator('#sheet').isVisible()), 'drag opened chat')
    assert((await bubble.boundingBox()).x < 22, 'button did not snap left')
    await page.reload()
    await bubble.waitFor()
    await page.waitForFunction(
      () => document.querySelector('#bubble').getBoundingClientRect().x < 22,
    )
    await bubble.press('ArrowRight')
    assert((await bubble.boundingBox()).x > 220, 'keyboard did not dock right')
    await bubble.press('ArrowLeft')
    assert((await bubble.boundingBox()).x < 22, 'keyboard did not dock left')
    await tap('bubble')
    await page.locator('#draft').fill('hello 🌲')
    await page.keyboard.press('Escape')
    assert(
      !(await page.locator('#sheet').isVisible()),
      'Escape did not dismiss',
    )
    await tap('bubble')
    assert.equal(await page.locator('#draft').inputValue(), 'hello 🌲')
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    )
    assert.deepEqual(errors, [])
    console.log(
      name,
      browser.version(),
      '320px dark reduced motion, character, name, 144px photo, cancellation, bubble drag, keyboard docking, reload, draft and Escape passed.',
    )
  } finally {
    await browser?.close()
    server.kill()
  }
}

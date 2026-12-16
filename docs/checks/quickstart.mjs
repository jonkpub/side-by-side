// Two isolated browser sessions, with no Rust build or media devices needed.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright')
const browser = await chromium.launch()
const server = spawn(process.execPath, ['server.mjs'], {
  cwd: new URL('../../', import.meta.url),
  env: { PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  const url = String((await once(server.stdout, 'data'))[0]).trim()
  const errors = []
  const [owl, fox] = await Promise.all(
    [0, 1].map(async (seat) => {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
      })
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('response', (r) => {
        if (r.status() >= 400) errors.push(r.url())
      })
      page.setDefaultTimeout(8000)
      await page.goto(url)
      await page.locator('#seats button').nth(seat).click()
      await page.locator('#people button').first().waitFor()
      return page
    }),
  )
  await owl.locator('#fallback button').first().click()
  await owl.click('#yes')
  await fox.click('#notices .primary')
  await owl.locator('.sbs-column').nth(2).click()
  await fox.locator('.sbs-column:enabled').first().waitFor()
  assert.deepEqual(errors, [])
  console.log('Lightweight shelf, invitation and first turn passed.')
} finally {
  server.kill()
  await browser.close()
}

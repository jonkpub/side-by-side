// Node 22+, Chromium with fake media; no camera, screen or microphone is recorded.
// PLAYWRIGHT_PATH can point at an absolute Playwright index.mjs.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
const pw = await import(process.env.PLAYWRIGHT_PATH || 'playwright')
const engine = process.env.ENGINE || 'chromium'
const browser = await pw[engine].launch({
  args:
    engine === 'chromium'
      ? [
          '--use-fake-ui-for-media-stream',
          '--use-fake-device-for-media-stream',
          '--mute-audio',
        ]
      : [],
})
const server = spawn(process.execPath, ['server.mjs'], {
  cwd: new URL('../../', import.meta.url),
  env: { PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const errors = []
try {
  const url = String((await once(server.stdout, 'data'))[0]).trim()
  assert.match(url, /^http:\/\/127\.0\.0\.1:[0-9]+$/)
  console.log(engine, browser.version())
  async function family(name, width, height) {
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 1,
    })
    page.setDefaultTimeout(7500)
    page.on('response', (res) => {
      if (res.status() >= 400)
        errors.push(
          name + ' ' + res.status() + ' ' + new URL(res.url()).pathname,
        )
    })
    page.on('pageerror', (e) => errors.push(name + ' ' + e.message))
    await page.addInitScript(() => {
      window.calls = { requests: [], tracks: [], announcements: [], gpu: [] }
      window.addEventListener(
        'runegpufallback',
        (e) => calls.gpu.push(e.detail?.stage),
        true,
      )
      window.addEventListener('runepanic', () => {
        calls.panic = true
      })
      if (window.speechSynthesis)
        speechSynthesis.speak = (msg) => calls.announcements.push(msg.text)
      const md = navigator.mediaDevices
      if (!md?.getUserMedia) return
      const acquire = md.getUserMedia.bind(md)
      md.getUserMedia = async (options) => {
        calls.requests.push(options.video ? 'video' : 'audio')
        const data = await acquire(options)
        calls.tracks.push(...data.getTracks())
        return data
      }
    })
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    await page
      .locator('#seats button')
      .filter({ hasText: new RegExp(name + '$') })
      .first()
      .tap()
    await page.locator('#people button').first().waitFor()
    return page
  }
  const [parent, fox, sibling] = await Promise.all([
    family('Owl', 1024, 768),
    family('Fox', 768, 1024),
    family('Panda', 390, 844),
  ])
  const everyone = [parent, fox, sibling]
  const pair = [parent, fox]
  const notice = (page, label) =>
    page.locator('#notices button').filter({ hasText: label }).first()
  const tap = (page, id) => page.locator('#' + id).tap()
  const requests = (p) => p.evaluate(() => calls.requests)
  async function checkConsent() {
    const checkTracks = async (p) =>
      p.waitForFunction(
        () =>
          calls.tracks.every((t) => t.readyState === 'ended') &&
          !document.querySelector('#remote').srcObject,
      )
    const ended = async () =>
      Promise.all(
        pair.map(async (page) => {
          await page.locator('#call').waitFor({ state: 'hidden' })
          await checkTracks(page)
        }),
      )
    const start = async (kind, accepted) => {
      const before = await Promise.all(everyone.map(requests))
      await tap(parent, kind === 'audio' ? 'voice' : 'video')
      await notice(fox, /accept/i).waitFor()
      assert.deepEqual(
        await Promise.all(everyone.map(requests)),
        before,
        'unexpected media before consent',
      )
      assert(!(await notice(sibling, /accept/i).isVisible()))
      if (!accepted) {
        await notice(fox, /decline/i).tap()
        await notice(fox, /accept/i).waitFor({ state: 'hidden' })
        assert.deepEqual(await Promise.all(everyone.map(requests)), before)
        return
      }
      await notice(fox, /accept/i).tap()
      await Promise.all(
        pair.map(async (p, i) => {
          await p.waitForFunction(
            (video) => {
              const el = document.querySelector('#remote')
              return (
                el.srcObject
                  ?.getAudioTracks()
                  .some((t) => !t.muted && t.readyState === 'live') &&
                (video
                  ? el.videoWidth > 0
                  : !el.srcObject.getVideoTracks().length)
              )
            },
            kind === 'video',
            { timeout: 15000 },
          )
          assert.deepEqual(await requests(p), [...before[i], kind])
        }),
      )
    }
    await start('video', false)
    await start('audio', true)
    assert(!(await fox.locator('#camera').isVisible()))
    await tap(fox, 'mute')
    await fox.waitForFunction(() =>
      calls.tracks.some(
        (t) => t.kind === 'audio' && t.readyState === 'live' && !t.enabled,
      ),
    )
    await tap(fox, 'end')
    await ended()
    await start('video', true)
    await tap(fox, 'camera')
    await fox.waitForFunction(() =>
      calls.tracks
        .filter((t) => t.kind === 'video')
        .every((t) => t.readyState === 'ended'),
    )
    await tap(fox, 'mini')
    await fox.locator('#call.mini').waitFor()
    const bar = await fox.locator('#bar').boundingBox()
    await fox.mouse.move(bar.x + 15, bar.y + 20)
    await fox.mouse.down()
    await fox.mouse.move(100, 210, { steps: 6 })
    await fox.mouse.up()
    const moved = await fox.locator('#bar').boundingBox()
    assert(Math.abs(bar.x - moved.x) > 10, 'Could not drag mini call')
    await tap(fox, 'mini')
    await tap(parent, 'end')
    await ended()
    assert.deepEqual(await requests(sibling), [])
    const announcements = await fox.evaluate(() => calls.announcements)
    assert.equal(
      announcements.length,
      3,
      'Expect one announcement per incoming call',
    )
    assert(announcements.every((a) => a.includes('Owl')))
    assert.deepEqual(await sibling.evaluate(() => calls.announcements), [])
    console.log(
      'Decline, consent, bidirectional audio and video, mute, camera stop, resize and teardown passed.',
    )
  }
  // Verify photo handling without using a personal image or physical camera.
  await tap(sibling, 'account')
  const upload = () =>
    sibling
      .locator('#file')
      .setInputFiles(
        fileURLToPath(
          new URL('../../public/icons/icon-512.png', import.meta.url),
        ),
      )
  await upload()
  await sibling.locator('#preview img').waitFor()
  await sibling.locator('#settings .close').tap()
  assert.equal(await sibling.locator('#account img').count(), 0)
  await tap(sibling, 'account')
  await upload()
  await sibling.locator('#preview img').waitFor()
  await tap(sibling, 'save')
  const icon = fox
    .locator('#people button')
    .filter({ hasText: 'Panda' })
    .locator('img')
  await icon.waitFor()
  assert.deepEqual(
    await icon.evaluate(async (img) => {
      await img.decode()
      return [
        img.naturalWidth,
        img.naturalHeight,
        img.src.startsWith('data:image/jpeg;'),
      ]
    }),
    [144, 144, true],
  )
  await tap(sibling, 'account')
  await sibling.locator('#faces button').first().tap()
  await tap(sibling, 'save')
  await icon.waitFor({ state: 'hidden' })
  const bubble = fox.locator('#bubble')
  const pos = await bubble.boundingBox()
  await fox.mouse.move(pos.x + 20, pos.y + 20)
  await fox.mouse.down()
  await fox.mouse.move(108, 370, { steps: 8 })
  await fox.mouse.up()
  assert((await bubble.boundingBox()).x < 20, 'bubble failed to dock')
  assert(!(await fox.locator('#sheet').isVisible()), 'drag opened messages')
  console.log(
    'Photo cancel, JPEG resize, profile sync, character switch, bubble drag passed.',
  )
  if (engine === 'chromium') await checkConsent()
  await fox.locator('#choices.live').waitFor({ timeout: 20000 })
  await parent.locator('#choices.live').waitFor({ timeout: 20000 })
  const picker = parent.locator('#picker')
  const box = await picker.boundingBox()
  await picker.tap({ position: { x: box.width / 6, y: box.height / 2 } })
  await tap(parent, 'yes')
  await notice(fox, /play/i).tap()
  for (const p of pair) await p.locator('.sbs-column').first().waitFor()
  await parent.locator('.sbs-column').nth(2).tap()
  await fox.locator('.sbs-column:enabled').first().waitFor()
  await tap(sibling, 'bubble')
  await sibling.locator('#draft').fill('Hello Fox!')
  await sibling.locator('#draft').press('Enter')
  await fox.locator('#badge').filter({ hasText: '1' }).waitFor()
  await tap(fox, 'bubble')
  await fox.getByText('Hello Fox!').waitFor()
  await tap(fox, 'closeChat')
  assert(
    await fox.locator('#arena').isVisible(),
    'Reading a message from a third person hid the board.',
  )
  assert(
    (await fox.locator('#gameName').innerText()).includes('Owl'),
    'Changed opponents after opening chat',
  )
  for (const [n, col] of [3, 3, 4, 4, 2, 4, 1, 2, 5, 5, 3].entries()) {
    const page = n % 2 === 0 ? fox : parent
    await page.locator('.sbs-column').nth(col).tap()
  }
  await parent.locator('.sbs-column:enabled').first().waitFor()
  console.log(
    'Rune shelf, invitation, moves, third-party message and continued play passed.',
  )
  if (process.env.BOARD_PNG)
    await parent.screenshot({
      path: process.env.BOARD_PNG,
      animations: 'disabled',
    })
  for (const page of everyone) {
    const layout = await page.evaluate(() => ({
      width: innerWidth,
      scroll: document.documentElement.scrollWidth,
      rune: !!document.querySelector('[data-rune-canvas]'),
      cpu: !!document.querySelector('[data-rune-cpu]'),
      panic: !!calls.panic || !!document.querySelector('[data-rune-error]'),
      gpu: calls.gpu,
    }))
    console.log(layout)
    assert(layout.scroll <= layout.width + 1, 'horizontal overflow')
    assert(!layout.panic)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  server.kill()
}

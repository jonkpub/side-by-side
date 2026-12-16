// Exercise the real signaling server and peer connections without touching the
// computer's camera, microphone or screen. The fixture replaces the app shell.
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { once } from 'node:events'
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright')
const server = spawn(process.execPath, ['server.mjs'], {
  env: { ...process.env, PORT: '0', FAMILY_HOST: '' },
})
let browser
try {
  const url = String((await once(server.stdout, 'data'))[0]).trim()
  const errors = []
  browser = await chromium.launch({
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
    ],
  })
  const pages = await Promise.all(
    [0, 1].map(async (id) => {
      const page = await browser.newPage()
      page.setDefaultTimeout(10000)
      page.on('pageerror', (e) => errors.push(e.message))
      await page.route('**/ui.js', (r) =>
        r.fulfill({ body: '', contentType: 'text/javascript' }),
      )
      await page.goto(url)
      await page.evaluate(async (me) => {
        const { updateCall, signal, stopCall } = await import('/calls.js')
        const peer = 1 - me
        const request = (endpoint, params, token) =>
          fetch('/' + endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + (token || ''),
            },
            body: JSON.stringify(params),
          })
        const { token } = await (await request('local', { id: me })).json()
        const send = async (a) => (await request('action', a, token)).ok
        const toast = (msg) => window.alerts.push(msg)
        window.alerts = []
        window.act = (type, values) =>
          send({ type, id: window.current?.id, peer, ...values })
        window.tracks = []
        window.permissionRequests = []
        window.pcList = []
        const Real = window.RTCPeerConnection
        window.RTCPeerConnection = class extends Real {
          constructor(options) {
            super(options)
            window.pcList.push(this)
          }
        }
        const device = navigator.mediaDevices
        const fake = device.getUserMedia.bind(device)
        device.getUserMedia = async (opts) => {
          window.permissionRequests.push(opts)
          if (window.refuse) throw new DOMException('Denied', 'NotAllowedError')
          const stream = await fake(opts)
          window.tracks.push(...stream.getTracks())
          if (window.delay)
            await new Promise((r) => (window.resumeMediaTest = r))
          return stream
        }
        device.getDisplayMedia = async (opts) => {
          window.screenRequest = opts
          const canvas = document.createElement('canvas')
          canvas.width = 480
          canvas.height = 320
          const stream = canvas.captureStream(8)
          const draw = () => {
            canvas.getContext('2d').fillRect(0, 0, 640, 360)
            if (stream.active) requestAnimationFrame(draw)
          }
          draw()
          window.tracks.push(...stream.getTracks())
          return stream
        }
        document.querySelector('main').hidden = false
        document.querySelector('#call').hidden = false
        const res = await request('stream', {}, token)
        if (!res.ok || !token) throw Error('session failed')
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
        async function listen() {
          let raw = ''
          while (true) {
            const { value, done } = await reader.read()
            if (done) return
            const lines = (raw + value).split('\n')
            raw = lines.pop()
            for (const line of lines) {
              const { kind, value: v } = JSON.parse(line)
              if (kind === 'signal') signal(v)
              if (kind === 'room' && v.peer === peer) {
                window.current = v.call
                if (v.call) updateCall(v.call, me, peer, send, toast)
                else stopCall()
              }
            }
          }
        }
        listen()
        window.replay = () => updateCall(window.current, me, peer, send, toast)
      }, id)
      return page
    }),
  )
  const [a, b] = pages
  const act = async (page, type, values = {}) =>
    assert(await page.evaluate(([t, v]) => window.act(t, v), [type, values]))
  async function call(mode) {
    await act(a, 'call', { mode })
    for (const page of pages)
      await page.waitForFunction(
        () => window.current && !window.current.accepted,
      )
  }
  async function stopped() {
    for (const page of pages) {
      await page.waitForFunction(() => !window.current)
      assert(
        await page.evaluate(
          () =>
            window.tracks.every((t) => t.readyState === 'ended') &&
            window.pcList.every((pc) => pc.connectionState === 'closed'),
        ),
      )
    }
  }
  await call('video')
  for (const page of pages)
    assert.equal(await page.evaluate(() => window.permissionRequests.length), 0)
  await act(b, 'hang')
  await stopped()
  for (const mode of ['audio', 'video']) {
    await call(mode)
    await act(b, 'answer')
    for (const page of pages) {
      await page.waitForFunction(
        () => window.pcList.at(-1)?.connectionState === 'connected',
      )
      await page.waitForFunction(async (mode) => {
        const stats = await window.pcList.at(-1).getStats()
        const incoming = Array.from(stats.values()).filter(
          (r) => r.type === 'inbound-rtp' && r.bytesReceived > 0,
        )
        return (
          incoming.some((r) => r.kind === 'audio') &&
          (mode === 'audio'
            ? incoming.length === 1
            : incoming.some((r) => r.kind === 'video' && r.framesDecoded > 0))
        )
      }, mode)
      assert.equal(
        await page.evaluate(() => {
          window.replay()
          return window.permissionRequests.length
        }),
        mode === 'audio' ? 1 : 2,
      )
    }
    await a.locator('#mute').click()
    assert(
      await a.evaluate(() =>
        window.tracks.some(
          (t) => t.kind === 'audio' && t.readyState === 'live' && !t.enabled,
        ),
      ),
    )
    await a.locator('#mute').click()
    if (mode === 'video') {
      await a.locator('#camera').click()
      await a.waitForFunction(() => window.tracks.at(-1).readyState === 'ended')
      await a.locator('#camera').click()
      await a.waitForFunction(() => window.tracks.at(-1).readyState === 'live')
      await a.locator('#share').click()
      await a.waitForFunction(
        () => document.getElementById('share').textContent === 'Stop sharing',
      )
      assert(
        await a.evaluate(
          () =>
            window.screenRequest.audio === false &&
            window.tracks.at(-2).readyState === 'ended',
        ),
      )
      await b.waitForFunction(() => {
        const el = document.querySelector('#remote')
        return el.videoWidth > 0 && el.videoWidth / el.videoHeight === 1.5
      })
      await a.locator('#share').click()
      await a.waitForFunction(() => window.tracks.at(-1).readyState === 'ended')
      assert.equal(await a.locator('#camera').textContent(), 'Camera on')
      await b.locator('#share').click()
      await b.waitForFunction(
        () => document.getElementById('share').textContent === 'Stop sharing',
      )
    }
    await act(a, 'hang')
    await stopped()
  }
  await b.evaluate(() => (window.refuse = true))
  await call('video')
  await act(b, 'answer')
  await b.waitForFunction(() =>
    window.alerts.some((a) => a.includes('permissions')),
  )
  await stopped()
  await b.evaluate(() => {
    window.refuse = false
    window.delay = true
  })
  await call('audio')
  await act(b, 'answer')
  await b.waitForFunction(() => !!window.resumeMediaTest)
  await act(a, 'hang')
  await b.waitForFunction(() => !window.current)
  await b.evaluate(() => window.resumeMediaTest())
  await b.waitForFunction(() =>
    window.tracks.every((t) => t.readyState === 'ended'),
  )
  await stopped()
  assert.deepEqual(errors, [])
  console.log(
    'Two real Chromium peers with synthetic devices: consent, voice, video, two-way RTP, mute, camera, screen replacement, denial, late permission, cleanup OK',
  )
} finally {
  await browser?.close()
  server.kill()
}

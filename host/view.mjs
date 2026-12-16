// Call after the source gateway has verified the game surface and both peers.
// This module consumes one already authorized stream. It has no network access.
import init, { Receiver } from './pkg/side_by_side_view.js'

let ready
const views = new WeakMap()
export async function prepareGameView() {
  if (!ready)
    ready = init().catch((error) => {
      ready = undefined
      throw error
    })
  await ready
}

// Call synchronously after prepareGameView. A new grant gets a new instance.
// The caller MUST abort on disconnect, logout, consent withdrawal and session lock.
export function attachGameView(canvas, { signal, onClose, timeoutMs = 10000 }) {
  if (!signal || signal.aborted || document.hidden)
    throw new Error('View not active')
  if (views.has(canvas)) throw new Error('Another view is active')
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000)
    throw new Error('Invalid timeout')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  const receiver = new Receiver()
  let pending,
    busy = false,
    closed = false,
    timer
  const revoke = () => stop('revoked')
  const leave = () => stop('hidden')
  const visibility = () => {
    if (document.hidden) leave()
  }
  // Reset both old pixels and any clip, transform or compositing state.
  const clear = () => {
    canvas.width = canvas.width
  }
  function stop(reason = 'stopped') {
    if (closed) return
    closed = true
    pending = undefined
    clearTimeout(timer)
    signal.removeEventListener('abort', revoke)
    window.removeEventListener('pagehide', leave)
    document.removeEventListener('visibilitychange', visibility)
    views.delete(canvas)
    receiver.free()
    clear()
    onClose?.(reason)
  }
  function watchdog() {
    clearTimeout(timer)
    timer = setTimeout(() => stop('timeout'), timeoutMs)
  }
  async function render() {
    busy = true
    try {
      // At most one browser decode plus one replaceable, validated JPEG.
      // Present the current decode before picking up the newest pending sample
      // so a busy stream cannot starve the display.
      while (pending && !closed) {
        const jpeg = pending
        pending = undefined
        const frame = await createImageBitmap(
          new Blob([jpeg], { type: 'image/jpeg' }),
        )
        try {
          if (closed) return
          if (document.hidden || signal.aborted) return revoke()
          if (frame.width > 3840 || frame.height > 2560) return stop('invalid')
          if (canvas.width !== frame.width) canvas.width = frame.width
          if (canvas.height !== frame.height) canvas.height = frame.height
          ctx.drawImage(frame, 0, 0)
          watchdog()
        } finally {
          frame.close()
        }
      }
    } catch {
      stop('decode')
    } finally {
      busy = false
    }
  }
  function receive(wire) {
    if (closed) return false
    if (!(wire instanceof Uint8Array) || wire.byteLength > 5 * 1024 * 1024) {
      stop('invalid')
      return false
    }
    let jpeg
    try {
      jpeg = receiver.receive(wire)
    } catch (error) {
      if (error !== 'stale') stop('invalid')
      return false
    }
    if (!jpeg.length) {
      stop('ended')
      return false
    }
    pending = jpeg
    if (!busy) void render()
    return true
  }
  signal.addEventListener('abort', revoke, { once: true })
  window.addEventListener('pagehide', leave, { once: true })
  document.addEventListener('visibilitychange', visibility)
  views.set(canvas, true)
  clear()
  watchdog()
  return {
    receive,
    stop,
    get closed() {
      return closed
    },
  }
}

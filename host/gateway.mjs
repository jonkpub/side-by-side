// Host-side attachment point. All identities come from the existing authenticated
// session table. Nothing in a family browser can supply a source, URL or command.
import { randomBytes } from 'node:crypto'
import { lines, MAX_JPEG } from './wire.mjs'

const STOP = '{"type":"stream_stop"}'
const UNAVAILABLE = '{"type":"stream_unavailable"}'
const header =
  /^\{"type":"stream_frame","seq":(0|[1-9][0-9]{0,19}),"ts_us":([1-9][0-9]{0,19}),"width":([1-9][0-9]{0,2}),"height":([1-9][0-9]{0,2}),"keyframe":true,"codec":"jpeg","data_b64":"/
const max64 = (1n << 64n) - 1n

function jpegSize(bytes) {
  if (
    bytes.readUInt16BE(0) !== 0xffd8 ||
    bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
  )
    throw Error('Bad JPEG boundaries')
  let pos = 2
  while (pos + 9 < bytes.length && bytes[pos++] === 0xff) {
    const tag = bytes[pos++]
    const length = bytes.readUInt16BE(pos)
    if (length < 2 || pos + length > bytes.length || tag === 0xda) break
    if ([0xc0, 0xc1, 0xc2].includes(tag) && length >= 8)
      return [bytes.readUInt16BE(pos + 5), bytes.readUInt16BE(pos + 3)]
    pos += length
  }
  throw Error('No JPEG dimensions')
}

// The upstream Rust serializer and linux_source.py emit this canonical JSON.
// Keep timing counters in integer form and reject extra or duplicated fields.
function checkFrame(line, previous) {
  const match = header.exec(line)
  if (!match || !line.endsWith('"}')) throw Error('Unexpected message')
  const seq = BigInt(match[1])
  if (
    seq > max64 ||
    seq <= previous ||
    BigInt(match[2]) > max64 ||
    Number(match[3]) > 960 ||
    Number(match[4]) > 540
  )
    throw Error('Invalid frame')
  const payload = line.slice(match[0].length, -2)
  const jpeg = Buffer.from(payload, 'base64')
  if (
    jpeg.length > MAX_JPEG ||
    !jpeg.length ||
    jpeg.toString('base64') !== payload
  )
    throw Error('Invalid bytes')
  const [width, height] = jpegSize(jpeg)
  if (width !== Number(match[3]) || height !== Number(match[4]))
    throw Error('Dimension mismatch')
  return seq
}

export function createGameViews({ lookup, emit, openSource, now = Date.now }) {
  if (![lookup, emit, openSource, now].every((fn) => typeof fn === 'function'))
    throw TypeError('Missing gateway dependency')
  const grants = new Map()
  function online(d, res) {
    return (
      !!d &&
      Number.isInteger(d.id) &&
      d.id >= 0 &&
      d.expires > now() &&
      lookup(d.id) === d &&
      !!res &&
      d.res === res &&
      !res.destroyed &&
      !res.writableEnded
    )
  }
  function tell(g, reason) {
    const event = {
      id: g.id,
      owner: g.owner.id,
      viewer: g.viewer.id,
      game: g.game,
      state: g.state,
      expires: g.expires,
    }
    if (reason) event.reason = reason
    for (const [d, res] of g.connections) {
      if (d.res !== res || res.destroyed || res.writableEnded) continue
      try {
        emit(res, 'view', { ...event })
      } catch {
        if (!reason) return close(g, 'offline')
      }
    }
  }
  function close(g, reason) {
    if (!grants.delete(g.id)) return
    clearTimeout(g.timer)
    g.controller.abort()
    g.state = 'closed'
    tell(g, reason)
    if (g.response && !g.response.destroyed && !g.response.writableEnded) {
      try {
        g.response.end((reason === 'unavailable' ? UNAVAILABLE : STOP) + '\n')
      } catch {
        g.response.destroy?.()
      }
    }
  }
  function writable(res) {
    return (
      !!res && !res.destroyed && !res.writableEnded && res.writable !== false
    )
  }
  function live(g) {
    if (!g || !grants.has(g.id)) return false
    if (now() >= g.expires) close(g, 'expired')
    else if (g.response && !writable(g.response)) close(g, 'offline')
    else if (!g.connections.every(([d, res]) => online(d, res)))
      close(g, 'offline')
    return grants.has(g.id)
  }
  function timer(g, seconds) {
    clearTimeout(g.timer)
    g.expires = Math.min(
      g.owner.expires,
      g.viewer.expires,
      now() + seconds * 1000,
    )
    g.timer = setTimeout(
      () => close(g, 'expired'),
      Math.max(1, g.expires - now()),
    )
    g.timer.unref()
  }
  function act(d, a) {
    if (!online(d, d?.res) || !a) return false
    if (a.type === 'viewInvite') {
      if (
        !Number.isInteger(a.peer) ||
        a.peer === d.id ||
        !['supertuxkart', 'window'].includes(a.game)
      )
        return false
      const viewer = lookup(a.peer)
      if (!online(viewer, viewer?.res) || viewer.id !== a.peer) return false
      for (const g of grants.values()) {
        if (live(g) && [g.owner, g.viewer].some((p) => p === d || p === viewer))
          return false
      }
      const g = {
        owner: d,
        viewer,
        game: a.game,
        state: 'offered',
        id: randomBytes(24).toString('hex'),
        controller: new AbortController(),
        connections: [
          [d, d.res],
          [viewer, viewer.res],
        ],
      }
      grants.set(g.id, g)
      timer(g, 45)
      tell(g)
      return grants.has(g.id)
    }
    const g = grants.get(a.id)
    if (!live(g) || !(g.owner === d || g.viewer === d)) return false
    if (a.type === 'viewStop') {
      close(g, 'cancelled')
      return true
    }
    if (a.type !== 'viewAccept' || d !== g.viewer || g.state !== 'offered')
      return false
    g.state = 'accepted'
    timer(g, 300)
    tell(g)
    return grants.has(g.id)
  }
  async function pump(g) {
    try {
      const signal = g.controller.signal
      const source = await openSource({
        id: g.id,
        owner: g.owner.id,
        viewer: g.viewer.id,
        game: g.game,
        signal,
      })
      if (!live(g)) {
        source?.destroy?.()
        await source?.return?.()
        return
      }
      let last = -1n,
        start = now(),
        count = 0,
        bytes = 0
      for await (const data of lines(source)) {
        if (!live(g)) return
        if (now() - start >= 1000) {
          count = bytes = 0
          start = now()
        }
        if (++count > 16 || (bytes += data.length) > 2 * 1024 * 1024)
          throw Error('Rate exceeded')
        const line = Buffer.from(
          data.buffer,
          data.byteOffset,
          data.byteLength,
        ).toString('utf8')
        if (line === STOP || line === UNAVAILABLE) {
          close(g, line === STOP ? 'stopped' : 'unavailable')
          return
        }
        last = checkFrame(line, last)
        if (!live(g)) return
        if (!g.response.write(line + '\n')) {
          // A single frame may exceed the HTTP high water mark. Never buffer
          // additional frames behind it, and never wait past grant cancellation.
          await drained(g.response, signal)
        }
      }
    } catch {
      // Source errors may contain private window metadata. Never forward them.
    } finally {
      close(g, 'unavailable')
    }
  }
  function subscribe(d, id, res) {
    const g = grants.get(id)
    if (
      !live(g) ||
      d !== g.viewer ||
      g.state !== 'accepted' ||
      g.response ||
      !writable(res)
    )
      return false
    g.response = res
    res.once('close', () => close(g, 'offline'))
    res.once('error', () => close(g, 'offline'))
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Accel-Buffering': 'no',
    })
    res.flushHeaders?.()
    void pump(g)
    return true
  }
  function disconnect(d) {
    for (const g of grants.values())
      if (g.owner === d || g.viewer === d) close(g, 'offline')
  }
  function canPublish(d, id) {
    const g = grants.get(id)
    return live(g) && g.owner === d && g.state === 'accepted' && !!g.response
  }
  return { act, subscribe, disconnect, canPublish }
}

function drained(res, signal) {
  if (signal.aborted) return Promise.reject(Error('Stopped'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(false), 1500)
    const ready = () => done(true),
      abort = () => done(false)
    function done(ok) {
      clearTimeout(timer)
      res.off('drain', ready)
      signal.removeEventListener('abort', abort)
      if (ok) resolve()
      else reject(Error('Stopped'))
    }
    signal.addEventListener('abort', abort, { once: true })
    res.once('drain', ready)
  })
}

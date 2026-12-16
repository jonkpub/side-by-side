import { createServer } from 'node:http'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { randomBytes, randomInt, createHash } from 'node:crypto'
import { extname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { newGame, play } from './games.mjs'
import { gameSource } from './game-source.mjs'
import { privateMedia } from './private-media.mjs'
const relay = privateMedia(process.env.FAMILY_MEDIA_IP)
const root = fileURLToPath(new URL('./public/', import.meta.url))
const types = {
  '.ttf': 'font/ttf',
  '.txt': 'text/plain',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
}
// Keep a source checkout playable before either optional Wasm build.
const viewer = ['side_by_side_view.js', 'side_by_side_view_bg.wasm'].every(
  (name) => existsSync(new URL('./host/pkg/' + name, import.meta.url)),
)
const rune = ['side_hub.js', 'side_hub_bg.wasm'].every((name) =>
  existsSync(join(root, 'rune', name)),
)
const assets = new Map()
for (const name of readdirSync(root, { recursive: true })) {
  const type = types[extname(name)]
  if (!type) continue
  let data = readFileSync(join(root, name))
  if (name === 'index.html') {
    data = Buffer.from(
      data
        .toString()
        .replace(
          '<html ',
          `<html data-rune="${rune}" data-viewer="${viewer}" `,
        ),
    )
  }
  assets.set('/' + name, {
    type,
    data,
    etag: 'W/"' + createHash('sha256').update(data).digest('hex') + '"',
    zip: data.length > 1024 ? gzipSync(data) : null,
  })
}
import { profileStore, digest } from './profiles.mjs'
if (viewer)
  for (const file of [
    'watch.mjs',
    'view.mjs',
    'wire.mjs',
    'pkg/side_by_side_view.js',
    'pkg/side_by_side_view_bg.wasm',
  ]) {
    const data = readFileSync(new URL('./host/' + file, import.meta.url))
    const type = file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript'
    assets.set('/host/' + file, {
      type,
      data,
      etag: 'W/"' + createHash('sha256').update(data).digest('hex') + '"',
      zip: gzipSync(data),
    })
  }
const { profiles, devices, save } = profileStore(process.env.FAMILY_STATE)
const codes = new Map(),
  streams = new Map(),
  rooms = new Map()
const views = gameSource(streams, emit)
const uid = () => randomBytes(24).toString('hex')
const online = (id) => [...streams.values()].some((d) => d.id === id)
const key = (a, b) => [a, b].sort().join('-')
const room = (a, b) => {
  const k = key(a, b)
  if (!rooms.has(k))
    rooms.set(k, { messages: [], game: null, invite: null, call: null })
  return rooms.get(k)
}
function emit(res, kind, value) {
  res.write(JSON.stringify({ kind, value }) + '\n')
}
function notify(id, kind, value) {
  for (const [r, d] of streams) if (d.id === id) emit(r, kind, value)
}
function roster() {
  for (const [r] of streams)
    emit(
      r,
      'roster',
      profiles.map((p, i) => ({ ...p, id: i, online: online(i) })),
    )
}
function sync(a, b) {
  const v = room(a, b)
  for (const [id, peer] of [
    [a, b],
    [b, a],
  ])
    notify(id, 'room', { peer, ...v })
}
function busy(id) {
  return [...rooms.entries()].some(
    ([k, r]) => k.split('-').includes(String(id)) && r.call,
  )
}
function hang(id) {
  for (const [k, r] of rooms)
    if (k.split('-').includes(String(id)) && r.call) {
      r.call = null
      sync(...k.split('-').map(Number))
    }
}
function revoke(id) {
  for (const [t, d] of devices)
    if (d.id === id) {
      views.disconnect(d)
      devices.delete(t)
      if (d.res) {
        emit(d.res, 'logout', {})
        streams.delete(d.res)
        d.res.end()
      }
    }
  save()
  hang(id)
  for (const [k, r] of rooms)
    if (k.split('-').includes(String(id)) && r.invite?.from === id) {
      r.invite = null
      sync(...k.split('-').map(Number))
    }
  roster()
}
function act(me, a) {
  if (a.type === 'profile') {
    const name = a.name?.trim()
    if (
      !name ||
      name.length > 22 ||
      !/^[-\p{L}\p{N} ']+$/u.test(name) ||
      profiles.some(
        (p, i) => i !== me && p.name.toLowerCase() === name.toLowerCase(),
      )
    )
      return false
    if (
      ![
        '🐯',
        '🦊',
        '🐻',
        '🦉',
        '🐼',
        '🐸',
        '🐧',
        '🦄',
        '🐙',
        '🐨',
        '🐱',
        '🦁',
      ].includes(a.avatar) &&
      !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/=]{12,60000}$/.test(a.avatar)
    )
      return false
    profiles[me] = { name, avatar: a.avatar }
    save()
    roster()
    return true
  }
  const b = a.peer
  if (!Number.isInteger(b) || !profiles[b] || b === me) return false
  const r = room(me, b),
    g = r.game,
    c = r.call
  switch (a.type) {
    case 'message':
      if (typeof a.text !== 'string' || !a.text.trim() || a.text.length > 500)
        return false
      r.messages.push({
        from: me,
        text: a.text.trim(),
        id: uid(),
        time: Date.now(),
      })
      if (r.messages.length > 80) r.messages.shift()
      for (const [i, peer] of [
        [me, b],
        [b, me],
      ])
        notify(i, 'message', { peer, message: r.messages.at(-1) })
      return true
    case 'invite':
      if (
        !['four', 'chess', 'dots', 'reversi', 'pairs'].includes(a.game) ||
        r.invite ||
        g
      )
        return false
      r.invite = { id: uid(), from: me, game: a.game, time: Date.now() }
      break
    case 'join':
    case 'dismiss':
      if (!r.invite || r.invite.id !== a.id) return false
      if (a.type === 'join') {
        if (Date.now() - r.invite.time > 900000 || r.invite.from === me || g)
          return false
        r.game = Object.assign(newGame(r.invite.game), {
          players: [null, b, me],
          match: uid(),
        })
      }
      r.invite = null
      break
    case 'leave':
      if (!g || g.match !== a.match) return false
      r.game = null
      break
    case 'move':
    case 'again':
      if (
        !g ||
        g.match !== a.match ||
        g.round !== a.round ||
        a.moves !== g.moves
      )
        return false
      if (a.type === 'move') {
        if (!play(g, g.players.indexOf(me), a.move)) return false
      } else if (!g.turn)
        r.game = Object.assign(newGame(g.id, g.round + 1), {
          players: g.players,
          match: g.match,
        })
      else return false
      break
    case 'call':
      if (relay && !relay.ready) return false
      if (
        !online(me) ||
        !online(b) ||
        busy(me) ||
        busy(b) ||
        !['audio', 'video'].includes(a.mode)
      )
        return false
      r.call = {
        id: uid(),
        from: me,
        mode: a.mode,
        time: Date.now(),
        accepted: false,
      }
      break
    case 'answer':
      if (
        !online(me) ||
        !online(b) ||
        !c ||
        Date.now() - c.time > 45000 ||
        c.id !== a.id ||
        c.from === me ||
        c.accepted
      )
        return false
      if (relay && !relay.ready) return false
      if (relay) c.ice = relay.grant()
      c.accepted = true
      break
    case 'hang':
      if (!c || c.id !== a.id) return false
      r.call = null
      break
    case 'signal':
      if (
        !c?.accepted ||
        c.id !== a.id ||
        !a.signal ||
        JSON.stringify(a.signal).length > 32000
      )
        return false
      notify(b, 'signal', { id: c.id, peer: me, signal: a.signal })
      return true
    default:
      return false
  }
  sync(me, b)
  return true
}
const remote = process.env.FAMILY_HOST
let attempts = 0
function make(local) {
  const server = createServer(async (req, res) => {
    const host = local
      ? '127.0.0.1:' + server.address().port
      : process.env.FAMILY_STANDARD === 'yes' &&
          req.headers.host === remote.split(':')[0]
        ? req.headers.host
        : remote
    const origin = (local ? 'http://' : 'https://') + host
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    )
    res.setHeader(
      'Permissions-Policy',
      'camera=(self), microphone=(self), display-capture=(self)',
    )
    const send = (status, obj = {}) =>
      res
        .writeHead(status, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(obj))
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== origin) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    )
      return send(403)
    const path = req.url.split('?')[0]
    if (req.method === 'GET') {
      const asset = assets.get(path === '/' ? '/index.html' : path)
      if (!asset) return send(404)
      res.setHeader('Cache-Control', 'private, no-cache')
      res.setHeader('ETag', asset.etag)
      res.setHeader('Vary', 'Accept-Encoding')
      if (req.headers['if-none-match'] === asset.etag)
        return res.writeHead(304).end()
      if (asset.zip && req.headers['accept-encoding']?.includes('gzip'))
        res.setHeader('Content-Encoding', 'gzip')
      return res
        .writeHead(200, { 'Content-Type': asset.type })
        .end(res.hasHeader('Content-Encoding') ? asset.zip : asset.data)
    }
    if (
      req.method !== 'POST' ||
      req.headers.origin !== origin ||
      req.headers['content-type'] !== 'application/json'
    )
      return send(403)
    try {
      let raw = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > (path === '/frame' ? 710000 : 70000)) return send(413)
      }
      const a = JSON.parse(raw),
        id = a.id
      if (local && ['/code', '/revoke', '/local'].includes(path)) {
        if (!Number.isInteger(id) || !profiles[id]) return send(400)
        if (path === '/revoke') {
          revoke(id)
          codes.delete(id)
          return send(200)
        }
        let code
        do {
          code = String(randomInt(10000000, 100000000))
        } while ([...codes.values()].some((x) => x.code === code))
        codes.set(id, { code, until: Date.now() + 300000 })
        if (path === '/code') return send(200, { code })
        a.code = code
      }
      if (path === '/pair' || (local && path === '/local')) {
        if (!local && ++attempts > 20) return send(429)
        const found = [...codes.entries()].find(
          ([, x]) => x.code === a.code && x.until > Date.now(),
        )
        if (!found) return send(403)
        const [i] = found
        codes.delete(i)
        revoke(i)
        const token = uid()
        devices.set(digest(token), {
          id: i,
          expires: Date.now() + 86400000 * 7,
        })
        save()
        return send(200, { token, id: i })
      }
      const t = req.headers.authorization?.slice(7),
        d = t && devices.get(digest(t))
      if (!d || d.expires < Date.now()) return send(401)
      if (path === '/logout') {
        revoke(d.id)
        return send(200)
      }
      if (path === '/stream') {
        if (d.res) {
          views.disconnect(d)
          emit(d.res, 'logout', {})
          streams.delete(d.res)
          d.res.end()
          hang(d.id)
        }
        d.res = res
        streams.set(res, d)
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'X-Accel-Buffering': 'no',
        })
        res.on('close', () => {
          if (d.res !== res) return
          views.disconnect(d)
          streams.delete(res)
          d.res = null
          hang(d.id)
          roster()
        })
        roster()
        profiles.forEach((_, i) => {
          if (i !== d.id) emit(res, 'room', { peer: i, ...room(d.id, i) })
        })
        return
      }
      if (path === '/view') {
        if (!views.subscribe(d, id, res)) return send(409)
        return
      }
      if (path === '/frame')
        return send(views.upload(d, id, a.frame) ? 200 : 409)
      if (path !== '/action') return send(404)
      if ((d.count = (d.count || 0) + 1) > 240) return send(429)
      if (['viewInvite', 'viewAccept', 'viewStop'].includes(a.type)) {
        if (!viewer) return send(409)
        if (a.type === 'viewInvite' && a.game !== 'window') return send(400)
        return send(views.act(d, a) ? 200 : 409)
      }
      return send(act(d.id, a) ? 200 : 409)
    } catch {
      return send(400)
    }
  })
  return server
}
setInterval(() => {
  attempts = 0
  for (const d of devices.values()) d.count = 0
}, 60000).unref()
setInterval(() => {
  for (const [r, d] of streams)
    if (d.expires < Date.now()) revoke(d.id)
    else emit(r, 'ping', 0)
  for (const [k, r] of rooms) {
    let changed = false
    if (r.call && !r.call.accepted && Date.now() - r.call.time > 45000) {
      r.call = null
      changed = true
    }
    if (r.invite && Date.now() - r.invite.time > 900000) {
      r.invite = null
      changed = true
    }
    if (changed) sync(...k.split('-').map(Number))
  }
}, 5000).unref()
const app = make(true)
app.listen(Number(process.env.PORT ?? 4317), '127.0.0.1', () =>
  console.log('http://127.0.0.1:' + app.address().port),
)
if (remote)
  make(false).listen(Number(process.env.FAMILY_PORT || 4318), '127.0.0.1')

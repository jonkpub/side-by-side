// Independent in-memory integration checks. No HTTP listener, desktop or camera.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { setImmediate as tick } from 'node:timers/promises'
import { createGameViews } from './gateway.mjs'

const board = readFileSync(
  new URL('./fixtures/board.json', import.meta.url),
  'utf8',
).trim()
const frame = Buffer.from(board + '\n')
const nextFrame = Buffer.from(board.replace('"seq":42', '"seq":43') + '\n')

class Stream extends EventEmitter {
  chunks = []
  destroyed = false
  writableEnded = false
  writable = true
  statusCode = 0
  writeHead(code, headers) {
    this.statusCode = code
    this.headers = headers
    return this
  }
  flushHeaders() {}
  write(data) {
    assert(!this.writableEnded && !this.destroyed, 'write after close')
    this.chunks.push(Buffer.from(data))
    return true
  }
  end(data) {
    if (data) this.write(data)
    this.writableEnded = true
    this.writable = false
    this.emit('close')
  }
  destroy() {
    this.destroyed = true
    this.writable = false
    this.emit('close')
  }
  get output() {
    return Buffer.concat(this.chunks).toString('utf8')
  }
}

function session(t) {
  let time = Date.now()
  const devices = new Map()
  function add(id) {
    const d = { id, expires: time + 86400000, res: new Stream() }
    d.res.events = []
    devices.set(id, d)
    return d
  }
  const [owner, viewer, other] = [0, 1, 2].map(add)
  const sources = []
  const release = Promise.withResolvers()
  const views = createGameViews({
    now: () => time,
    lookup: (id) => devices.get(id),
    emit(res, kind, value) {
      assert.equal(kind, 'view')
      res.events.push(structuredClone(value))
    },
    openSource(config) {
      const rec = { ...config, done: false }
      sources.push(rec)
      // Model an in-flight frame even if the source has noticed the abort.
      return (async function* () {
        try {
          yield frame
          await release.promise
          yield nextFrame
        } finally {
          rec.done = true
        }
      })()
    },
  })
  t.after(async () => {
    for (const d of [owner, viewer, ...devices.values()]) views.disconnect(d)
    release.resolve()
    await tick()
    assert.equal(
      other.res.events.length,
      0,
      'a third profile saw a private view notification',
    )
  })
  function offer() {
    assert.equal(
      views.act(owner, {
        type: 'viewInvite',
        peer: viewer.id,
        game: 'supertuxkart',
      }),
      true,
    )
    const request = viewer.res.events.at(-1)
    assert.equal(request.state, 'offered')
    assert.equal(request.game, 'supertuxkart')
    assert.equal(request.owner, owner.id)
    assert.equal(request.viewer, viewer.id)
    assert(request.id && request.expires > time)
    assert.equal(owner.res.events.at(-1).id, request.id)
    return request
  }
  function accept() {
    const { id } = offer()
    assert.equal(views.act(viewer, { type: 'viewAccept', id }), true)
    const accepted = owner.res.events.at(-1)
    assert.equal(accepted.state, 'accepted')
    assert.equal(accepted.id, id)
    return accepted
  }
  async function start() {
    const { id, expires } = accept()
    const sink = new Stream()
    assert.equal(views.subscribe(viewer, id, sink), true)
    await tick()
    assert.equal(sink.statusCode, 200)
    assert.equal(sources.length, 1)
    assert(sink.output.includes(board), 'synthetic keyframe missing')
    return { sink, id, expires, source: sources[0] }
  }
  return {
    owner,
    viewer,
    other,
    views,
    add,
    offer,
    accept,
    start,
    sources,
    advanceTo: (ms) => {
      time = ms
    },
    release: release.resolve,
  }
}

test('only an accepted invite can open a single viewer channel', async (t) => {
  const { owner, viewer, other, views, offer, sources } = session(t)
  const { id } = offer()
  const accept = { type: 'viewAccept', id },
    stop = { type: 'viewStop', id }
  assert.equal(views.subscribe(viewer, id, new Stream()), false)
  assert.equal(views.act(owner, accept), false)
  assert.equal(views.act(other, accept), false)
  assert.equal(views.act(viewer, accept), true)
  assert.equal(views.act(viewer, accept), false)
  assert.equal(views.act(other, stop), false)
  assert.equal(views.subscribe(other, id, new Stream()), false)
  assert.equal(views.subscribe(owner, id, new Stream()), false)
  assert.equal(sources.length, 0, 'capture began before authorized attachment')
  const sink = new Stream()
  assert.equal(views.subscribe(viewer, id, sink), true)
  assert.equal(views.subscribe(viewer, id, new Stream()), false)
  await tick()
  assert.equal(sources.length, 1)
  const source = sources[0]
  assert.equal(source.id, id)
  assert.equal(source.game, 'supertuxkart')
  assert(sink.output.includes(board))
  assert.equal(views.act(owner, stop), true)
  assert.equal(views.subscribe(viewer, id, new Stream()), false)
})

test('an expired invitation cannot be accepted between timer checks', (t) => {
  const { viewer, views, offer, advanceTo, sources } = session(t)
  const { id, expires } = offer()
  advanceTo(expires + 1)
  assert.equal(views.act(viewer, { type: 'viewAccept', id }), false)
  assert.equal(views.subscribe(viewer, id, new Stream()), false)
  assert.equal(sources.length, 0)
})

test('an expired approval cannot open a source', (t) => {
  const { viewer, views, accept, advanceTo, sources } = session(t)
  const { id, expires } = accept()
  advanceTo(expires + 1)
  assert.equal(views.subscribe(viewer, id, new Stream()), false)
  assert.equal(sources.length, 0)
})

for (const role of ['owner', 'viewer']) {
  test(
    'replacing the ' + role + ' device invalidates an accepted invitation',
    (t) => {
      const s = session(t)
      const { id } = s.accept()
      const fresh = s.add(s[role].id)
      assert.equal(s.views.subscribe(s.viewer, id, new Stream()), false)
      if (role === 'viewer')
        assert.equal(s.views.subscribe(fresh, id, new Stream()), false)
      assert.equal(s.sources.length, 0)
    },
  )
}

for (const reason of [
  'owner stop',
  'viewer stop',
  'owner disconnect',
  'viewer disconnect',
  'response close',
  'expired grant',
  'expired device',
  'replaced device',
]) {
  test(reason + ' cancels capture and prevents a late frame', async (t) => {
    const { views, owner, viewer, add, start, advanceTo, release } = session(t)
    const { id, sink, source, expires } = await start()
    const peer = reason.startsWith('owner') ? owner : viewer
    if (reason.endsWith('stop'))
      assert.equal(views.act(peer, { type: 'viewStop', id }), true)
    else if (reason.endsWith('disconnect')) views.disconnect(peer)
    else if (reason === 'response close') sink.destroy()
    else if (reason === 'expired grant') advanceTo(expires + 1)
    else if (reason === 'expired device') viewer.expires = 0
    else add(viewer.id)
    release()
    await tick()
    assert(!sink.output.includes('"seq":43'), 'delivered after ' + reason)
    assert(source.signal.aborted, 'source still authorized')
    assert(source.done, 'source iterator not disposed')
    assert(sink.destroyed || sink.writableEnded, 'HTTP body still open')
    assert.equal(views.subscribe(viewer, id, new Stream()), false)
  })
}

test('an already closed response never starts a capture', async (t) => {
  const { accept, viewer, views, sources } = session(t)
  const { id } = accept()
  const sink = new Stream()
  sink.destroy()
  assert.equal(views.subscribe(viewer, id, sink), false)
  await tick()
  assert.equal(sources.length, 0)
})

test('revocation during backpressure cancels without waiting for drain', async (t) => {
  const { accept, viewer, owner, views, sources, release } = session(t)
  const { id } = accept()
  const sink = new Stream()
  sink.write = (data) => {
    Stream.prototype.write.call(sink, data)
    return false
  }
  assert.equal(views.subscribe(viewer, id, sink), true)
  await tick()
  assert(sink.output.includes(board))
  assert.equal(sink.listenerCount('drain'), 1)
  assert.equal(views.act(owner, { type: 'viewStop', id }), true)
  assert(sources[0].signal.aborted)
  release()
  await tick()
  assert.equal(sink.listenerCount('drain'), 0)
  assert(sources[0].done)
  assert(!sink.output.includes('"seq":43'))
})

test('reconnect cannot inherit the previous session’s approved channel', (t) => {
  const { accept, viewer, views, sources } = session(t)
  const { id } = accept()
  viewer.res = new Stream()
  viewer.res.events = []
  assert.equal(views.subscribe(viewer, id, new Stream()), false)
  assert.equal(sources.length, 0)
  assert.equal(viewer.res.events.length, 0)
})

test('only the original owner can publish an accepted window after the viewer attaches', async (t) => {
  const { owner, viewer, other, views, add, sources } = session(t)
  assert.equal(
    views.act(owner, { type: 'viewInvite', peer: viewer.id, game: 'window' }),
    true,
  )
  const { id } = viewer.res.events.at(-1)
  assert.equal(views.canPublish(owner, id), false)
  assert.equal(views.act(viewer, { type: 'viewAccept', id }), true)
  assert.equal(views.canPublish(owner, id), false)
  assert.equal(views.subscribe(viewer, id, new Stream()), true)
  await tick()
  assert.equal(sources[0].game, 'window')
  assert.equal(views.canPublish(owner, id), true)
  for (const d of [viewer, other, { ...owner }]) {
    assert.equal(views.canPublish(d, id), false)
  }
  assert.equal(views.canPublish(owner, 'missing'), false)
  const replaced = add(owner.id)
  assert.equal(views.canPublish(replaced, id), false)
  assert.equal(views.canPublish(owner, id), false)
  assert(sources[0].signal.aborted)
})

test('a stopped game cannot publish with its old grant', async (t) => {
  const { views, owner, viewer, start } = session(t)
  const { id } = await start()
  assert.equal(views.canPublish(owner, id), true)
  assert.equal(views.act(viewer, { type: 'viewStop', id }), true)
  assert.equal(views.canPublish(owner, id), false)
})

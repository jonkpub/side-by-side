// Run with Node 22+ from any directory. Uses ephemeral local data and no actual devices.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'

// Change only this child process's wall clock. Leave its cleanup interval on
// real timers so a delayed cleanup cannot make an expired invitation valid.
const clock = `
 const original=Date.now
 let offset=0
 Date.now=()=>original()+offset
 process.on('message',advance=>{offset+=advance;process.send('tick')})
`
const server = spawn(
  process.execPath,
  [
    '--import',
    'data:text/javascript,' + encodeURIComponent(clock),
    'server.mjs',
  ],
  {
    cwd: new URL('../../', import.meta.url),
    env: { PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
  },
)
async function advance(ms) {
  const ack = once(server, 'message')
  server.send(ms)
  await ack
}
const streams = []
try {
  const url = String((await once(server.stdout, 'data'))[0]).trim()
  assert.match(url, /^http:\/\/127\.0\.0\.1:[0-9]+$/)
  async function post(path, body = {}, token, expected = 200, signal) {
    const res = await fetch(url + path, {
      method: 'POST',
      signal,
      headers: {
        Origin: url,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    })
    assert.equal(
      res.status,
      expected,
      path +
        ' ' +
        (body.type || '') +
        ' expected ' +
        expected +
        ', got ' +
        res.status,
    )
    return path === '/stream' ? res : res.json()
  }
  async function profile(id) {
    const { code } = await post('/code', { id })
    const paired = await post('/pair', { code })
    assert.equal(paired.id, id)
    await post('/pair', { code }, null, 403)
    const ctrl = new AbortController()
    streams.push(ctrl)
    const events = []
    const res = await post('/stream', {}, paired.token, 200, ctrl.signal)
    const lines = createInterface({ input: Readable.fromWeb(res.body) })
    lines.on('line', (line) => events.push(JSON.parse(line)))
    lines.on('error', (err) => {
      if (!ctrl.signal.aborted) throw err
    })
    return {
      send: (body, status = 200) => post('/action', body, paired.token, status),
      events,
      async next(kind, accept = () => true) {
        const deadline = Date.now() + 5000
        for (;;) {
          const idx = events.findIndex(
            (e) => e.kind === kind && accept(e.value),
          )
          if (idx >= 0) return events.splice(idx, 1)[0].value
          assert(
            Date.now() < deadline,
            'missing ' + kind + ' for profile ' + id,
          )
          await wait(10)
        }
      },
      stop: () => ctrl.abort(),
    }
  }
  await post('/action', {}, null, 401)
  const [parent, fox, sibling] = await Promise.all([0, 1, 2].map(profile))
  for (const p of [parent, fox, sibling])
    await p.next('roster', (r) => r.slice(0, 3).every((m) => m.online))
  await parent.send({
    type: 'message',
    peer: 1,
    text: 'private-123',
    from: 2,
    id: 2,
  })
  const { message } = await fox.next('message')
  assert.equal(message.from, 0)
  assert.equal(message.text, 'private-123')
  await parent.send({ type: 'invite', peer: 1, game: 'chess' })
  const invite = (await fox.next('room', (r) => r.invite)).invite
  await parent.send({ type: 'join', peer: 1, id: invite.id }, 409)
  await sibling.send({ type: 'join', peer: 0, id: invite.id }, 409)
  await fox.send({ type: 'dismiss', peer: 0, id: invite.id })
  await parent.send({ type: 'invite', peer: 1, game: 'four' })
  await fox.send({ type: 'join', peer: 0, id: invite.id }, 409)
  const play = (await fox.next('room', (r) => r.invite?.game === 'four')).invite
  await fox.send({ type: 'join', peer: 0, id: play.id })
  const { game } = await fox.next('room', (r) => r.game)
  const move = {
    type: 'move',
    peer: 1,
    match: game.match,
    round: game.round,
    moves: 0,
    move: 3,
  }
  await fox.send({ ...move, peer: 0 }, 409)
  await sibling.send(move, 409)
  await parent.send(move)
  await parent.send(move, 409)
  assert.equal(
    (await fox.next('room', (r) => r.game?.moves === 1)).game.board[38],
    1,
  )
  console.log(
    'Identity, code consumption, private chat, invite replay, game membership and stale moves passed.',
  )
  await parent.send({ type: 'call', peer: 1, mode: 'video' })
  const call = (await fox.next('room', (r) => r.call)).call
  assert.equal(call.accepted, false)
  const signal = {
    type: 'signal',
    peer: 1,
    id: call.id,
    signal: { candidate: 'private-signal' },
  }
  await parent.send(signal, 409)
  await sibling.send({ type: 'call', peer: 1, mode: 'audio' }, 409)
  await sibling.send({ type: 'answer', peer: 0, id: call.id }, 409)
  await parent.send({ type: 'answer', peer: 1, id: call.id }, 409)
  await fox.send({ type: 'answer', peer: 0, id: call.id })
  await parent.send(signal)
  await sibling.send(signal, 409)
  assert.deepEqual((await fox.next('signal')).signal, signal.signal)
  await fox.send({ type: 'hang', peer: 0, id: call.id })
  await parent.send(signal, 409)
  await parent.send({ type: 'call', peer: 1, mode: 'audio' })
  const audio = (await fox.next('room', (r) => r.call?.mode === 'audio')).call
  await fox.send({ type: 'answer', peer: 0, id: call.id }, 409)
  await fox.send({ type: 'answer', peer: 0, id: audio.id })
  await parent.next('room', (r) => r.call?.id === audio.id && r.call.accepted)
  await post('/revoke', { id: 1 })
  await fox.next('logout')
  await fox.send({ type: 'message', peer: 0, text: 'revoked' }, 401)
  await parent.send({ ...signal, id: audio.id }, 409)
  await sibling.next(
    'roster',
    (r) => r[0].online && !r[1].online && r[2].online,
  )
  assert(
    !sibling.events.some(
      (e) =>
        e.kind === 'message' ||
        e.kind === 'signal' ||
        e.value?.game ||
        e.value?.invite ||
        e.value?.call,
    ),
  )
  assert(!JSON.stringify(sibling.events).includes('private-'))
  console.log(
    'Call invitation, consent, busy peer, stale reply, revoked profile and third-person isolation passed.',
  )
  const offline = await post('/local', { id: 3 })
  await post(
    '/action',
    { type: 'call', peer: 0, mode: 'video' },
    offline.token,
    409,
  )
  await parent.send({ type: 'call', peer: 2, mode: 'audio' })
  const stale = (await sibling.next('room', (r) => r.call)).call
  await advance(46_000)
  await sibling.send({ type: 'answer', peer: 0, id: stale.id }, 409)
  await parent.send({ type: 'invite', peer: 2, game: 'dots' })
  const expired = (await sibling.next('room', (r) => r.invite)).invite
  await advance(902_000)
  await sibling.send({ type: 'join', peer: 0, id: expired.id }, 409)
  console.log(
    'Offline caller, expired call and expired game invitation refused.',
  )
} finally {
  for (const stream of streams) stream.abort()
  server.kill()
}

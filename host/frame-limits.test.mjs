import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EventEmitter, once } from 'node:events'
import { createGameViews } from './gateway.mjs'
import { MAX_JPEG, MAX_LINE } from './wire.mjs'

const sample = readFileSync(
  new URL('./fixtures/board.json', import.meta.url),
  'utf8',
)
const jpg = Buffer.from(JSON.parse(sample).data_b64, 'base64')
function padded(length) {
  const extra = Buffer.alloc(length - jpg.length)
  return Buffer.concat([jpg.subarray(0, -2), extra, jpg.subarray(-2)]).toString(
    'base64',
  )
}
const frame = (changes = {}) =>
  JSON.stringify({ ...JSON.parse(sample), ...changes }) + '\n'

async function run(parts) {
  const peers = [0, 1].map((id) => ({ id, res: {}, expires: 1_000_000 }))
  const output = []
  const sink = new EventEmitter()
  sink.writeHead = (code, h) => assert.equal(h['Cache-Control'], 'no-store')
  sink.write = (line) => {
    output.push(JSON.parse(line))
    return true
  }
  sink.end = (line) => {
    output.push(JSON.parse(line))
    sink.emit('close')
  }
  const views = createGameViews({
    lookup: (id) => peers[id],
    now: () => 42,
    emit: (res, _, e) => {
      res.event = e
    },
    openSource: async function* () {
      for (const part of parts) yield Buffer.from(part)
    },
  })
  assert(views.act(peers[0], { type: 'viewInvite', peer: 1, game: 'window' }))
  const { id } = peers[1].res.event
  assert(views.act(peers[1], { type: 'viewAccept', id }))
  const end = once(sink, 'close')
  assert(views.subscribe(peers[1], id, sink))
  await end
  return output.map((m) => m.type)
}
test('fragmented bytes preserve 64-bit counters and a terminal message', async () => {
  const line = frame().replace('"seq":42', '"seq":18446744073709551615')
  assert.deepEqual(
    await run([
      line.slice(0, 7),
      line.slice(7, 400),
      line.slice(400) + '{"type":"stream_stop"}\n',
    ]),
    ['stream_frame', 'stream_stop'],
  )
})
test('only bounded complete game JPEG frames are forwarded', async () => {
  for (const part of [
    sample,
    'x'.repeat(MAX_LINE + 1),
    '\n',
    '{"type":"stream_input"}\n',
    frame({ codec: 'h264' }),
    frame({ width: 961 }),
    frame({ height: 541 }),
    frame({ width: 113 }),
    frame({ keyframe: false }),
    frame({ data_b64: padded(MAX_JPEG + 1) }),
    frame({ data_b64: 'ABCD' }),
    frame({ extra: 'unknown' }),
    frame().replace('"seq":42', '"seq":18446744073709551616'),
    frame().replace('"seq":42', '"seq":42,"seq":43'),
  ]) {
    assert.deepEqual(await run([part]), ['stream_unavailable'])
  }
})
test('rate limits, byte limits and replay close instead of forwarding another frame', async () => {
  const data_b64 = padded(MAX_JPEG)
  for (const [parts, n] of [
    [[frame(), frame()], 1],
    [Array.from({ length: 17 }, (_, seq) => frame({ seq })), 16],
    [Array.from({ length: 4 }, (_, seq) => frame({ seq, data_b64 })), 2],
  ]) {
    const output = await run(parts)
    assert.deepEqual(output, [
      ...Array(n).fill('stream_frame'),
      'stream_unavailable',
    ])
  }
})

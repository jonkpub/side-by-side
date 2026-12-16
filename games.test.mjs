import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newGame, play } from './games.mjs'

function playAll(g, moves) {
  if (typeof moves === 'string') moves = moves.split(' ')
  for (const m of moves) assert(play(g, g.turn, m), 'expected legal move ' + m)
  return g
}
test('unknown games, invalid seats, bad moves and out-of-turn requests cannot change a board', () => {
  assert.throws(() => newGame('toString'), RangeError)
  assert.throws(() => newGame('four', 0), RangeError)
  for (const [id, legal] of [
    ['four', 3],
    ['dots', 3],
    ['chess', 'e2e4'],
  ]) {
    const g = newGame(id, 2),
      before = structuredClone(g)
    for (const seat of [1, '2', 0, -2, null, {}, undefined])
      assert(!play(g, seat, legal))
    for (const m of ['', 'e2e5', '0', null, [], {}, -1, 40, NaN, 3.2])
      assert(!play(g, 2, m))
    assert.deepEqual(g, before)
    assert(play(g, 2, legal))
    assert.equal(g.turn, 1)
    assert.equal(g.moves, 1)
  }
})
test('four in a row returns the right winner and rejects post-game moves', () => {
  const g = playAll(newGame('four', 2), [3, 0, 3, 0, 3, 0, 3])
  assert.equal(g.winner, 2)
  assert.equal(g.turn, 0)
  assert.equal(g.line.length, 4)
  assert.equal(g.last, 17)
  for (const n of [0, 1, 2]) assert(!play(g, n, 5))
})
test('dots awards two adjacent boxes for a shared final line and preserves the turn', () => {
  const g = playAll(newGame('dots'), [0, 1, 4, 5, 20, 22, 21])
  assert.equal(g.turn, 1)
  assert.deepEqual(g.boxes.slice(0, 2), [1, 1])
  assert.deepEqual(g.scores, [0, 2, 0])
  assert(!play(g, 1, 21))
  assert.equal(g.moves, 7)
  playAll(
    g,
    g.edges.flatMap((n, i) => (n ? [] : [i])),
  )
  assert.equal(g.moves, 40)
  assert.equal(g.scores[1] + g.scores[2], 16)
  assert.equal(g.turn, 0)
  const [, one, two] = g.scores
  assert.equal(g.winner, one === two ? 0 : one > two ? 1 : 2)
})
test('chess opening position perft', () => {
  const count = (g, depth) => {
    if (depth === 1) return g.legal.length
    let total = 0
    for (const m of g.legal) total += count(playAll({ ...g }, [m]), depth - 1)
    return total
  }
  const g = newGame('chess')
  assert.deepEqual(
    [1, 2, 3, 4].map((n) => count(g, n)),
    [20, 400, 8902, 197281],
  )
})
test('chess king safety, en passant and expiry', () => {
  const g = playAll(newGame('chess'), 'e2e4 a7a6 e4e5 d7d5')
  assert(g.legal.includes('e5d6'))
  const delay = playAll(structuredClone(g), 'b2b3 h7h6')
  assert(!delay.legal.includes('e5d6'))
  playAll(g, 'e5d6')
  assert.equal(g.board[19], 'P')
  assert.equal(g.board[27], '.')
  const pinned = playAll(newGame('chess'), 'e2e4 d7d5 f1b5')
  assert.equal(pinned.check, true)
  assert(!play(pinned, 2, 'a7a6'))
  playAll(pinned, 'c7c6')
  assert.equal(pinned.check, false)
})
test('chess short castle and rights loss after rook returns', () => {
  const g = playAll(newGame('chess'), 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5')
  const back = playAll(structuredClone(g), 'h1g1 a7a6 g1h1 a6a5')
  assert(!back.legal.includes('e1g1'))
  playAll(g, 'e1g1')
  assert.equal(g.board.slice(60).join(''), '.RK.')
  assert.equal(g.rights, 'kq')
})
test('chess promotion requires a choice and rook captured on home square loses castling rights', () => {
  const g = playAll(newGame('chess'), 'a2a4 h7h5 a4a5 h5h4 a5a6 h4h3 a6b7 h3g2')
  assert(!play(g, 1, 'b7a8'))
  for (const choice of ['q', 'r', 'b', 'n']) {
    const copy = playAll(structuredClone(g), ['b7a8' + choice])
    assert.equal(copy.board[0], choice.toUpperCase())
    assert(!copy.rights.includes('q'))
  }
})
test('chess mate, swapped colors, repetition and stalemate', () => {
  const g = playAll(newGame('chess', 2), 'f2f3 e7e5 g2g4 d8h4')
  assert.equal(g.turn, 0)
  assert.equal(g.winner, 1)
  assert.equal(g.reason, 'Checkmate')
  const draw = playAll(
    newGame('chess'),
    'g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8',
  )
  assert.equal(draw.reason, 'Threefold repetition')
  assert.equal(draw.winner, 0)
  assert.equal(draw.turn, 0)
  const stalemate = playAll(
    newGame('chess'),
    'e2e3 a7a5 d1h5 a8a6 h5a5 h7h5 h2h4 a6h6 a5c7 f7f6 c7d7 e8f7 d7b7 d8d3 b7b8 d3h7 b8c8 f7g6 c8e6',
  )
  assert.equal(stalemate.reason, 'Stalemate')
  assert.equal(stalemate.turn, 0)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newGame, play } from './games.mjs'

test('Reversi starts in the center and swaps dark on rematch', () => {
  for (const round of [1, 2]) {
    const g = newGame('reversi', round)
    assert.equal(g.black, round)
    assert.equal(g.turn, round)
    assert.deepEqual(g.legal, [19, 26, 37, 44])
    assert.deepEqual(g.scores, [0, 2, 2])
    const before = structuredClone(g)
    assert(!play(g, 3 - round, 19))
    for (const bad of [null, {}, '19', -1, 64, 19.5, 27, 0])
      assert(!play(g, round, bad))
    assert.deepEqual(g, before)
    assert(play(g, round, 19))
    assert.equal(g.turn, 3 - round)
    assert.deepEqual(g.flipped, [27])
    assert.equal(g.scores[round], 4)
    assert.equal(g.scores[3 - round], 1)
    assert.deepEqual(g.legal, [18, 20, 34])
  }
})
test('Reversi flips along eight directions and ends when neither side can move', () => {
  const game = newGame('reversi')
  game.board.fill(0)
  for (const step of [-9, -8, -7, -1, 1, 7, 8, 9]) {
    game.board[27 + step] = 2
    game.board[27 + step * 2] = 1
  }
  game.scores = [0, 8, 8]
  assert(play(game, 1, 27))
  assert.equal(game.flipped.length, 8)
  assert.equal(game.turn, 0)
  assert.equal(game.winner, 1)
  assert.deepEqual(game.scores, [0, 17, 0])
  assert.deepEqual(game.legal, [])
  assert(!play(game, 1, 0))
})
test('Reversi never wraps around from the last column to the first', () => {
  const g = newGame('reversi')
  g.board.fill(0)
  g.board[8] = 2
  g.board[9] = 1
  assert(!play(g, 1, 7))
})
test('Reversi auto-passes, counts every disc and finishes even after passes', () => {
  const g = newGame('reversi')
  const passes = []
  while (g.turn) {
    const seat = g.turn
    assert(g.moves < 60)
    assert(play(g, seat, g.legal[0]))
    if (g.pass) {
      assert.equal(g.pass, 3 - seat)
      assert.equal(g.turn, seat)
      passes.push(g.moves)
    }
    for (const n of [1, 2])
      assert.equal(g.scores[n], g.board.filter((d) => d === n).length)
  }
  assert.deepEqual(passes, [18, 19, 20, 47])
  assert.equal(g.moves, 60)
  assert.deepEqual(g.scores, [0, 19, 45])
  assert.equal(g.winner, 2)
})
test('Reversi split final board is a draw', () => {
  const g = newGame('reversi')
  g.board = Array(64).fill(2)
  g.board[0] = 0
  for (let i = 2; i <= 31; i++) g.board[i] = 1
  g.scores = [0, 30, 33]
  assert(play(g, 1, 0))
  assert.equal(g.turn, 0)
  assert.equal(g.winner, 0)
  assert.deepEqual(g.scores, [0, 32, 32])
})

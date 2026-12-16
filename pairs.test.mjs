import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newGame, play } from './games.mjs'

test('Pairs keeps all hidden faces out of shared state and rejects invalid flips', () => {
  const g = newGame('pairs', 2)
  assert.deepEqual(JSON.parse(JSON.stringify(g)), {
    id: 'pairs',
    round: 2,
    turn: 2,
    moves: 0,
    winner: 0,
    last: null,
    board: Array(16).fill(null),
    matches: 0,
    attempts: 0,
    open: null,
    peek: [],
  })
  const before = structuredClone(g)
  for (const v of [null, '0', {}, -1, 2.5, 16, [0]]) assert(!play(g, 2, v))
  assert(!play(g, 1, 0))
  assert.deepEqual(g, before)
  assert(!play(before, 2, 0), 'public state cannot reconstruct a hidden deck')
  assert(play(g, 2, 0))
  assert(!play(g, 2, 0))
  assert.equal(g.turn, 2)
  assert.equal(g.open, 0)
  assert.equal(g.attempts, 0)
  assert.equal(g.board.filter((n) => n !== null).length, 1)
})
test('Pairs allows the next player to pick either missed card again', () => {
  // A shuffled deck can occasionally be eight immediate matches. Start
  // another round in that case so this assertion always exercises a miss.
  let g
  do {
    g = newGame('pairs')
    for (let i = 0; i < 16 && !g.peek.length; i += 2) {
      assert(play(g, g.turn, i))
      assert(play(g, g.turn, i + 1))
    }
  } while (!g.peek.length)
  checkMiss(g)
  function checkMiss(game) {
    const [a, b] = game.peek,
      seat = game.turn,
      values = game.board.slice()
    assert.notEqual(values[a], values[b])
    assert(!play(game, 3 - seat, b))
    assert.deepEqual(game.board, values)
    assert(play(game, seat, b))
    assert.equal(game.board[a], null)
    assert.equal(game.board[b], values[b])
    assert(!play(game, seat, b))
    assert(play(game, seat, a))
    assert.equal(game.board[a], values[a])
    assert.equal(game.turn, 3 - seat)
  }
})
test('Pairs is cooperative, alternates turns and completes with eight distinct pairs', () => {
  for (let round = 1; round <= 16; round++) {
    const g = newGame('pairs', round)
    const memory = Array.from({ length: 8 }, () => [])
    for (let i = 0; i < 16; i++) {
      const seat = g.turn
      assert(play(g, seat, i))
      assert(g.board[i] >= 0 && g.board[i] < 8)
      memory[g.board[i]].push(i)
      assert.equal(g.attempts, Math.floor((i + 1) / 2))
      if (!g.turn) break
      assert.equal(g.turn, i % 2 ? 3 - seat : seat)
    }
    for (const pair of memory) {
      assert.equal(pair.length, 2)
      const [first, second] = pair
      if (g.board[first] !== null && !g.peek.includes(first)) {
        assert(!play(g, g.turn, first))
        continue
      }
      const prior = g.matches
      assert(play(g, g.turn, first))
      assert(play(g, g.turn, second))
      assert.equal(g.matches, prior + 1)
      assert.equal(g.board[first], g.board[second])
      assert(!play(g, g.turn, first))
    }
    assert.equal(g.matches, 8)
    assert.equal(g.turn, 0)
    assert.equal(g.winner, 0)
    assert.equal(g.moves, g.attempts * 2)
    assert(!play(g, 1, 0))
    assert(!play(g, 2, 0))
  }
})

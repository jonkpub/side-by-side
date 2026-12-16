import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blank, move } from './game.mjs'
for (const [name, cols] of Object.entries({
  horizontal: [0, 0, 1, 1, 2, 2, 3],
  vertical: [3, 0, 3, 1, 3, 1, 3],
  diagonal: [0, 1, 1, 2, 4, 2, 2, 3, 4, 3, 5, 3, 3],
  mirror: [6, 5, 5, 4, 2, 4, 4, 3, 2, 3, 1, 3, 3],
})) {
  test(name, () => {
    const state = blank()
    for (const c of cols) assert(move(state, state.turn, c))
    assert.equal(state.line.length, 4)
    assert.equal(state.turn, 0)
    assert.equal(move(state, 2, 4), false)
  })
}
test('turns and full columns', () => {
  const state = blank()
  assert(!move(state, 2, 0))
  for (const c of [-1, 7, 0.5, '0', null]) assert(!move(state, 1, c))
  for (let i = 0; i < 6; i++) assert(move(state, state.turn, 0))
  assert(!move(state, 1, 0))
  assert.equal(state.moves, 6)
  assert.equal(blank(2).turn, 2)
})

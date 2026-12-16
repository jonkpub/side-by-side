export const blank = (round = 1) => ({
  round,
  board: Array(42).fill(0),
  turn: round % 2 ? 1 : 2,
  line: [],
  moves: 0,
})
export function move(game, seat, column) {
  if (
    !game.turn ||
    game.turn !== seat ||
    !Number.isInteger(column) ||
    column < 0 ||
    column > 6 ||
    game.board[column]
  )
    return false
  let i = column
  while (i < 35 && !game.board[i + 7]) i += 7
  game.board[i] = seat
  game.moves++
  for (const [x, y] of [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ]) {
    const line = [i]
    for (const direction of [-1, 1]) {
      let c = i % 7,
        r = Math.floor(i / 7)
      while (true) {
        c += x * direction
        r += y * direction
        if (c < 0 || c > 6 || r < 0 || r > 5 || game.board[r * 7 + c] !== seat)
          break
        line.push(r * 7 + c)
      }
    }
    if (line.length >= 4) {
      game.line = line
      break
    }
  }
  game.turn = game.line.length || game.moves === 42 ? 0 : 3 - seat
  return true
}

import { randomInt } from 'node:crypto'
import { blank, move as drop } from './game.mjs'

// The actual deck never leaves the game server. A room may be serialized
// directly without disclosing the location of any face-down tile.
const decks = new WeakMap()
function shuffledPairs() {
  const deck = Array.from({ length: 16 }, (_, i) => i % 8)
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    const swap = deck[i]
    deck[i] = deck[j]
    deck[j] = swap
  }
  return deck
}

// Move formats: column (four), edge (dots), cell (pairs or reversi), UCI string (chess).
// Never accept a client-provided board, score, turn, or list of legal moves.
export function newGame(id, round = 1) {
  if (!Number.isSafeInteger(round) || round < 1)
    throw new RangeError('Invalid round')
  const base = {
    id,
    round,
    moves: 0,
    turn: round % 2 ? 1 : 2,
    winner: 0,
    last: null,
  }
  switch (id) {
    case 'four':
      return { ...base, ...blank(round) }
    case 'dots':
      return {
        ...base,
        edges: Array(40).fill(0),
        boxes: Array(16).fill(0),
        scores: [0, 0, 0],
      }
    case 'pairs': {
      const g = {
        ...base,
        board: Array(16).fill(null),
        matches: 0,
        attempts: 0,
        open: null,
        peek: [],
      }
      decks.set(g, shuffledPairs())
      return g
    }
    case 'reversi': {
      const board = Array(64).fill(0),
        black = base.turn
      board[27] = board[36] = 3 - black
      board[28] = board[35] = black
      return {
        ...base,
        board,
        black,
        legal: placements(board, black),
        scores: [0, 2, 2],
        pass: 0,
        flipped: [],
      }
    }
    case 'chess': {
      const game = {
        ...base,
        white: base.turn,
        board: [
          ...'rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR',
        ],
        rights: 'KQkq',
        ep: -1,
        quiet: 0,
        reason: '',
      }
      evaluate(game, true)
      return game
    }
    default:
      throw new RangeError('Unknown game')
  }
}

export function play(game, seat, move) {
  if ((seat !== 1 && seat !== 2) || seat !== game.turn) return false
  switch (game.id) {
    case 'four':
      if (!drop(game, seat, move)) return false
      game.last = game.board.findIndex(
        (disc, i) => i % 7 === move && disc !== 0,
      )
      if (game.line.length) game.winner = seat
      break
    case 'dots':
      if (!Number.isInteger(move) || move < 0 || move >= 40 || game.edges[move])
        return false
      game.edges[move] = seat
      game.last = move
      game.moves++
      let completed = 0
      // Horizontal edges first (5 rows of 4), then vertical (4 rows of 5).
      for (let i = 0; i < 16; i++) {
        const left = 20 + i + Math.floor(i / 4)
        if (
          !game.boxes[i] &&
          [i, i + 4, left, left + 1].every((n) => game.edges[n])
        ) {
          game.boxes[i] = seat
          game.scores[seat]++
          completed++
        }
      }
      if (game.moves === 40) {
        const [, one, two] = game.scores
        game.winner = one === two ? 0 : one > two ? 1 : 2
        game.turn = 0
      } else if (!completed) game.turn = 3 - seat
      break
    case 'pairs': {
      const deck = decks.get(game)
      if (!deck || !Number.isInteger(move) || move < 0 || move >= 16)
        return false
      if (game.board[move] !== null && !game.peek.includes(move)) return false
      // Give both players as long as they want to remember an unmatched
      // pair. The next player may pick either tile again as their first move.
      for (const index of game.peek) game.board[index] = null
      game.peek = []
      game.moves++
      game.last = move
      game.board[move] = deck[move]
      if (game.open === null) game.open = move
      else {
        game.attempts++
        if (game.board[game.open] === deck[move]) game.matches++
        else game.peek = [game.open, move]
        game.open = null
        game.turn = game.matches === 8 ? 0 : 3 - seat
        if (!game.turn) decks.delete(game)
      }
      break
    }
    case 'reversi': {
      if (!Number.isInteger(move) || move < 0 || move > 63 || game.board[move])
        return false
      const flipped = captures(game.board, seat, move)
      if (!flipped.length) return false
      game.flipped = flipped
      game.last = move
      game.moves++
      game.board[move] = seat
      for (const i of flipped) game.board[i] = seat
      const other = 3 - seat
      game.scores[seat] += 1 + flipped.length
      game.scores[other] -= flipped.length
      game.pass = 0
      game.turn = other
      game.legal = placements(game.board, other)
      if (!game.legal.length) {
        game.legal = placements(game.board, seat)
        if (game.legal.length) {
          game.turn = seat
          game.pass = other
        } else {
          game.turn = 0
          const [, one, two] = game.scores
          game.winner = one === two ? 0 : one > two ? 1 : 2
        }
      }
      break
    }
    case 'chess': {
      if (typeof move !== 'string' || !game.legal.includes(move)) return false
      const from = square(move),
        to = square(move.slice(2))
      const reset =
        game.board[from].toLowerCase() === 'p' || game.board[to] !== '.'
      Object.assign(game, relocate(game, from, to, move[4]))
      game.last = move
      game.moves++
      game.turn = 3 - seat
      game.quiet = reset ? 0 : game.quiet + 1
      evaluate(game, reset)
      break
    }
    default:
      return false
  }
  return true
}

// Board starts at a8. Uppercase pieces are white. Empty squares use a dot.
const files = 'abcdefgh',
  name = (i) => files[i % 8] + (8 - (i >> 3))
const square = (s) => files.indexOf(s[0]) + 8 * (8 - Number(s[1]))
const piece = (kind, white) => (white ? kind.toUpperCase() : kind)
const owns = (p, white) => p !== '.' && p === piece(p.toLowerCase(), white)
const orth = [
    [0, -1],
    [0, 1],
    [1, 0],
    [-1, 0],
  ],
  diag = [
    [1, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
  ]
const rays = [...orth, ...diag],
  jumps = [
    [1, 2],
    [2, 1],
    [1, -2],
    [2, -1],
    [-1, 2],
    [-2, 1],
    [-1, -2],
    [-2, -1],
  ]
const at = (x, y) => (x < 0 || x > 7 || y < 0 || y > 7 ? -1 : x + 8 * y)

// Reversi shares the eight board directions with chess. A line counts only
// when the landing disc and an existing friendly disc enclose the entire run.
function captures(board, seat, cell) {
  const result = []
  for (const [dx, dy] of rays) {
    const run = []
    let x = (cell % 8) + dx,
      y = (cell >> 3) + dy,
      i = at(x, y)
    while (i !== -1 && board[i] === 3 - seat) {
      run.push(i)
      x += dx
      y += dy
      i = at(x, y)
    }
    if (i !== -1 && board[i] === seat) result.push(...run)
  }
  return result
}
function placements(board, seat) {
  const result = []
  for (let i = 0; i < 64; i++)
    if (!board[i] && captures(board, seat, i).length) result.push(i)
  return result
}

// True if the other side attacks a given square, including pinned defenders.
function threatened(board, index, white) {
  const x = index % 8,
    y = index >> 3
  for (const [a, b] of jumps)
    if (board[at(x + a, y + b)] === piece('n', !white)) return true
  for (const [a, b] of rays) {
    for (let t = 1; t < 8; t++) {
      const p = board[at(x + a * t, y + b * t)]
      if (!p) break
      if (p === '.') continue
      if (owns(p, !white)) {
        const k = p.toLowerCase()
        if (
          k === 'q' ||
          k === (a && b ? 'b' : 'r') ||
          (t === 1 && (k === 'k' || (a && b === (white ? -1 : 1) && k === 'p')))
        )
          return true
      }
      break
    }
  }
  return false
}

const homes = { 0: 'q', 7: 'k', 56: 'Q', 63: 'K' }
function relocate(g, from, to, promotion) {
  const board = g.board.slice(),
    p = board[from],
    k = p.toLowerCase(),
    white = p === p.toUpperCase()
  let rights = g.rights,
    ep = -1
  board[from] = '.'
  if (k === 'p') {
    if (to === g.ep) board[to + (white ? 8 : -8)] = '.'
    if (Math.abs(from - to) === 16) ep = (from + to) / 2
  }
  if (k === 'k') {
    rights = rights.replace(white ? /[KQ]/g : /[kq]/g, '')
    if (Math.abs(from - to) === 2) {
      const rook = from + (to > from ? 3 : -4)
      board[(from + to) / 2] = board[rook]
      board[rook] = '.'
    }
  }
  for (const i of [from, to])
    if (homes[i]) rights = rights.replace(homes[i], '')
  board[to] = promotion ? piece(promotion, white) : p
  return { board, rights, ep }
}

// Generate candidates, then simulate to reject pins, discovered checks and
// illegal en passant. Castling also checks its initial and transit squares.
function legalMoves(g, white, check) {
  const out = [],
    board = g.board
  for (let from = 0; from < 64; from++) {
    if (!owns(board[from], white)) continue
    const k = board[from].toLowerCase(),
      x = from % 8,
      y = from >> 3
    const add = (to) => {
      const next = relocate(g, from, to).board
      if (threatened(next, next.indexOf(piece('k', white)), white)) return
      const move = name(from) + name(to)
      if (k === 'p' && (to < 8 || to >= 56))
        for (const p of 'qrbn') out.push(move + p)
      else out.push(move)
    }
    if (k === 'p') {
      const step = white ? -1 : 1,
        forward = at(x, y + step)
      if (board[forward] === '.') {
        add(forward)
        if (y === (white ? 6 : 1) && board[at(x, y + step * 2)] === '.')
          add(at(x, y + step * 2))
      }
      for (const a of [-1, 1]) {
        const to = at(x + a, y + step)
        if (to >= 0 && (owns(board[to], !white) || to === g.ep)) add(to)
      }
      continue
    }
    const dirs = k === 'n' ? jumps : k === 'r' ? orth : k === 'b' ? diag : rays
    for (const [a, b] of dirs) {
      for (let t = 1; t < 8; t++) {
        const to = at(x + t * a, y + t * b)
        if (to === -1 || owns(board[to], white)) break
        add(to)
        if (board[to] !== '.' || k === 'n' || k === 'k') break
      }
    }
    if (k === 'k' && !check && from === (white ? 60 : 4)) {
      for (const a of [-1, 1]) {
        if (!g.rights.includes(piece(a < 0 ? 'q' : 'k', white))) continue
        if (board[from + (a < 0 ? -4 : 3)] !== piece('r', white)) continue
        if (
          board[from + a] !== '.' ||
          board[from + 2 * a] !== '.' ||
          (a < 0 && board[from - 3] !== '.')
        )
          continue
        if (!threatened(board, from + a, white)) add(from + 2 * a)
      }
    }
  }
  return out
}

function insufficient(board) {
  const minor = []
  for (let i = 0; i < 64; i++) {
    const kind = board[i].toLowerCase()
    if ('qrp'.includes(kind)) return false
    if (kind === 'n') minor.push('n')
    if (kind === 'b') minor.push((i + (i >> 3)) % 2)
  }
  return (
    minor.length <= 1 || (!minor.includes('n') && new Set(minor).size === 1)
  )
}

// Server memory only. A pawn move or capture precludes earlier repetitions.
// Family rules adjudicate claimable draws automatically.
const histories = new WeakMap()
function evaluate(g, reset) {
  const white = g.turn === g.white
  g.check = threatened(g.board, g.board.indexOf(piece('k', white)), white)
  g.legal = legalMoves(g, white, g.check)
  const ep =
    g.ep !== -1 &&
    g.legal.some(
      (m) =>
        square(m.slice(2)) === g.ep && g.board[square(m)].toLowerCase() === 'p',
    )
  const key = [g.board.join(''), g.turn, g.rights, ep ? g.ep : -1].join('/')
  if (reset || !histories.has(g)) histories.set(g, new Map())
  const counts = histories.get(g)
  counts.set(key, 1 + (counts.get(key) || 0))
  if (!g.legal.length) {
    g.reason = g.check ? 'Checkmate' : 'Stalemate'
    if (g.check) g.winner = 3 - g.turn
  } else if (insufficient(g.board)) g.reason = 'Insufficient material'
  else if (counts.get(key) >= 3) g.reason = 'Threefold repetition'
  else if (g.quiet >= 100)
    g.reason = 'Fifty moves without a pawn move or capture'
  if (g.reason) {
    g.turn = 0
    g.legal = []
  }
}

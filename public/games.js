// The host owns sessions, invites, turn labels and network requests. The board
// keeps only transient selection state. Chat updates must not interrupt a move.
const mounted = new WeakMap()
function node(tag, classes, parent) {
  const el = document.createElement(tag)
  el.className = classes
  parent.append(el)
  return el
}
function button(parent, label, classes, click) {
  const el = node('button', classes, parent)
  el.type = 'button'
  el.setAttribute('aria-label', label)
  el.onclick = click
  return el
}
function owner(n, seat) {
  return n === seat ? 'yours' : 'theirs'
}
export function renderGame(container, game, seat, sendMove) {
  const previous = mounted.get(container)
  if (!game) {
    container.replaceChildren()
    mounted.delete(container)
    return
  }
  const key = JSON.stringify([
    game.id,
    game.round,
    game.moves,
    game.turn,
    seat,
    game.board,
    game.edges,
    game.rights,
    game.ep,
    game.last,
  ])
  if (previous?.key === key && previous.el.parentElement === container) {
    previous.send = sendMove
    return
  }
  const lastFocus = container.contains(document.activeElement)
    ? document.activeElement.dataset.square
    : null
  container.replaceChildren()
  const el = node('div', 'sbs-field', container)
  const state = { key, el, send: sendMove }
  mounted.set(container, state)
  const send = (move) => {
    if (game.turn === seat && mounted.get(container) === state) state.send(move)
  }
  if (game.id === 'four') four(el, game, seat, send)
  if (game.id === 'dots') dots(el, game, seat, send)
  if (game.id === 'chess') chess(el, game, seat, send)
  if (game.id === 'reversi') reversi(el, game, seat, send)
  if (game.id === 'pairs') pairs(el, game, seat, send)
  if (lastFocus)
    el.querySelector('[data-square="' + lastFocus + '"]')?.focus({
      preventScroll: true,
    })
}

function four(el, g, seat, send) {
  const board = node('div', 'sbs-four', el)
  board.setAttribute('role', 'group')
  board.setAttribute('aria-label', 'Four in a row')
  for (let col = 0; col < 7; col++) {
    const btn = button(board, '', 'sbs-column', () => send(col))
    btn.disabled = g.turn !== seat || !!g.board[col]
    const stack = []
    for (let row = 0; row < 6; row++) {
      const index = col + 7 * row
      const n = g.board[index]
      const disc = node('span', 'sbs-disc sbs-owner' + n, btn)
      if (n) stack.unshift(owner(n, seat))
      if (g.line.includes(index)) disc.classList.add('sbs-win')
      else if (index === g.last) disc.classList.add('sbs-recent')
    }
    btn.setAttribute(
      'aria-label',
      'Column ' +
        (col + 1) +
        ', ' +
        (stack.length ? 'bottom up, ' + stack.join(', ') : 'empty'),
    )
  }
}

function dots(el, g, seat, send) {
  const board = node('div', 'sbs-dots', el)
  board.setAttribute('role', 'group')
  board.setAttribute(
    'aria-label',
    'Dots and boxes. Join dots to complete a box and go again.',
  )
  for (let y = 0; y < 9; y++)
    for (let x = 0; x < 9; x++) {
      if (y % 2 === 0 && x % 2 === 0) {
        node('span', 'sbs-point', board)
      } else if (y % 2 && x % 2) {
        const n = g.boxes[4 * (y >> 1) + (x >> 1)]
        const box = node('span', 'sbs-box sbs-owner' + n, board)
        if (n) box.setAttribute('aria-label', 'Box ' + owner(n, seat))
      } else {
        const vertical = !!(y % 2)
        const i = vertical
          ? 20 + 5 * (y >> 1) + (x >> 1)
          : 4 * (y >> 1) + (x >> 1)
        const n = g.edges[i]
        const label =
          (vertical ? 'Vertical' : 'Horizontal') +
          ' line, row ' +
          ((y >> 1) + 1) +
          ', column ' +
          ((x >> 1) + 1) +
          (n ? ', ' + owner(n, seat) : '')
        const edge = button(
          board,
          label,
          'sbs-edge sbs-owner' + n + (vertical ? ' sbs-vertical' : ''),
          () => send(i),
        )
        edge.dataset.edge = i
        edge.disabled = g.turn !== seat || !!n
        if (i === g.last) edge.classList.add('sbs-last-edge')
      }
    }
}

function reversi(el, g, seat, send) {
  const board = node('div', 'sbs-reversi', el)
  board.setAttribute('role', 'group')
  const color = (n) => (n === g.black ? 'dark' : 'light')
  board.setAttribute(
    'aria-label',
    'Reversi. You play ' +
      color(seat) +
      '. Pick a ring to flip the discs in between.',
  )
  const targets = g.turn === seat ? g.legal : []
  for (let i = 0; i < 64; i++) {
    const n = g.board[i],
      legal = targets.includes(i)
    const square = 'ABCDEFGH'[i % 8] + (1 + (i >> 3))
    const label = n
      ? color(n) + ' disc, ' + owner(n, seat)
      : legal
        ? 'play ' + color(seat) + ' here'
        : 'empty'
    const tile = button(board, square + ', ' + label, 'sbs-pool', () => send(i))
    tile.dataset.cell = i
    tile.disabled = !legal
    if (n) {
      const disc = node('span', 'sbs-stone sbs-' + color(n), tile)
      if (i === g.last) disc.classList.add('sbs-placed')
      if (g.flipped.includes(i)) disc.classList.add('sbs-flip')
    } else if (legal) {
      node('span', 'sbs-ring sbs-' + color(seat), tile)
      tile.onkeydown = (e) => {
        const step = {
          ArrowLeft: -1,
          ArrowRight: 1,
          ArrowDown: 1,
          ArrowUp: -1,
        }[e.key]
        if (!step) return
        e.preventDefault()
        const next =
          targets[(targets.indexOf(i) + step + targets.length) % targets.length]
        board.children[next].focus({ preventScroll: true })
      }
    }
  }
}

// Original silhouettes in a 48-unit grid keep both sets legible on a phone.
const shapes = {
  p: ['M13 37Q20 32 20 24A8 8 0 1 1 28 24Q28 32 35 37Z', 'M18 26H30'],
  n: [
    'M11 37C12 29 24 29 23 19L14 25L7 20L16 9L16 4L23 8Q38 7 36 37Z',
    'M29 14Q34 20 31 31M17 15L18 14M10 20L12 19',
  ],
  r: [
    'M12 37L15 30L15 19L10 15V6H17V11H21V6H27V11H31V6H38V15L33 19V30L36 37Z',
    'M15 19H33M15 30H33',
  ],
  b: [
    'M11 37Q20 34 19 28C5 19 21 11 24 6C27 11 43 19 29 28Q28 34 37 37Z',
    'M29 13L23 20M16 28H32M19 23H29',
  ],
  k: [
    'M12 37L15 28C-2 12 18 9 24 21C30 9 50 12 33 28L36 37Z M24 5V20M19 10H29',
    'M15 28H33M16 32H32',
  ],
  q: [
    'M12 37L14 29L6 12L17 21L24 7L31 21L42 12L34 29L36 37Z M4 11A2 2 0 1 1 8 11A2 2 0 1 1 4 11M22 6A2 2 0 1 1 26 6A2 2 0 1 1 22 6M40 11A2 2 0 1 1 44 11A2 2 0 1 1 40 11',
    'M14 29H34M16 33H32',
  ],
}
const names = {
  p: 'pawn',
  n: 'knight',
  r: 'rook',
  k: 'king',
  q: 'queen',
  b: 'bishop',
}
function piece(p) {
  const [shape, detail] = shapes[p.toLowerCase()]
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 48 48')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', p === p.toUpperCase() ? 'sbs-ivory' : 'sbs-ink')
  for (const [i, d] of [
    shape,
    'M12 37H36Q39 37 39 42H9Q9 37 12 37Z',
    detail,
  ].entries()) {
    const path = document.createElementNS(svg.namespaceURI, 'path')
    path.setAttribute('d', d)
    if (i === 2) path.setAttribute('class', 'sbs-detail')
    svg.append(path)
  }
  return svg
}

function chess(el, g, seat, send) {
  const board = node('div', 'sbs-chess', el)
  board.setAttribute('role', 'group')
  board.setAttribute(
    'aria-label',
    'Chess. Select a piece, then a highlighted square.',
  )
  const white = g.white === seat
  const choices = new Map(),
    cells = new Map()
  const playable = g.turn === seat
  const home = white ? 'e2' : 'e7'
  let selected = null
  for (const move of playable ? g.legal : []) {
    const from = move.slice(0, 2)
    if (!choices.has(from)) choices.set(from, new Set())
    choices.get(from).add(move.slice(2, 4))
  }
  function select(square) {
    selected = square
    for (const [s, cell] of cells) {
      const target = choices.get(selected)?.has(s) ?? false
      cell.classList.toggle('sbs-target', target)
      cell.classList.toggle('sbs-selected', s === selected)
      cell.setAttribute('aria-pressed', String(s === selected))
      cell.setAttribute(
        'aria-label',
        cell.dataset.label + (target ? ', move here' : ''),
      )
      cell.setAttribute('aria-disabled', String(!choices.has(s) && !target))
    }
  }
  function choose(square) {
    if (choices.get(selected)?.has(square)) {
      const move = selected + square
      if (g.legal.includes(move)) send(move)
      else promote(move)
    } else select(selected !== square && choices.has(square) ? square : null)
  }
  function promote(move) {
    const overlay = node('div', 'sbs-promote', el)
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('aria-label', 'Choose a new piece')
    board.inert = true
    function close() {
      overlay.remove()
      board.inert = false
      cells.get(selected)?.focus({ preventScroll: true })
    }
    const panel = node('div', 'sbs-picks', overlay)
    node('strong', '', panel).textContent = 'Choose a new piece'
    for (const k of 'qrbn') {
      const pick = button(panel, 'Promote to ' + names[k], '', () => {
        close()
        send(move + k)
      })
      pick.append(piece(white ? k.toUpperCase() : k))
    }
    button(panel, 'Cancel', 'sbs-cancel', close).textContent = 'Cancel'
    overlay.onkeydown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        close()
      }
    }
    panel.querySelector('button').focus({ preventScroll: true })
  }
  for (let n = 0; n < 64; n++) {
    const i = white ? n : 63 - n,
      x = i % 8,
      y = i >> 3
    const square = 'abcdefgh'[x] + (8 - y),
      p = g.board[i]
    const label =
      square +
      ', ' +
      (p === '.'
        ? 'empty'
        : (p === p.toUpperCase() ? 'white ' : 'black ') +
          names[p.toLowerCase()])
    const cell = button(
      board,
      label,
      'sbs-tile ' + ((x + y) % 2 ? 'sbs-sea' : 'sbs-foam'),
      () => choose(square),
    )
    cell.dataset.square = square
    cell.dataset.label = label
    cell.tabIndex = square === home ? 0 : -1
    if (n >= 56) cell.dataset.file = square[0]
    if (n % 8 === 0) cell.dataset.rank = square[1]
    if (p !== '.') cell.append(piece(p))
    if (g.last?.slice(0, 2) === square || g.last?.slice(2, 4) === square)
      cell.classList.add('sbs-last')
    if (g.check && p === (g.moves % 2 ? 'k' : 'K'))
      cell.classList.add('sbs-check')
    cells.set(square, cell)
    cell.onfocus = () => {
      for (const c of cells.values()) c.tabIndex = c === cell ? 0 : -1
    }
    cell.onkeydown = (e) => {
      if (e.key === 'Escape' && selected) {
        select(null)
        e.stopPropagation()
        return
      }
      const delta = { ArrowDown: 8, ArrowUp: -8, ArrowLeft: -1, ArrowRight: 1 }[
        e.key
      ]
      if (delta) {
        e.preventDefault()
        if ((delta === 1 && n % 8 === 7) || (delta === -1 && n % 8 === 0))
          return
        board.children[n + delta]?.focus({ preventScroll: true })
      }
    }
  }
  select(null)
}

// Eight original animal portraits. Only fixed drawing commands enter the
// SVGs. Face-down cards all use the same paw, regardless of deck position.
const animalNames = [
  'fox',
  'panda',
  'rabbit',
  'frog',
  'penguin',
  'lion',
  'kitten',
  'koala',
]
const portraitArt = (() => {
  const ink = '#153146',
    milk = '#fff9e8',
    blush = '#fa9a98',
    gold = '#ffbc47'
  const svg = (art) =>
    '<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">' +
    art +
    '</svg>'
  const oval = (x, y, w, h, c) =>
    '<ellipse cx="' +
    x +
    '" cy="' +
    y +
    '" rx="' +
    w +
    '" ry="' +
    h +
    '" fill="' +
    c +
    '"/>'
  const shape = (c, d) => '<path fill="' + c + '" d="' + d + '"/>'
  const line = (d, c = ink, w = 3) =>
    '<path stroke="' +
    c +
    '" stroke-width="' +
    w +
    '" stroke-linecap="round" d="' +
    d +
    '"/>'
  const mirrored = (art) =>
    art + '<g transform="translate(100 0) scale(-1 1)">' + art + '</g>'
  const eyes = (x = 35, y = 54) =>
    mirrored(
      oval(x, y, 4.3, 5.2, ink) + oval(x - 1, y - 1.7, 1.3, 1.5, 'white'),
    )
  const cheeks = mirrored(oval(24, 63, 6, 3.6, blush))
  const nose =
    shape(ink, 'M44 61Q50 58 56 61Q56 65 50 67Q44 65 44 61Z') +
    line('M50 66Q45 74 40 69M50 66Q55 74 60 69', ink, 2.6)
  const tufted = (c, inside) =>
    mirrored(
      shape(c, 'M15 42Q8 16 12 11Q16 6 38 28Z') +
        shape(inside, 'M20 38L17 20L33 32Z'),
    )
  const face = (color, y = 55) => oval(50, y, 39, 32, color)
  const fox =
    tufted('#ef702d', ink) +
    face('#ff8b41') +
    shape(milk, 'M11 53Q32 45 50 65Q68 45 89 53Q88 77 50 89Q12 77 11 53Z') +
    eyes(34, 50) +
    nose
  const panda =
    mirrored(oval(20, 25, 14, 15, ink)) +
    face('#fff') +
    mirrored(oval(30, 53, 12, 14, ink) + oval(32, 50, 2.8, 3.3, 'white')) +
    nose
  const rabbit =
    mirrored(oval(33, 30, 11, 29, '#fff') + oval(33, 29, 6, 21, '#f5a3b9')) +
    face('#fff', 61) +
    eyes(35, 57) +
    cheeks +
    oval(50, 66, 4.5, 3, blush) +
    line('M45 73Q50 77 55 73')
  const frog =
    mirrored(oval(27, 33, 17, 18, '#60c16a')) +
    face('#70d873') +
    mirrored(oval(27, 34, 11, 12, 'white')) +
    eyes(27, 34) +
    cheeks +
    shape('#fff3bf', 'M21 76Q50 52 79 76Q50 98 21 76Z') +
    line('M36 55Q50 69 64 55')
  const penguin =
    oval(50, 52, 38, 41, '#22517b') +
    shape(milk, 'M50 40C21 12 2 86 50 87C98 86 79 12 50 40Z') +
    eyes(35, 52) +
    cheeks +
    shape('#ff9d38', 'M39 61Q50 52 61 61Q50 75 39 61Z')
  const mane = Array.from({ length: 12 }, (_, i) =>
    oval(
      50 + 32 * Math.cos((i * Math.PI) / 6),
      50 + 32 * Math.sin((i * Math.PI) / 6),
      14,
      15,
      '#e86438',
    ),
  ).join('')
  const lion =
    mane +
    mirrored(oval(23, 31, 10, 11, gold)) +
    oval(50, 51, 33, 33, gold) +
    oval(50, 65, 17, 13, milk) +
    eyes(36, 49) +
    nose
  const kitten =
    tufted('#bc90e7', blush) +
    face('#c59eee') +
    shape(
      '#916abc',
      'M36 25L42 39L46 23L50 42L55 23L60 39L64 25Q51 20 36 25Z',
    ) +
    eyes() +
    nose +
    mirrored(line('M22 64L7 60M23 69L9 72'))
  const koala =
    mirrored(
      oval(19, 37, 18, 19, '#6f91b1') + oval(19, 37, 12, 13, '#ffbdaf'),
    ) +
    face('#8cabc8') +
    eyes(32, 52) +
    cheeks +
    oval(50, 58, 8, 11, ink) +
    line('M45 74Q50 78 55 74')
  const paw = svg(
    mirrored(oval(22, 45, 8, 11, milk) + oval(39, 30, 8, 12, milk)) +
      shape(
        milk,
        'M50 46C34 46 15 77 32 81C39 83 46 78 50 78C54 78 61 83 68 81C85 77 66 46 50 46Z',
      ),
  )
  return {
    paw,
    animals: [fox, panda, rabbit, frog, penguin, lion, kitten, koala].map(svg),
  }
})()

function pairs(el, g, seat, send) {
  const board = node('div', 'sbs-pairs', el)
  board.setAttribute('role', 'group')
  board.setAttribute(
    'aria-label',
    'Animal pairs. Find all eight pairs together. ' + g.matches + ' found.',
  )
  for (const [i, n] of g.board.entries()) {
    const faceUp = n !== null
    const missed = g.peek.includes(i)
    const matched = faceUp && g.open !== i && !missed
    const label =
      'Card ' +
      (i + 1) +
      ', ' +
      (faceUp
        ? animalNames[n] +
          (matched ? ', matched' : missed ? ', pick again' : '')
        : 'turn over')
    const tile = button(board, label, 'sbs-card', () => send(i))
    tile.disabled = g.turn !== seat || matched || i === g.open
    tile.dataset.card = i
    if (faceUp) {
      tile.classList.add('sbs-animal' + n)
      if (matched) tile.classList.add('sbs-matched')
      else if (missed) tile.classList.add('sbs-missed')
      else tile.classList.add('sbs-look')
      if (i === g.last) tile.classList.add('sbs-turned')
      tile.innerHTML = portraitArt.animals[n]
    } else {
      tile.classList.add('sbs-back')
      tile.innerHTML = portraitArt.paw
    }
  }
}

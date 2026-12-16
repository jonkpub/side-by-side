import { gameSharing } from './sharing.js'
import { renderGame } from './games.js'
import { updateCall, signal, stopCall } from './calls.js'
const $ = (id) => document.getElementById(id),
  main = document.querySelector('main'),
  local = location.hostname === '127.0.0.1'
const games = {
  four: 'Four in a row',
  chess: 'Chess',
  dots: 'Dots & Boxes',
  reversi: 'Reversi',
  pairs: 'Animal pairs',
}
const icon = (id, d) =>
  $(id).insertAdjacentHTML(
    'afterbegin',
    '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + d + '"/></svg>',
  )
for (const id of ['voice', 'gameMic'])
  icon(
    id,
    'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v4M9 22h6',
  )
for (const id of ['video', 'gameCam'])
  icon(
    id,
    'M5 5h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM16 10l6-4v12l-6-4',
  )
icon('alerts', 'M5 10a7 7 0 1 1 14 0q0 5 2 7H3q2-2 2-7M10 20q2 3 4 0')
icon('bubble', 'M6 19l-3 2 1-5a9 9 0 1 1 4 4L6 19M8 11h.2M12 11h.2M16 11h.2')
icon('expand', 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6')
function button(title, fn, parent, cls = '') {
  const b = document.createElement('button')
  b.textContent = title
  b.onclick = fn
  b.className = cls
  parent.append(b)
  return b
}
function face(node, a) {
  node.replaceChildren()
  if (a.startsWith('data:image/jpeg;base64,')) {
    const img = new Image()
    img.src = a
    img.alt = ''
    node.append(img)
  } else node.textContent = a
}
let timer
function toast(text) {
  $('toast').textContent = text
  $('toast').hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => ($('toast').hidden = true), 3200)
}
const store = local ? sessionStorage : localStorage
let { id: me, token } = JSON.parse(store.device || '{}'),
  peer = me === 1 ? 0 : 1,
  profiles = [],
  rooms = {},
  playing = false,
  current = null,
  loaded = false
const seen = new Set(),
  drafts = {},
  unread = {}
async function post(path, data = {}, signal) {
  const r = await fetch('/' + path, {
    signal,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + (token || ''),
    },
    body: JSON.stringify(data),
  })
  if (r.status === 401) reset()
  if (!r.ok)
    throw Error(
      r.status === 429
        ? 'Wait a minute and try again.'
        : r.status === 403
          ? 'Check your pairing code.'
          : 'That’s no longer available.',
    )
  return r
}
function reset() {
  stopCall()
  store.removeItem('device')
  location.replace('/')
}
async function send(data) {
  try {
    await post('action', { peer, ...data })
    return true
  } catch (e) {
    toast(e.message)
    return false
  }
}
async function login(path, data) {
  try {
    const device = await (await post(path, data)).json()
    store.device = JSON.stringify(device)
    location.replace('/')
  } catch (e) {
    toast(e.message)
  }
}
$('login').onsubmit = (e) => {
  e.preventDefault()
  login('pair', { code: $('code').value })
}
$('login').hidden = local
$('local').hidden = !local
$('devices').hidden = !local
if (local) {
  $('intro').textContent = 'Who’s playing on this device?'
  ;['Owl', 'Fox', 'Panda', 'Bear'].forEach((n, id) => {
    const b = button(n, () => login('local', { id }), $('seats'))
    const s = document.createElement('span')
    s.textContent = ['🦉', '🦊', '🐼', '🐻'][id]
    b.prepend(s)
    button(
      n,
      async () => {
        const { code } = await (await post('code', { id })).json()
        $('pairCode').textContent = code
      },
      $('pairs'),
    )
    button(
      'Disconnect',
      async () => {
        if (confirm('Disconnect ' + n + '?')) {
          await post('revoke', { id })
          $('pairCode').textContent = 'Disconnected'
        }
      },
      $('pairs'),
    )
  })
  $('pairing').onclick = $('devices').onclick = () => {
    $('pairCode').textContent = ''
    $('pair').showModal()
  }
}
document
  .querySelectorAll('.close')
  .forEach((b) => (b.onclick = () => b.closest('dialog').close()))
let avatar
function preview(a) {
  avatar = a
  face($('preview'), a)
}
$('account').onclick = () => {
  preview(profiles[me].avatar)
  $('name').value = profiles[me].name
  $('announce').checked = localStorage['announce' + me] !== 'off'
  $('settings').showModal()
}
for (const a of [
  '🐯',
  '🦊',
  '🐻',
  '🦉',
  '🐼',
  '🐸',
  '🐧',
  '🦄',
  '🐙',
  '🐨',
  '🐱',
  '🦁',
])
  button(a, () => preview(a), $('faces'))
$('photo').onclick = () => $('capture').click()
$('upload').onclick = () => $('file').click()
$('capture').onchange = $('file').onchange = async (e) => {
  const f = e.target.files[0]
  if (!f) return
  const url = URL.createObjectURL(f)
  try {
    if (!/^image\/(jpeg|png|webp|heic|avif)$/.test(f.type) || f.size > 12000000)
      throw Error()
    const img = new Image()
    img.src = url
    await img.decode()
    const c = document.createElement('canvas')
    c.width = c.height = 144
    const d = Math.min(img.width, img.height)
    c.getContext('2d').drawImage(
      img,
      (img.width - d) / 2,
      (img.height - d) / 2,
      d,
      d,
      0,
      0,
      144,
      144,
    )
    preview(c.toDataURL('image/jpeg', 0.8))
  } catch {
    $('preview').textContent = 'Try a smaller JPG or PNG.'
  } finally {
    URL.revokeObjectURL(url)
    e.target.value = ''
  }
}
$('save').onclick = async () => {
  if (await send({ type: 'profile', name: $('name').value, avatar })) {
    localStorage['announce' + me] = $('announce').checked ? 'on' : 'off'
    $('settings').close()
  } else $('preview').textContent = 'Try a different name.'
}
$('logout').onclick = async () => {
  await post('logout')
  reset()
}
$('alerts').onclick = async () => {
  try {
    if ((await Notification.requestPermission()) === 'granted') {
      toast('Alerts enabled while Side by Side is open.')
      return
    }
  } catch {}
  toast('In-app alerts are on. System alerts are unavailable here.')
}
function alertUser(key, text, say = false) {
  if (seen.has(key)) return
  seen.add(key)
  if (
    say &&
    localStorage['announce' + me] !== 'off' &&
    'speechSynthesis' in window
  ) {
    try {
      speechSynthesis.speak(new SpeechSynthesisUtterance(text))
    } catch {}
  }
  if (document.hidden && window.Notification?.permission === 'granted') {
    try {
      new Notification('Side by Side', {
        body: text,
        icon: '/icons/icon-192.png',
      })
    } catch {}
  }
}
function ask(title, label, go) {
  $('question').textContent = title
  $('yes').textContent = label
  $('yes').onclick = () => {
    $('confirm').close()
    go()
  }
  $('confirm').showModal()
}
let chatPeer = peer
function selectChat(id) {
  drafts[chatPeer] = $('draft').value
  chatPeer = id
  $('draft').value = drafts[id] || ''
  if (!$('sheet').hidden) readChat()
}
function select(id) {
  peer = id
  if ($('sheet').hidden) selectChat(id)
  refresh()
}
function hub() {
  playing = false
  refresh()
}
$('home').onclick = $('back').onclick = hub
window.chooseGame = (id) => {
  const to = peer,
    r = rooms[to]
  if (!r) return
  if (r.game) {
    if (r.game.id === id) {
      playing = true
      refresh()
    } else toast('Leave your current game first.')
    return
  }
  if (r.invite) return toast('You already have an invitation together.')
  ask(
    'Invite ' + profiles[to].name + ' to play ' + games[id] + '?',
    'Invite',
    () => send({ type: 'invite', peer: to, game: id }),
  )
}
Object.entries(games).forEach(([id, name], i) => {
  const b = button(name, () => chooseGame(id), $('fallback'))
  const s = document.createElement('span')
  s.textContent = ['⠿', '♞', '⊞', '◑', '🐾'][i]
  b.prepend(s)
})
window.hubReady = () => {
  $('choices').classList.add('live')
}
function loadHub() {
  if (loaded) return
  loaded = true
  if (
    document.documentElement.dataset.rune !== 'true' ||
    innerWidth < 600 ||
    navigator.connection?.saveData
  )
    return
  import('./rune/side_hub.js')
    .then((m) => m.default())
    .catch(() => toast('Using the lightweight game shelf.'))
}
function refresh() {
  if (!profiles[me]) return
  face($('account'), profiles[me].avatar)
  $('people').replaceChildren()
  for (const p of profiles)
    if (p.id !== me) {
      const b = button(
        '',
        () => select(p.id),
        $('people'),
        p.id === peer ? 'active' : '',
      )
      const s = document.createElement('span')
      s.className = 'avatar'
      face(s, p.avatar)
      const name = document.createElement('div')
      name.textContent = p.name
      const status = document.createElement('em')
      status.textContent = p.online ? '● Online' : 'Offline'
      if (p.online) status.className = 'here'
      name.append(status)
      b.append(s, name)
      if (unread[p.id]) {
        const n = document.createElement('b')
        n.textContent = unread[p.id]
        b.append(n)
      }
    }
  const target = profiles[peer],
    r = rooms[peer],
    g = r?.game
  $('greeting').textContent = 'With ' + target.name
  $('hint').textContent = target.online
    ? 'Pick a game to send an invitation.'
    : 'Invite now. They have 15 minutes to join.'
  $('resume').replaceChildren()
  if (g)
    button(
      'Continue ' + games[g.id],
      () => {
        playing = true
        refresh()
      },
      $('resume'),
      'primary',
    )
  if (!g) playing = false
  main.classList.toggle('play', playing)
  $('hub').hidden = playing
  $('arena').hidden = !playing
  if (playing) {
    const seat = g.players.indexOf(me)
    $('gameName').textContent = games[g.id] + ' · ' + target.name
    $('turn').textContent =
      (g.turn
        ? (g.check ? 'Check · ' : '') +
          (g.turn === seat ? 'Your turn' : target.name + '’s turn')
        : g.winner
          ? g.winner === seat
            ? 'You won!'
            : target.name + ' won!'
          : 'Draw') +
      (g.scores ? ' · ' + g.scores[seat] + ' – ' + g.scores[3 - seat] : '')
    $('again').hidden = !!g.turn
    if (g.id === 'reversi' && g.turn)
      $('turn').textContent +=
        ' · ' +
        (g.black === seat ? 'Dark' : 'Light') +
        (g.pass ? ' · ' + (g.turn === seat ? 'Go again' : 'Turn skipped') : '')
    if (g.id === 'pairs') {
      $('turn').textContent = g.turn
        ? (g.turn === seat ? 'Your turn' : target.name + '’s turn') +
          ' · ' +
          (g.open === null ? 'Pick a card' : 'Find its twin') +
          ' · ' +
          g.matches +
          '/8'
        : 'You found all 8 together!'
    }
    const snapshot = { match: g.match, round: g.round, moves: g.moves, peer }
    renderGame($('board'), g, seat, (move) =>
      send({ type: 'move', move, ...snapshot }),
    )
    $('again').onclick = () => send({ type: 'again', ...snapshot })
    $('leave').onclick = () =>
      ask('End this game for both of you?', 'Leave', () =>
        send({ type: 'leave', ...snapshot }),
      )
  } else renderGame($('board'), null)
  for (const id of ['gameMic', 'voice', 'video', 'gameCam'])
    $(id).disabled = !target.online || !!current
  $('badge').textContent =
    Object.values(unread).reduce((a, b) => a + b, 0) || ''
  $('chatTitle').textContent = profiles[chatPeer].name
  $('threads').replaceChildren()
  for (const p of profiles)
    if (p.id !== me) {
      const b = button(
        p.name + (unread[p.id] ? ' · ' + unread[p.id] : ''),
        () => {
          selectChat(p.id)
          refresh()
        },
        $('threads'),
        p.id === chatPeer ? 'primary' : '',
      )
      b.setAttribute('aria-pressed', String(chatPeer === p.id))
    }
  drawNotices()
}
$('expand').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    main.classList.toggle('immersive')
  }
}
function notice(text, buttons) {
  const box = document.createElement('div')
  box.className = 'notice'
  const label = document.createElement('div')
  label.textContent = text
  box.append(label)
  for (const [title, fn, cls] of buttons) button(title, fn, box, cls)
  $('notices').append(box)
}
const sharing = gameSharing({ post, send, toast, refresh, me })
function drawNotices() {
  $('notices').replaceChildren()
  sharing.render(peer, profiles, notice)
  for (const r of Object.values(rooms)) {
    const p = r.peer,
      n = profiles[p].name,
      c = r.call,
      i = r.invite
    if (c && !c.accepted) {
      const out = c.from === me,
        txt = out ? 'Calling ' + n + '…' : n + ' is calling you · ' + c.mode
      const actions = [
        [
          out ? 'Cancel' : 'Decline',
          () => send({ type: 'hang', peer: p, id: c.id }),
        ],
      ]
      if (!out) {
        alertUser(c.id, txt, true)
        actions.push([
          'Accept ' + c.mode,
          () => send({ type: 'answer', peer: p, id: c.id }),
          'primary',
        ])
      }
      notice(txt, actions)
    }
    if (i) {
      const out = i.from === me,
        txt = out
          ? 'Invited ' + n + ' to play ' + games[i.game]
          : n + ' wants to play ' + games[i.game]
      const actions = [
        [
          out ? 'Cancel invite' : 'Decline',
          () => send({ type: 'dismiss', peer: p, id: i.id }),
        ],
      ]
      if (!out) {
        alertUser(i.id, txt)
        actions.push([
          'Play',
          () => send({ type: 'join', peer: p, id: i.id }),
          'primary',
        ])
      }
      if (!out || (p === peer && !playing)) notice(txt, actions)
    }
  }
}
function messages() {
  $('messages').replaceChildren()
  for (const m of rooms[chatPeer]?.messages || []) {
    const line = document.createElement('div')
    line.textContent = m.text
    if (m.from === me) line.className = 'mine'
    $('messages').append(line)
  }
  $('messages').scrollTop = $('messages').scrollHeight
}
function readChat() {
  unread[chatPeer] = 0
  const last = rooms[chatPeer]?.messages.at(-1)
  if (last) store['read' + me + '-' + chatPeer] = last.id
  messages()
}
function openChat() {
  const other = Object.keys(unread).find((k) => unread[k])
  selectChat(unread[peer] || other === undefined ? peer : Number(other))
  $('sheet').hidden = false
  readChat()
  refresh()
  $('draft').focus()
}
$('closeChat').onclick = () => {
  $('sheet').hidden = true
  $('bubble').focus()
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('sheet').hidden) $('closeChat').click()
})
$('composer').onsubmit = async (e) => {
  e.preventDefault()
  const text = $('draft').value,
    p = chatPeer
  if (
    text.trim() &&
    (await send({ type: 'message', text, peer: p })) &&
    chatPeer === p &&
    $('draft').value === text
  )
    $('draft').value = ''
}
for (const text of ['👋', '❤️', '😂', '🎉', 'Good game!'])
  button(
    text,
    () => send({ type: 'message', text, peer: chatPeer }),
    $('quick'),
  )
function drag(el, handle, snap) {
  let start = null,
    moved = false
  function place(x, y) {
    const maxX = innerWidth - el.offsetWidth - 10,
      maxY = innerHeight - el.offsetHeight - 14
    Object.assign(el.style, {
      left: Math.max(10, Math.min(x, maxX)) + 'px',
      top: Math.max(12, Math.min(y, maxY)) + 'px',
      right: 'auto',
      bottom: 'auto',
    })
  }
  handle.onpointerdown = (e) => {
    if (
      (e.target.closest('button') && handle !== el) ||
      (!snap && !el.classList.contains('mini'))
    )
      return
    moved = false
    start = [e.clientX, e.clientY, el.offsetLeft, el.offsetTop]
    handle.setPointerCapture(e.pointerId)
  }
  handle.onpointermove = (e) => {
    if (!start) return
    const dx = e.clientX - start[0],
      dy = e.clientY - start[1]
    if (Math.hypot(dx, dy) > 5) moved = true
    if (moved) place(start[2] + dx, start[3] + dy)
  }
  handle.onpointercancel = handle.onpointerup = () => {
    if (start && moved && snap) {
      const side = el.offsetLeft + el.offsetWidth / 2 < innerWidth / 2 ? 0 : 1
      place(side * innerWidth, el.offsetTop)
      localStorage.bubble = JSON.stringify([side, el.offsetTop / innerHeight])
    }
    start = null
  }
  function reposition() {
    if (snap && localStorage.bubble) {
      const [x, y] = JSON.parse(localStorage.bubble)
      place(x * innerWidth, y * innerHeight)
    } else if (!snap && el.style.left) place(el.offsetLeft, el.offsetTop)
  }
  window.addEventListener('resize', reposition)
  if (snap) {
    handle.ondblclick = () => {
      localStorage.removeItem('bubble')
      el.removeAttribute('style')
    }
    handle.onkeydown = (e) => {
      if (!e.key.startsWith('Arrow')) return
      e.preventDefault()
      const x =
        e.key === 'ArrowLeft'
          ? 0
          : e.key === 'ArrowRight'
            ? 1
            : Number(el.offsetLeft > innerWidth / 2)
      const y =
        el.offsetTop +
        (e.key === 'ArrowUp' ? -50 : e.key === 'ArrowDown' ? 50 : 0)
      place(x * innerWidth, y)
      localStorage.bubble = JSON.stringify([x, el.offsetTop / innerHeight])
    }
    handle.onclick = (e) => {
      if (!moved || !e.detail) openChat()
      moved = false
    }
    requestAnimationFrame(reposition)
  }
}
drag($('call'), $('bar'), false)
window.visualViewport?.addEventListener('resize', () =>
  document.documentElement.style.setProperty(
    '--keyboard',
    Math.max(
      0,
      innerHeight - visualViewport.height - visualViewport.offsetTop,
    ) + 'px',
  ),
)
$('voice').onclick = $('gameMic').onclick = () =>
  send({ type: 'call', mode: 'audio' })
$('video').onclick = $('gameCam').onclick = () =>
  send({ type: 'call', mode: 'video' })
$('mini').onclick = () => {
  $('call').classList.toggle('mini')
  $('call').removeAttribute('style')
  $('mini').textContent = $('call').classList.contains('mini') ? '↗' : '↙'
}
$('end').onclick = () => {
  if (current) {
    stopCall()
    send({ type: 'hang', peer: current.peer, id: current.id })
  }
}
function clearCall() {
  stopCall()
  current = null
  $('call').hidden = true
  $('call').classList.remove('mini')
  $('call').removeAttribute('style')
  $('mini').textContent = '↙'
}
function event(kind, v) {
  if (kind === 'ping') return
  if (kind === 'view' || kind === 'viewReady') return sharing.receive(kind, v)
  if (kind === 'logout') return reset()
  if (kind === 'signal') return signal(v)
  if (kind === 'roster') {
    profiles = v
    $('welcome').hidden = true
    main.hidden = false
    $('network').textContent = ''
    if (!loaded) {
      drag($('bubble'), $('bubble'), true)
      loadHub()
    }
  } else {
    const p = v.peer,
      prev = rooms[p]
    if (kind === 'message') {
      prev.messages.push(v.message)
      if (prev.messages.length > 80) prev.messages.shift()
      if (v.message.from !== me) {
        unread[p] = (unread[p] || 0) + 1
        alertUser(v.message.id, profiles[p].name + ' sent a message')
      }
    } else if (kind === 'room') {
      rooms[p] = v
      if (!prev || prev.messages.at(-1)?.id !== v.messages.at(-1)?.id) {
        const index = v.messages.findIndex(
          (m) => m.id === store['read' + me + '-' + p],
        )
        unread[p] = v.messages
          .slice(index + 1)
          .filter((m) => m.from !== me).length
      }
      if (v.game && prev?.invite && v.game.match !== prev?.game?.match) {
        select(p)
        playing = true
      }
      if (v.call?.accepted) {
        current = { ...v.call, peer: p }
        $('call').hidden = false
        $('caller').textContent = profiles[p].name
        updateCall(v.call, me, p, send, toast)
      } else if (current?.peer === p) clearCall()
      if (prev?.call && !v.call && prev.call.from === me && !prev.call.accepted)
        toast('Call ended.')
    }
    if (p === chatPeer && !$('sheet').hidden) readChat()
  }
  refresh()
}
async function connect() {
  try {
    const res = await post('stream'),
      reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split('\n')
      buffer = lines.pop()
      for (const line of lines)
        if (line) {
          const { kind, value } = JSON.parse(line)
          event(kind, value)
        }
    }
  } catch (e) {
    console.warn('Connection interrupted', e.message)
  }
  sharing.close(false)
  clearCall()
  $('network').textContent = 'Reconnecting…'
  setTimeout(connect, 2000)
}
window.addEventListener('pagehide', () => {
  if (current) clearCall()
})
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload()
})
if (token) connect()

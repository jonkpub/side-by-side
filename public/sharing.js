// A single window may be previewed locally. No frame leaves until both people
// have agreed and the viewer has attached to that exact grant.
export function gameSharing({ post, send, toast, refresh, me }) {
  const $ = (id) => document.getElementById(id)
  const panel = $('watchPanel'),
    preview = $('viewPreview'),
    canvas = $('viewCanvas'),
    invite = $('inviteView')
  let session = null
  function close(notify = true) {
    const s = session
    if (!s) return
    session = null
    s.control.abort()
    clearTimeout(s.timer)
    s.media?.getTracks().forEach((t) => t.stop())
    preview.srcObject = null
    canvas.width = canvas.width
    panel.classList.remove('sending')
    panel.hidden = preview.hidden = canvas.hidden = invite.hidden = true
    if (notify && s.id && !s.attached)
      void post('action', { type: 'viewStop', id: s.id }).catch(() => {})
    refresh()
  }
  $('closeView').onclick = () => close()
  window.addEventListener('pagehide', () => close())
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && session?.state !== 'offered') close()
  })
  async function pick(peer, name) {
    if (session) return
    const s = (session = {
      owner: me,
      viewer: peer,
      name,
      control: new AbortController(),
      state: 'choosing',
    })
    try {
      const media = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'window', frameRate: { ideal: 5, max: 8 } },
        audio: false,
        monitorTypeSurfaces: 'exclude',
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'exclude',
      })
      if (session !== s) {
        media.getTracks().forEach((t) => t.stop())
        return
      }
      s.media = media
      const [track] = media.getVideoTracks()
      if (
        !track ||
        track.getSettings().displaySurface !== 'window' ||
        media.getTracks().length !== 1
      )
        throw Error('window')
      track.onended = track.onmute = () => {
        if (session === s) close()
      }
      s.state = 'preview'
      s.timer = setTimeout(() => {
        if (session === s) close()
      }, 45000)
      preview.srcObject = media
      panel.hidden = preview.hidden = false
      $('watchTitle').textContent = 'Only you can see this preview'
      await preview.play()
      if (session !== s) return
      invite.textContent = 'Invite ' + name + ' to watch for 5 minutes'
      invite.disabled = invite.hidden = false
      invite.onclick = async () => {
        if (s !== session || s.state !== 'preview') return
        invite.disabled = true
        s.state = 'requesting'
        if (
          !(await send({ type: 'viewInvite', peer, game: 'window' })) &&
          session === s
        )
          close(false)
      }
    } catch (e) {
      if (session === s) {
        close()
        if (e.name !== 'NotAllowedError')
          toast('Select one game window. Full displays and tabs are blocked.')
      }
    }
  }
  async function publish(s) {
    if (s.sending || s.owner !== me || !s.media || s.state !== 'accepted')
      return
    s.sending = true
    const tile = document.createElement('canvas'),
      ctx = tile.getContext('2d', { alpha: false })
    const track = s.media.getVideoTracks()[0]
    let seq = 0
    try {
      while (s === session) {
        if (
          track.readyState !== 'live' ||
          track.muted ||
          track.getSettings().displaySurface !== 'window' ||
          document.hidden
        )
          throw Error()
        const w = preview.videoWidth,
          h = preview.videoHeight,
          scale = Math.min(1, 960 / w, 540 / h)
        if (!w || !h) throw Error()
        const width = Math.max(1, Math.floor(w * scale)),
          height = Math.max(1, Math.floor(h * scale))
        if (tile.width !== width || tile.height !== height) {
          tile.width = width
          tile.height = height
        }
        ctx.drawImage(preview, 0, 0, width, height)
        const data_b64 = tile.toDataURL('image/jpeg', 0.7).split(',')[1]
        if (!data_b64 || data_b64.length > 350000) throw Error()
        const frame = JSON.stringify({
          type: 'stream_frame',
          seq: ++seq,
          ts_us: Date.now() * 1000,
          width,
          height,
          keyframe: true,
          codec: 'jpeg',
          data_b64,
        })
        await post('frame', { id: s.id, frame }, s.control.signal)
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    } catch {
      if (session === s) {
        close()
        toast('Game sharing stopped.')
      }
    }
  }
  async function watch(s) {
    try {
      const { watchGame } = await import('/host/watch.mjs')
      if (session !== s) return
      await watchGame(canvas, {
        signal: s.control.signal,
        open: async (signal) => {
          const res = await post('view', { id: s.id }, signal)
          s.attached = true
          return res
        },
        onClose: () => {
          if (session === s) close()
        },
      })
    } catch {
      if (session === s) {
        close()
        toast('Game view unavailable.')
      }
    }
  }
  function receive(kind, v) {
    if (kind === 'viewReady') {
      if (session?.id === v.id) void publish(session)
      return
    }
    if (v.state === 'closed') {
      if (session?.id === v.id) {
        close(false)
        toast('Game view ended.')
      }
      return
    }
    if (v.state === 'offered') {
      if (v.owner === me) {
        if (session?.state !== 'requesting' || session.viewer !== v.viewer)
          return void send({ type: 'viewStop', id: v.id })
        clearTimeout(session.timer)
        Object.assign(session, v)
        invite.hidden = true
        $('watchTitle').textContent =
          'Waiting for ' + session.name + ' to accept…'
      } else {
        if (session || document.hidden)
          return void send({ type: 'viewStop', id: v.id })
        session = { ...v, control: new AbortController() }
      }
    }
    if (v.state === 'accepted' && session?.id === v.id) {
      const s = session
      s.state = 'accepted'
      panel.hidden = false
      s.timer = setTimeout(() => {
        if (session === s) close()
      }, 300000)
      if (v.viewer === me) {
        $('watchTitle').textContent = 'Watching ' + s.name + ' · View only'
        canvas.hidden = false
        void watch(s)
      } else {
        panel.classList.add('sending')
        $('watchTitle').textContent = 'Sharing a window with ' + s.name
      }
    }
    refresh()
  }
  function render(peer, profiles, notice) {
    const start = $('showWindow')
    start.hidden =
      document.documentElement.dataset.viewer !== 'true' ||
      !!session ||
      !navigator.mediaDevices?.getDisplayMedia ||
      !profiles[peer]?.online
    start.onclick = () => pick(peer, profiles[peer].name)
    const s = session
    if (s?.state === 'offered' && s.viewer === me) {
      s.name = profiles[s.owner].name
      notice(s.name + ' wants to show you a game window for 5 minutes.', [
        ['Decline', () => close()],
        ['Watch', () => send({ type: 'viewAccept', id: s.id }), 'primary'],
      ])
    }
  }
  return { close, receive, render }
}

// One shared audio track and, only for accepted video calls, one switchable
// visual track. No external signaling services, public STUN servers or recording.
const $ = (id) => document.getElementById(id)
let live = null
const closed = new Set()
const videoConstraints = {
  facingMode: 'user',
  width: { ideal: 960 },
  height: { ideal: 540 },
  frameRate: { ideal: 24, max: 30 },
}
const release = (stream) => stream?.getTracks().forEach((t) => t.stop())
const active = (s) => s === live

function state(s) {
  if (!active(s)) return
  const mute = $('mute'),
    camera = $('camera'),
    share = $('share'),
    label = $('callState')
  mute.disabled = !s.mic
  mute.textContent = s.mic && !s.mic.enabled ? 'Unmute' : 'Mute'
  mute.setAttribute('aria-pressed', String(!!s.mic && !s.mic.enabled))
  camera.hidden = !s.video
  camera.disabled = !s.sender || s.busy || s.sharing
  camera.textContent = s.picture && !s.sharing ? 'Camera off' : 'Camera on'
  share.hidden = !s.video || !navigator.mediaDevices?.getDisplayMedia
  share.disabled = !s.sender || s.busy || (!s.connected && !s.sharing)
  share.textContent = s.sharing ? 'Stop sharing' : 'Share screen'
  share.setAttribute('aria-pressed', String(s.sharing))
  label.textContent = s.blocked
    ? 'Tap to hear audio'
    : s.sharing
      ? 'Sharing your screen'
      : s.status
  if (s.blocked) {
    label.tabIndex = 0
    label.setAttribute('role', 'button')
  } else {
    label.removeAttribute('tabindex')
    label.removeAttribute('role')
  }
}

export function stopCall() {
  const s = live
  if (!s) return
  live = null
  closed.add(s.id)
  if (closed.size > 64) closed.delete(closed.values().next().value)
  clearTimeout(s.timer)
  s.pc?.close()
  s.mic?.stop()
  s.picture?.stop()
  release(s.pending)
  release(s.incoming)
  for (const id of ['remote', 'selfVideo']) {
    const el = $(id)
    el.pause()
    el.srcObject = null
  }
  $('mute').onclick = $('camera').onclick = $('share').onclick = null
  $('callState').onclick = $('callState').onkeydown = null
  $('callState').textContent = ''
  $('callState').removeAttribute('tabindex')
  $('callState').removeAttribute('role')
}

function end(s, reason) {
  if (!active(s)) return
  stopCall()
  if (reason) s.toast(reason)
  Promise.resolve(s.send({ type: 'hang', id: s.id, peer: s.peer })).catch(
    () => {},
  )
}
function timeout(s, ms) {
  clearTimeout(s.timer)
  s.timer = setTimeout(
    () => end(s, 'Couldn’t reach the other device. Try calling again.'),
    ms,
  )
}
window.addEventListener('pagehide', () => {
  if (live) end(live)
})

async function transmit(s, signal) {
  if (!active(s)) return
  try {
    if (await s.send({ type: 'signal', id: s.id, peer: s.peer, signal })) return
  } catch {}
  end(s, 'The call disconnected. Please try again.')
}

async function playRemote(s) {
  if (!active(s)) return
  try {
    await $('remote').play()
    s.blocked = false
  } catch (err) {
    if (err.name !== 'AbortError') s.blocked = true
  }
  state(s)
}

function preview(s) {
  const el = $('selfVideo')
  el.muted = true
  el.playsInline = true
  el.hidden = !s.picture
  el.classList.toggle('sharing', s.sharing)
  el.srcObject = s.picture ? new MediaStream([s.picture]) : null
  if (s.picture) {
    const track = s.picture
    track.onended = () => {
      if (active(s) && s.picture === track) changePicture(s, 'off')
    }
    el.play().catch(() => {})
  }
}

// Replacing the existing video sender needs no new peer negotiation. Stopping
// a share leaves the camera off until the participant turns it back on.
async function changePicture(s, kind) {
  if (!active(s) || !s.sender || s.busy) return
  s.busy = true
  state(s)
  let source
  try {
    if (kind === 'share') {
      source = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 20, max: 30 } },
        audio: false,
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'exclude',
      })
    } else if (kind === 'camera')
      source = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      })
    if (!active(s)) {
      release(source)
      return
    }
    const track = source?.getVideoTracks()[0] ?? null
    if (kind !== 'off' && (!track || track.readyState === 'ended'))
      throw new Error('Inactive source')
    s.pending = source
    if (kind === 'off') s.picture?.stop()
    await s.sender.replaceTrack(track)
    if (!active(s)) {
      release(source)
      return
    }
    s.picture?.stop()
    s.picture = track
    s.sharing = kind === 'share'
    preview(s)
    if (s.sharing)
      s.toast('Sharing this screen. Tap Stop sharing when you’re done.')
    if (track && track.readyState === 'ended')
      throw new Error('Ended before replacement')
  } catch (err) {
    release(source)
    if (!active(s)) return
    if (kind === 'off' || s.picture?.readyState === 'ended')
      end(s, 'The video stopped. Please call again.')
    else
      s.toast(
        kind === 'share'
          ? 'Screen sharing didn’t start.'
          : 'Couldn’t start the camera.',
      )
  } finally {
    s.pending = null
    s.busy = false
    state(s)
  }
}

async function begin(s) {
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
    end(
      s,
      'Calls need a browser with microphone access on a secure connection.',
    )
    return
  }
  const pc = (s.pc = new RTCPeerConnection({
    iceServers: s.ice ? [s.ice] : [],
    iceTransportPolicy: s.ice ? 'relay' : 'all',
    bundlePolicy: 'max-bundle',
  }))
  const remote = $('remote')
  remote.playsInline = true
  remote.autoplay = true
  remote.muted = false
  s.incoming = new MediaStream()
  remote.srcObject = s.incoming
  pc.ontrack = ({ track }) => {
    if (!active(s) || (!s.video && track.kind === 'video')) {
      track.stop()
      return
    }
    s.incoming.addTrack(track)
    playRemote(s)
  }
  pc.onicecandidate = ({ candidate }) => {
    if (candidate) transmit(s, { candidate: candidate.toJSON() })
  }
  pc.onconnectionstatechange = () => {
    if (!active(s)) return
    switch (pc.connectionState) {
      case 'connected':
        s.connected = true
        clearTimeout(s.timer)
        s.status = s.video ? 'Video call' : 'Voice call'
        break
      case 'disconnected':
        s.connected = false
        s.status = 'Reconnecting…'
        timeout(s, 10000)
        break
      case 'failed':
      case 'closed':
        end(s, 'We lost the connection. Please try again.')
        return
    }
    state(s)
  }
  $('callState').onclick = () => {
    if (s.blocked) playRemote(s)
  }
  $('callState').onkeydown = (e) => {
    if (s.blocked && ['Enter', ' '].includes(e.key)) {
      e.preventDefault()
      playRemote(s)
    }
  }
  $('mute').onclick = () => {
    if (s.mic) {
      s.mic.enabled = !s.mic.enabled
      state(s)
    }
  }
  $('camera').onclick = () => changePicture(s, s.picture ? 'off' : 'camera')
  $('share').onclick = () => changePicture(s, s.sharing ? 'off' : 'share')
  timeout(s, 60000)
  let media
  try {
    media = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: s.video ? videoConstraints : false,
    })
  } catch {
    end(
      s,
      s.video
        ? 'Check camera and microphone permissions, or try a voice call.'
        : 'Check microphone permission to make a call.',
    )
    return
  }
  if (!active(s)) {
    release(media)
    return
  }
  s.mic = media.getAudioTracks()[0]
  s.picture = media.getVideoTracks()[0]
  if (!s.mic || (s.video && !s.picture)) {
    release(media)
    end(s, 'A device is missing. Check your microphone or camera.')
    return
  }
  s.mic.onended = () => end(s, 'The microphone stopped.')
  pc.addTrack(s.mic, media)
  if (s.video) s.sender = pc.addTrack(s.picture, media)
  preview(s)
  s.status = 'Connecting…'
  state(s)
  if (s.caller) {
    const offer = await pc.createOffer()
    if (!active(s)) return
    await pc.setLocalDescription(offer)
    await transmit(s, { description: offer })
  }
}

export function updateCall(call, me, peer, send, toast) {
  if (!call?.accepted || !call.id || closed.has(call.id)) return
  if (live?.id === call.id && live.peer === peer) return
  if (
    ![me, peer].includes(call.from) ||
    me === peer ||
    !['audio', 'video'].includes(call.mode)
  )
    return
  stopCall()
  const s = (live = {
    id: call.id,
    ice: call.ice,
    peer,
    caller: call.from === me,
    video: call.mode === 'video',
    send,
    toast,
    candidates: [],
    status: 'Checking permissions…',
    connected: false,
    busy: false,
    sharing: false,
  })
  state(s)
  s.queue = begin(s).catch(() =>
    end(s, 'Couldn’t start the call. Please try again.'),
  )
}

// Both devices may grant permissions at different times. Process messages in
// order, queue early ICE candidates until the remote description is applied,
// and bind every operation to this exact accepted call and family member.
export function signal({ id, peer, signal }) {
  const s = live
  if (!s || s.id !== id || s.peer !== peer || !signal) return
  s.queue = s.queue
    .then(async () => {
      if (!active(s)) return
      const { pc } = s
      const { description, candidate } = signal
      if (description) {
        if (
          pc.remoteDescription ||
          description.type !== (s.caller ? 'answer' : 'offer')
        )
          return
        if (!s.video && /^m=video/m.test(description.sdp))
          throw new Error('Unrequested video')
        await pc.setRemoteDescription(description)
        for (const ice of s.candidates) await pc.addIceCandidate(ice)
        s.candidates = []
        if (!s.caller && active(s)) {
          const answer = await pc.createAnswer()
          await pc.setLocalDescription(answer)
          await transmit(s, { description: answer })
        }
      } else if (candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(candidate)
        else if (s.candidates.length < 64) s.candidates.push(candidate)
      }
    })
    .catch(() => end(s, 'The call could not connect. Please try again.'))
}

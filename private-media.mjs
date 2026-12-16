import { spawn } from 'node:child_process'
import { randomBytes, createHmac } from 'node:crypto'
import { fileURLToPath } from 'node:url'

export function privateMedia(ip) {
  if (!ip) return null
  const key = randomBytes(32).toString('hex')
  const proc = spawn(
    fileURLToPath(new URL('./media/side-turn', import.meta.url)),
    [ip],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
  let ready = false
  proc.stdout.once('data', (data) => {
    ready = String(data).trim() === 'ready'
  })
  proc.on('error', () => console.error('Private relay unavailable'))
  proc.stdin.on('error', () => {
    ready = false
  })
  proc.on('exit', () => {
    ready = false
  })
  proc.stdin.write(key + '\n')
  return {
    get ready() {
      return ready
    },
    grant() {
      const username =
        Math.floor(Date.now() / 1000 + 3600) +
        ':' +
        randomBytes(16).toString('hex')
      const credential = createHmac('sha256', key)
        .update(username)
        .digest('base64')
      return {
        urls: [
          'turn:127.0.0.1:3478?transport=tcp',
          'turn:' + ip + ':3478?transport=tcp',
        ],
        username,
        credential,
      }
    },
  }
}

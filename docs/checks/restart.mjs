import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const dir = mkdtempSync(join(tmpdir(), 'side-restart-'))
let server, url
async function start() {
  server = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('../../', import.meta.url),
    env: { PORT: '0', FAMILY_STATE: dir },
  })
  url = String((await once(server.stdout, 'data'))[0]).trim()
}
async function stop() {
  server.kill()
  await once(server, 'exit')
}
async function post(path, body, token = '', status = 200) {
  const r = await fetch(url + '/' + path, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      origin: url,
      Authorization: 'Bearer ' + token,
    },
  })
  assert.equal(r.status, status)
  return r.json()
}
try {
  await start()
  const { token } = await post('local', { id: 2 })
  await post('action', { type: 'profile', name: 'Test', avatar: '🦊' }, token)
  await post(
    'action',
    { type: 'message', text: 'discard after restart', peer: 1 },
    token,
  )
  const grant = await post('code', { id: 3 })
  await stop()
  const file = join(dir, 'profiles.json'),
    data = readFileSync(file, 'utf8')
  assert.equal(statSync(file).mode & 511, 384)
  assert(
    !data.includes(token) &&
      !data.includes('discard after restart') &&
      !data.includes(grant.code),
  )
  assert.equal(JSON.parse(data).profiles[2].name, 'Test')
  await start()
  await post('action', { type: 'message', text: 'ok', peer: 1 }, token)
  await post('pair', grant, '', 403)
  await post('revoke', { id: 2 })
  await stop()
  await start()
  await post(
    'action',
    { type: 'message', text: 'revoked', peer: 1 },
    token,
    401,
  )
  console.log('Restart and revocation passed')
} finally {
  if (server?.exitCode === null) server.kill()
  rmSync(dir, { recursive: true })
}

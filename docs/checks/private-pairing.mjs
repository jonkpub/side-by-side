// Exercise the two listeners entirely on loopback, without a tailnet or real accounts.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { request } from 'node:http'
import { createServer } from 'node:net'

const familyHost = 'family.example.invalid'
const probe = createServer().listen(0, '127.0.0.1')
await once(probe, 'listening')
const port = probe.address().port
await new Promise((resolve) => probe.close(resolve))
const server = spawn(process.execPath, ['server.mjs'], {
  cwd: new URL('../../', import.meta.url),
  env: { PORT: '0', FAMILY_HOST: familyHost, FAMILY_PORT: String(port) },
  stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  const local = new URL(String((await once(server.stdout, 'data'))[0]).trim())
  function post(
    path,
    body,
    status,
    { isLocal = false, token, origin, host } = {},
  ) {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: isLocal ? local.port : port,
          path,
          method: 'POST',
          timeout: 3000,
          headers: {
            Host: host ?? (isLocal ? local.host : familyHost),
            Origin:
              origin ?? (isLocal ? local.origin : 'https://' + familyHost),
            'Content-Type': 'application/json',
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
          },
        },
        (res) => {
          let raw = ''
          res.on('data', (c) => (raw += c))
          res.on('end', () => {
            try {
              if (Array.isArray(status))
                assert(
                  status.includes(res.statusCode),
                  path + ' unexpected ' + res.statusCode,
                )
              else assert.equal(res.statusCode, status, path)
              assert.equal(res.headers['cache-control'], 'no-store')
              resolve(JSON.parse(raw))
            } catch (e) {
              reject(e)
            }
          })
        },
      )
      req.on('timeout', () => req.destroy(Error('timeout')))
      req.on('error', reject)
      req.end(JSON.stringify(body))
    })
  }
  const target = { id: 2 },
    management = { isLocal: true }
  await post('/local', target, [401, 403, 404])
  await post('/code', target, [401, 403, 404])
  await post('/pair', {}, 403, { origin: 'https://other.example.invalid' })
  await post('/pair', {}, 403, { host: 'other.example.invalid' })
  const previous = await post('/code', target, 200, management)
  const grant = await post('/code', target, 200, management)
  assert.match(grant.code, /^[0-9]{8}$/)
  await post('/pair', previous, 403)
  const paired = await post('/pair', { ...grant, id: 0 }, 200)
  assert.equal(paired.id, 2)
  await post('/pair', grant, 403)
  const session = { token: paired.token }
  for (const path of ['/code', '/local', '/revoke'])
    await post(path, { id: 0 }, [401, 403, 404], session)
  await post(
    '/action',
    { type: 'message', text: 'hello', peer: 1 },
    200,
    session,
  )
  await post('/revoke', target, 200, management)
  await post(
    '/action',
    { type: 'message', text: 'hello', peer: 1 },
    401,
    session,
  )
  console.log(
    'Private listener simulation passed. Management stayed local, codes rotated and sessions revoked.',
  )
} finally {
  server.kill()
}

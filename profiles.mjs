// Persist profile metadata and one-way device credential digests only.
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
export const digest = (token) =>
  createHash('sha256').update(token).digest('hex')
export function profileStore(dir) {
  const file = dir && join(dir, 'profiles.json')
  let profiles = [
    { name: 'Owl', avatar: '🦉' },
    { name: 'Fox', avatar: '🦊' },
    { name: 'Panda', avatar: '🐼' },
    { name: 'Bear', avatar: '🐻' },
  ]
  const devices = new Map()
  if (file) {
    mkdirSync(dir, { mode: 0o700, recursive: true })
    try {
      const state = JSON.parse(readFileSync(file, 'utf8'))
      if (state.version !== 1 || state.profiles?.length !== 4)
        throw Error('Unsupported profile data')
      profiles = state.profiles
      for (const { hash, id, expires } of state.devices) {
        if (
          /^[0-9a-f]{64}$/.test(hash) &&
          Number.isInteger(id) &&
          profiles[id] &&
          Number.isSafeInteger(expires) &&
          expires > Date.now()
        )
          devices.set(hash, { id, expires })
      }
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
  }
  function save() {
    if (!file) return
    const temp = file + '.' + randomBytes(8).toString('hex')
    const state = {
      version: 1,
      profiles,
      devices: [...devices].map(([hash, { id, expires }]) => ({
        hash,
        id,
        expires,
      })),
    }
    writeFileSync(temp, JSON.stringify(state), {
      mode: 0o600,
      flag: 'wx',
      flush: true,
    })
    renameSync(temp, file)
  }
  return { devices, profiles, save }
}

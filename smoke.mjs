import { spawnSync } from 'node:child_process'
for (const [script, engine] of [
  ['docs/checks/restart.mjs'],
  ['docs/checks/private-pairing.mjs'],
  ['docs/checks/rooms.mjs'],
  ['docs/checks/browser.mjs', 'chromium'],
  ['docs/checks/browser.mjs', 'webkit'],
  ['docs/checks/profile.mjs'],
  ['host/server-smoke.mjs'],
  ['docs/checks/window.mjs'],
  ['docs/checks/pairs-live.mjs'],
  ['games.smoke.mjs'],
  ['calls.smoke.mjs'],
]) {
  const result = spawnSync(process.execPath, [script], {
    env: {
      ...process.env,
      ENGINE: engine || 'chromium',
      FAMILY_HOST: '',
      FAMILY_STATE: '',
      FAMILY_MEDIA_IP: '',
    },
    stdio: 'inherit',
  })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

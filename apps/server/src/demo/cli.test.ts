import { describe, expect, it } from 'vitest'
import { loadConfig, modeLabel } from '../config'
import { demoServerEnv, parseDemoFlags, parseEnvFile } from './cli'

describe('demo scripts: environment and flags', () => {
  it('reads .env.demo lines', () => {
    expect(parseEnvFile('# c\nDEMO_MODE=true\nexport DEMO_SEED="abc"\nDEMO_SPEED=120 # fast\n\nbad line')).toEqual({ DEMO_MODE: 'true', DEMO_SEED: 'abc', DEMO_SPEED: '120' })
  })

  it('the demo server never inherits DHAN_* (or the droplet), and DEMO_MODE cannot be switched off', () => {
    const env = demoServerEnv(
      { PATH: '/bin', DHAN_ENV: 'live', DHAN_ACCESS_TOKEN: 'secret', dhan_client_id: 'x', NCT_DROPLET: 'nct@1.2.3.4', DEMO_MODE: 'false' },
      { DEMO_MODE: 'false', DEMO_SEED: 's', DHAN_CLIENT_ID: 'from-file' },
      { DEMO_SPEED: '30' },
    )
    expect(Object.keys(env).filter(k => /dhan|droplet/i.test(k))).toEqual([])
    expect(env).toMatchObject({ PATH: '/bin', DEMO_MODE: 'true', DEMO_SEED: 's', DEMO_SPEED: '30' })
    expect(modeLabel(loadConfig(env))).toBe('SIMULATED')
  })

  it('parses --reset, --speed, --seed, --date, with or without the npm -- separator', () => {
    expect(parseDemoFlags(['--reset', '--speed', '120', '--seed=x'])).toMatchObject({ ok: true, flags: { reset: true, speed: 120, seed: 'x' } })
    // `npm run demo:showcase --reset` (no --): npm passes it as npm_config_reset.
    expect(parseDemoFlags([], { npm_config_reset: 'true' })).toMatchObject({ ok: true, flags: { reset: true } })
    expect(parseDemoFlags(['--speed', '0']).ok).toBe(false)
    expect(parseDemoFlags(['--date', '1 Dec']).ok).toBe(false)
    expect(parseDemoFlags(['--live']).ok).toBe(false)
  })

  it('--clean sets DEMO_CLEAN_UI for the server; off by default; DEMO_MODE stays forced on', () => {
    expect(parseDemoFlags(['--clean'])).toMatchObject({ ok: true, flags: { clean: true } })
    expect(parseDemoFlags([])).toMatchObject({ ok: true, flags: { clean: false } })
    const env = demoServerEnv({ DEMO_MODE: 'false', DHAN_ACCESS_TOKEN: 'x' }, {}, { DEMO_CLEAN_UI: 'true' })
    expect(env).toMatchObject({ DEMO_MODE: 'true', DEMO_CLEAN_UI: 'true' })
    expect(env.DHAN_ACCESS_TOKEN).toBeUndefined()
  })
})

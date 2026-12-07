import { describe, expect, it } from 'vitest'
import { describeConfig, loadConfig, redact } from './config'

const live = { DHAN_CLIENT_ID: '1100000001', DHAN_ACCESS_TOKEN: 'live-token-abcdefgh', DHAN_SANDBOX_CLIENT_ID: 'sb-1', DHAN_SANDBOX_ACCESS_TOKEN: 'sandbox-token-xyz' }

describe('config', () => {
  it('fails safe to sandbox + dry-run when the switches are missing or odd', () => {
    for (const env of [{}, { DHAN_ENV: 'LIVE!' , DRY_RUN: 'false' }, { DHAN_ENV: 'live' }, { DHAN_ENV: 'live', DRY_RUN: 'no' }]) {
      const c = loadConfig({ ...live, ...env })
      expect(c.env).toBe('sandbox')
      expect(c.dryRun).toBe(true)
      expect(c.baseUrl).toBe('https://sandbox.dhan.co/v2')
      expect(c.credentials?.accessToken).toBe('sandbox-token-xyz')
      expect(c.warnings.at(-1)).toMatch(/falling back/)
    }
  })

  it('uses live credentials only when DHAN_ENV=live and DRY_RUN is explicit', () => {
    const c = loadConfig({ ...live, DHAN_ENV: 'live', DRY_RUN: 'false' })
    expect(c).toMatchObject({ env: 'live', dryRun: false, baseUrl: 'https://api.dhan.co/v2', warnings: [] })
    expect(c.credentials).toEqual({ clientId: '1100000001', accessToken: 'live-token-abcdefgh' })
  })

  it('reports missing credentials by name', () => {
    const c = loadConfig({ DHAN_ENV: 'live', DRY_RUN: 'true', DHAN_CLIENT_ID: 'x' })
    expect(c.credentials).toBeNull()
    expect(c.missing).toEqual(['DHAN_ACCESS_TOKEN'])
  })

  it('prints the mode but never a secret', () => {
    const c = loadConfig({ ...live, DHAN_ENV: 'live', DRY_RUN: 'true' })
    const text = describeConfig(c)
    expect(text).toMatch(/live/)
    expect(text).toMatch(/DHAN_ACCESS_TOKEN set/)
    for (const v of Object.values(live)) expect(text).not.toContain(v)
  })

  it('redacts secrets and header-like values', () => {
    expect(redact('token live-token-abcdefgh failed', ['live-token-abcdefgh'])).toBe('token *** failed')
    expect(redact('{"access-token":"zzz","client-id": "123"}', [])).toBe('{"access-token":"***","client-id": "***"}')
  })
})

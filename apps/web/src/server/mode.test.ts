import { describe, expect, it } from 'vitest'
import type { ModeInfo } from './api'
import { OFFLINE_BADGE, STATIC_IP_TEXT, brokerPill, connectionRows, labelOf, liveRunMode, modeBadge, realSendsEnabled, statusFrom, DEMO_BADGE, demoOf, serverNow } from './mode'

const mode = (env: 'sandbox' | 'live', dryRun: boolean, label?: string): ModeInfo => ({
  env, dryRun, label: (label ?? (env === 'sandbox' ? 'SIMULATED' : dryRun ? 'LIVE DATA' : 'LIVE')) as ModeInfo['label'],
  orders: { target: env, url: `https://${env}.example/v2/orders`, credentials: 'A / B', realSends: dryRun ? 'off' : 'on' },
})
const online = (m: ModeInfo) => ({ state: 'online' as const, mode: m, checkedAt: 1 })

describe('mode label', () => {
  it('shows SIMULATED, LIVE DATA or LIVE with the order target', () => {
    expect(modeBadge(online(mode('sandbox', true)))).toMatchObject({ text: 'SIMULATED', target: 'SANDBOX', tone: 'sim' })
    expect(modeBadge(online(mode('sandbox', false)))).toMatchObject({ text: 'SIMULATED', target: 'SANDBOX' })
    expect(modeBadge(online(mode('live', true)))).toMatchObject({ text: 'LIVE DATA', target: 'LIVE', tone: 'data' })
    expect(modeBadge(online(mode('live', false)))).toMatchObject({ text: 'LIVE', target: 'LIVE', tone: 'live' })
  })

  it('falls back to the server rule when the label is unexpected', () => {
    expect(labelOf(mode('live', false, 'weird'))).toBe('LIVE')
    expect(labelOf(mode('live', true, ''))).toBe('LIVE DATA')
    expect(labelOf(mode('sandbox', false, 'LIVE?'))).toBe('SIMULATED')
  })

  it('says SIMULATED (server offline) when there is no usable server', () => {
    for (const s of [
      { state: 'checking' as const },
      { state: 'offline' as const, message: 'The server is not reachable.', checkedAt: 1 },
      { state: 'unauthorized' as const, message: 'Token refused.', checkedAt: 1 },
    ]) {
      expect(modeBadge(s)).toMatchObject({ text: OFFLINE_BADGE, target: null, tone: 'offline' })
    }
    expect(OFFLINE_BADGE).toBe('SIMULATED (server offline)')
  })

  it('real sends and live-run mode follow DRY_RUN only', () => {
    expect(realSendsEnabled(mode('live', false))).toBe(true)
    expect(realSendsEnabled(mode('sandbox', false))).toBe(true)
    expect(realSendsEnabled(mode('live', true))).toBe(false)
    expect(liveRunMode(mode('live', true))).toBe('DRY')
    expect(liveRunMode(mode('sandbox', false))).toBe('REAL')
  })

  it('builds the read-only connection panel', () => {
    expect(connectionRows(online(mode('live', true)))).toEqual([
      { label: 'Server', value: 'Reachable', ok: true },
      { label: 'Mode', value: 'LIVE DATA', ok: null },
      { label: 'Order target', value: 'live · https://live.example/v2/orders', ok: null },
      { label: 'Real sends', value: 'Off: dry run, nothing is sent', ok: true },
      { label: 'Static IP', value: 'Set in Dhan; verified at the first live order', ok: null },
    ])
    expect(connectionRows(online(mode('live', false)))[3]).toMatchObject({ value: expect.stringMatching(/^Enabled/), ok: false })
    const off = connectionRows({ state: 'offline', message: 'The server is not reachable.', checkedAt: 1 })
    expect(off.map(r => r.value)).toEqual(['Not reachable', OFFLINE_BADGE, 'None (no server)', 'Off', STATIC_IP_TEXT, 'The server is not reachable.'])
  })
})

describe('statusFrom', () => {
  it('maps a /mode answer to the server status', () => {
    const m = mode('live', true)
    expect(statusFrom({ ok: true, status: 200, data: m }, 5)).toEqual({ state: 'online', mode: m, checkedAt: 5 })
    const f = (kind: 'offline' | 'unauthorized' | 'http', status: number) => ({ ok: false as const, kind, status, error: 'e', message: 'm', body: null })
    expect(statusFrom(f('offline', 502), 5)).toEqual({ state: 'offline', message: 'm', checkedAt: 5 })
    expect(statusFrom(f('unauthorized', 401), 5)).toMatchObject({ state: 'unauthorized' })
    expect(statusFrom(f('http', 500), 5)).toMatchObject({ state: 'offline', message: 'The server answered 500: m' })
  })
})

describe('top-bar broker pill', () => {
  it('shows the server status, never a broker name it does not know', () => {
    expect(brokerPill(online(mode('sandbox', true)))).toMatchObject({ text: 'Dhan · DRY', tone: 'ok' })
    expect(brokerPill(online(mode('live', true)))).toMatchObject({ text: 'Dhan · DRY' })
    expect(brokerPill(online(mode('live', false)))).toMatchObject({ text: 'Dhan · LIVE', tone: 'live' })
    expect(brokerPill(online(mode('sandbox', false)))).toMatchObject({ text: 'Dhan · SANDBOX', tone: 'data' })
    expect(brokerPill({ state: 'offline', message: 'x', checkedAt: 1 }).text).toBe('Server offline')
    expect(brokerPill({ state: 'unauthorized', message: 'x', checkedAt: 1 }).text).toBe('Server offline')
  })

  it('never claims the static IP was checked', () => {
    for (const rows of [connectionRows(online(mode('live', false))), connectionRows({ state: 'offline', message: 'x', checkedAt: 1 })]) {
      const ip = rows.find(r => r.label === 'Static IP')!
      expect(ip).toEqual({ label: 'Static IP', value: 'Set in Dhan; verified at the first live order', ok: null })
    }
  })
})

describe('DEMO_MODE server: the mode is shown honestly', () => {
  const demoMode: ModeInfo = {
    env: 'sandbox', dryRun: false, label: 'SIMULATED',
    orders: { target: 'demo', url: 'sim://simulated-broker (in-process, no network)', credentials: 'none', realSends: 'to the simulated broker only' },
    demo: {
      on: true, seed: 'nct-demo-1', date: '2026-12-01', killSwitch: false, broker: 'SimulatedBroker', marketData: 'SimulatedMarketData', symbols: [],
      clock: { now: Date.parse('2026-12-01T10:00:00+05:30'), speed: 60, paused: false, dateKey: '2026-12-01', startDay: 0, mode: 'realtime' },
    },
  }
  const s = { state: 'online' as const, mode: demoMode, checkedAt: 1_000_000 }

  it('badges DEMO · SIMULATED with the simulated broker as the target, never a Dhan target or LIVE', () => {
    const b = modeBadge(s)
    expect(b.text).toBe(DEMO_BADGE)
    expect(b.target).toBe('SIMULATED BROKER')
    expect(b.tone).toBe('sim')
    expect(b.title).toMatch(/No broker is connected/)
    expect(brokerPill(s).text).toBe('Simulated broker · DEMO')
    const rows = connectionRows(s)
    expect(rows.map(r => r.value).join(' ')).not.toMatch(/Dhan|LIVE|static IP/i)
    expect(rows.find(r => r.label === 'Mode')?.value).toBe(DEMO_BADGE)
  })

  it('uses the replay clock: market time moves at the replay speed since the last /mode', () => {
    expect(demoOf(s)?.seed).toBe('nct-demo-1')
    expect(serverNow(s, 1_000_000 + 1_000) - demoMode.demo!.clock.now).toBe(60_000)
    expect(serverNow({ ...s, mode: { ...demoMode, demo: undefined } }, 5)).toBe(5)
  })
})

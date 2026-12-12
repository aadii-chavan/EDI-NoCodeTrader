import { describe, expect, it } from 'vitest'
import { defaultSpec } from '@nct/core'
import type { ModeInfo } from './api'
import { CONFIRM_PHRASE, NO_EXIT_REASON, demoAutoStart, entryChoices, exitsText, liveIneligible, liveSpecOf, liveWarnings, planLiveStart } from './liveStart'

const mode = (dryRun: boolean): ModeInfo => ({
  env: 'live', dryRun, label: dryRun ? 'LIVE DATA' : 'LIVE', orders: { target: 'live', url: 'u', credentials: 'c', realSends: '' },
})
const spec = defaultSpec('WIPRO', 500)

describe('planLiveStart', () => {
  it('dry-run server: DRY, no confirm field, whatever was typed', () => {
    for (const typed of ['', CONFIRM_PHRASE, 'junk']) {
      expect(planLiveStart(spec, mode(true), typed)).toEqual({ ok: true, mode: 'DRY', spec, confirm: undefined })
    }
  })

  it('real sends: only the exact phrase, as typed', () => {
    expect(planLiveStart(spec, mode(false), CONFIRM_PHRASE)).toMatchObject({ ok: true, mode: 'REAL', confirm: CONFIRM_PHRASE })
    for (const typed of ['', 'place_real_order', ' PLACE_REAL_ORDER', 'PLACE_REAL_ORDER ', 'PLACE REAL ORDER']) {
      expect(planLiveStart(spec, mode(false), typed)).toMatchObject({ ok: false, reason: expect.stringContaining(CONFIRM_PHRASE) })
    }
  })

  it('needs a server and a BUY strategy', () => {
    expect(planLiveStart(spec, null, CONFIRM_PHRASE)).toMatchObject({ ok: false })
    const sell = { ...spec, action: { ...spec.action, side: 'SELL' as const } }
    expect(planLiveStart(sell, mode(true), '')).toMatchObject({ ok: false, reason: expect.stringMatching(/only buy/) })
  })

  it('"Enter when conditions match" (default) sends the strategy with its conditions; "Enter now" is an explicit immediate entry', () => {
    expect(entryChoices(spec)).toEqual(['conditions', 'now'])
    const cond = planLiveStart(spec, mode(true), '')
    expect(cond).toMatchObject({ ok: true, spec: { entryMode: 'condition', conditions: spec.conditions } })
    const now = planLiveStart(spec, mode(true), '', 'now')
    expect(now).toMatchObject({ ok: true, spec: { entryMode: 'immediate', conditions: [], action: spec.action, exits: spec.exits } })
    expect(liveSpecOf(spec, 'conditions')).toBe(spec)
    // A strategy without conditions can only enter now.
    const bare = liveSpecOf(spec, 'now')
    expect(entryChoices(bare)).toEqual(['now'])
    expect(planLiveStart(bare, mode(true), '')).toMatchObject({ ok: true })
    expect(liveIneligible(bare, 'conditions')).toMatch(/no conditions/)
  })

  it('refuses an invalid strategy or an unsupported stock, and warns for daily conditions', () => {
    const blank = { ...spec, conditions: [{ ...spec.conditions[0], symbol: '' }] }
    expect(planLiveStart(blank, mode(true), '')).toMatchObject({ ok: false, reason: expect.stringMatching(/^Fix the strategy first/) })
    const itc = { ...spec, action: { ...spec.action, symbol: 'ITC' } }
    expect(planLiveStart(itc, mode(true), '')).toMatchObject({ ok: false, reason: expect.stringMatching(/not a listed instrument/) })
    const daily = { ...spec, conditions: [{ ...spec.conditions[0], timeframe: '1D' as const }] }
    expect(liveWarnings(daily, 'conditions')).toEqual([expect.stringMatching(/once per completed daily bar/)])
    expect(liveWarnings(daily, 'now')).toEqual([])
    const fast = { ...spec, conditions: [{ ...spec.conditions[0], timeframe: '5m' as const }] }
    expect(liveWarnings(fast, 'conditions')).toEqual([])
  })
})

describe('live run exits', () => {
  const withExits = (takeProfitPct: number | null, stopLossPct: number | null) => ({ ...spec, exits: { ...spec.exits, takeProfitPct, stopLossPct } })

  it('refuses to start without a take profit or a stop loss, and says why', () => {
    for (const m of [mode(true), mode(false)]) {
      expect(planLiveStart(withExits(null, null), m, CONFIRM_PHRASE)).toEqual({ ok: false, reason: NO_EXIT_REASON })
    }
    expect(NO_EXIT_REASON).toMatch(/take profit or a stop loss/)
    expect(planLiveStart(withExits(0.3, null), mode(true), '')).toMatchObject({ ok: true })
    expect(planLiveStart(withExits(null, 0.3), mode(true), '')).toMatchObject({ ok: true })
  })

  it('shows the actual exit values, only the ones set, never "none"', () => {
    expect(exitsText(withExits(0.3, 0.5))).toBe('take profit at +0.3% or stop loss at −0.5%')
    expect(exitsText(withExits(4, null))).toBe('take profit at +4%')
    expect(exitsText(withExits(null, 2))).toBe('stop loss at −2%')
    expect(exitsText(withExits(null, null))).toBeNull()
    for (const e of [withExits(0.3, null), withExits(null, 1), withExits(1, 1)]) expect(exitsText(e)).not.toMatch(/none/i)
  })
})

describe('demoAutoStart (DEMO_MODE: typing the phrase starts the run)', () => {
  const demoMode: ModeInfo = {
    env: 'sandbox', dryRun: false, label: 'SIMULATED', orders: { target: 'demo', url: 'sim://simulated-broker', credentials: 'none', realSends: '' },
    demo: { on: true, seed: 's', date: '2026-12-01', killSwitch: false, broker: 'b', marketData: 'm', symbols: [], clock: { now: 0, speed: 60, paused: false, dateKey: '2026-12-01', startDay: 0, mode: 'realtime' } },
  }
  it('starts on the exact phrase in demo mode only', () => {
    expect(demoAutoStart(spec, demoMode, CONFIRM_PHRASE)).toMatchObject({ ok: true, mode: 'REAL', confirm: CONFIRM_PHRASE })
    expect(demoAutoStart(spec, demoMode, `${CONFIRM_PHRASE} `)).toMatchObject({ ok: true })
    for (const v of ['', 'PLACE_REAL_ORDE', 'place_real_order', 'PLACE REAL ORDER']) expect(demoAutoStart(spec, demoMode, v)).toBeNull()
  })
  it('never on a real server: there the button press sends the order', () => {
    expect(demoAutoStart(spec, mode(false), CONFIRM_PHRASE)).toBeNull()
    expect(demoAutoStart(spec, mode(true), CONFIRM_PHRASE)).toBeNull()
    expect(demoAutoStart(spec, null, CONFIRM_PHRASE)).toBeNull()
    // A demo flag on a server whose orders do not go to the simulated broker: no auto-start either.
    expect(demoAutoStart(spec, { ...mode(false), demo: demoMode.demo }, CONFIRM_PHRASE)).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { INSTRUMENTS } from '../data/instruments'
import { FixtureFeed } from '../engine/feed'
import { MINUTE_MS } from '../engine/market'
import { createPaperRun, missesMarketTime } from '../engine/paper'
import type { PaperPosition, PaperRun } from '../engine/types'
import { hasBrokerAccess } from '../lib/session'
import { transition } from './lifecycle'
import { createStrategy, specHash } from './strategy'
import type { Strategy } from './strategy'
import type { AppState } from './types'
import { pauseAllLive } from './useApp'
import { GAP_MS, advanceRuns } from './usePaperRunner'
import { completedPaperRun } from './userData'

/** IST wall-clock time on a date. */
const ist = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return Date.parse(`${date}T00:00:00Z`) + (h * 60 + m - 330) * MINUTE_MS
}
const MON = '2026-09-14'
const TUE = '2026-09-15'
const WED = '2026-09-16'
const feed = new FixtureFeed(INSTRUMENTS)
const ctx = (now: number) => ({ now, instruments: INSTRUMENTS, newAlgoId: () => 'NCT-5555-CC', feed })

const holding = (at: number): PaperPosition => {
  const px = feed.getQuote('RELIANCE', at)!
  return { side: 'BUY', symbol: 'RELIANCE', qty: 5, entryPrice: px, entryAt: at, stopPrice: null, targetPrice: null, entryCosts: 1 }
}
/** A live strategy holding 5 RELIANCE since 10:00 Monday. */
const liveHolding = (): Strategy => {
  const s0 = createStrategy({ id: 'L', now: 1 })
  const s = { ...s0, status: 'paper_complete' as const, paper: completedPaperRun(s0.spec, ist(MON, '09:00'), feed) }
  const live = transition(s, { type: 'activate' }, ctx(ist(MON, '10:00'))).strategy
  return { ...live, live: { ...live.live!, position: holding(ist(MON, '10:00')), cursor: ist(MON, '10:30') } }
}

describe('pause, edit and deactivate with an open position', () => {
  it('closes the position as a manual exit before pausing, and resumes flat', () => {
    const at = ist(MON, '10:30')
    const paused = transition(liveHolding(), { type: 'pause' }, ctx(at)).strategy
    expect(paused.status).toBe('paused')
    expect(paused.live!.position).toBeNull()
    const t = paused.live!.trades.at(-1)!
    expect(t).toMatchObject({ exitReason: 'manual_exit', exitAt: at, qty: 5 })
    expect(t.exitPrice).toBeCloseTo(feed.getQuote('RELIANCE', at)! * 0.9995, 9)
    expect(paused.live!.events.at(-1)).toMatchObject({ kind: 'exit', reason: 'manual_exit' })
    const resumed = transition(paused, { type: 'resume' }, ctx(ist(TUE, '10:00'))).strategy
    expect(resumed).toMatchObject({ status: 'live' })
    expect(resumed.live!.position).toBeNull()
    expect(resumed.live!.cursor).toBe(ist(TUE, '10:00'))
  })

  it('closes the position before an edit ends the live run', () => {
    const edited = transition(liveHolding(), { type: 'edit' }, ctx(ist(MON, '11:00'))).strategy
    expect(edited.status).toBe('draft')
    expect(edited.live).toMatchObject({ status: 'stopped', position: null })
    expect(edited.live!.trades.at(-1)!.exitReason).toBe('manual_exit')
  })

  it('deactivate-all pauses every live strategy for real (it is saved with the strategies)', () => {
    const a = liveHolding()
    const b = { ...liveHolding(), id: 'L2', live: { ...liveHolding().live!, position: null } }
    const draft = createStrategy({ id: 'D', now: 1 })
    const s = { strategies: [a, b, draft], now: ist(MON, '10:45') } as AppState
    const out = pauseAllLive(s)
    expect(out.strategies.map(x => x.status)).toEqual(['paused', 'paused', 'draft'])
    expect(out.strategies[0].live!.trades.at(-1)!.exitReason).toBe('manual_exit')
    expect(out.strategies[2]).toBe(draft)
    expect(pauseAllLive(out)).toBe(out) // nothing left to pause
  })
})

describe('offline policy: no backfill', () => {
  const paperState = (run: PaperRun, now: number): AppState => {
    const s = createStrategy({ id: 'P', now: 1 })
    return { strategies: [{ ...s, status: 'paper_running', paper: { ...run, specHash: specHash(s.spec) } }], now } as AppState
  }
  const fast = { brokerDown: false, gapMs: Infinity }

  it('records one gap, closes the position at the first price, and does not evaluate the closed period', () => {
    const start = ist(MON, '09:15')
    const s0 = paperState(createPaperRun('x', start), start)
    const atMon = advanceRuns(s0, ist(MON, '11:00'), fast)
    const p0 = atMon.strategies[0].paper!
    const withPos = { ...atMon, strategies: [{ ...atMon.strategies[0], paper: { ...p0, position: holding(ist(MON, '10:59')) } }] }
    const reopened = ist(TUE, '11:00')
    const out = advanceRuns(withPos, reopened, { brokerDown: false })
    const run = out.strategies[0].paper!
    const added = run.events.slice(p0.events.length)
    expect(added.map(e => e.kind)).toEqual(['gap', 'exit'])
    expect(added[0].detail).toMatch(/closed from 2026-09-14 11:00 IST to 2026-09-15 11:00 IST/)
    expect(added[1].reason).toBe('gap_exit')
    expect(run.trades.at(-1)!.exitPrice).toBeCloseTo(feed.getQuote('RELIANCE', reopened)! * 0.9995, 9)
    expect(run.position).toBeNull()
    expect(run.cursor).toBe(reopened)
    expect(run.checks).toBe(p0.checks) // nothing evaluated for the closed period
    // Monday was cut short and Tuesday was entered late: neither counts; Wednesday does.
    const tue = advanceRuns(out, ist(TUE, '16:00'), fast).strategies[0].paper!
    expect(tue.tradingDaysCompleted).toBe(0)
    expect(tue.events.some(e => e.title === 'Market closed — session not counted')).toBe(true)
    const wed = advanceRuns({ ...out, strategies: [{ ...out.strategies[0], paper: tue }] }, ist(WED, '16:00'), fast).strategies[0].paper!
    expect(wed.tradingDaysCompleted).toBe(1)
  })

  it('is not a gap when the app was only closed while the market was shut', () => {
    const fri = ist('2026-09-11', '16:00')
    expect(missesMarketTime(fri, ist(MON, '09:00'))).toBe(false)
    expect(missesMarketTime(fri, ist(MON, '09:16'))).toBe(true)
    expect(missesMarketTime(ist(MON, '15:29'), ist(MON, '15:31'))).toBe(true) // the 15:30 close
    const s0 = paperState(createPaperRun('x', fri), fri)
    const out = advanceRuns(s0, ist(MON, '09:00'), { brokerDown: false }).strategies[0].paper!
    expect(out.events.filter(e => e.kind === 'gap')).toEqual([])
  })

  it('a short pause between ticks (under the gap threshold) is caught up normally', () => {
    const start = ist(MON, '10:00')
    const s0 = paperState(createPaperRun('x', start), start)
    const out = advanceRuns(s0, start + GAP_MS - 1000, { brokerDown: false }).strategies[0].paper!
    expect(out.events.filter(e => e.kind === 'gap')).toEqual([])
    expect(out.cursor).toBe(start + GAP_MS - 1000)
  })
})

describe('broker access', () => {
  it('lets a disconnected user into the app but not a new sign-up without a broker', () => {
    expect(hasBrokerAccess({ name: '', email: 'a@x.com', broker: 'Zerodha' })).toBe(true)
    expect(hasBrokerAccess({ name: '', email: 'a@x.com', broker: null, connectionLost: true })).toBe(true)
    expect(hasBrokerAccess({ name: '', email: 'a@x.com', broker: null })).toBe(false)
  })
})

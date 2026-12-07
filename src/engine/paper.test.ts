import { describe, expect, it } from 'vitest'
import { INSTRUMENTS } from '../data/instruments'
import { FixtureFeed } from './feed'
import type { MarketFeed } from './feed'
import {
  inSquareOffWindow, isMarketOpen, isTradingDay, MINUTE_MS, nextMarketOpen, tradingDaysBetween,
} from './market'
import { buildReport, createPaperRun, isRunComplete, stepPaperRun } from './paper'
import type { StepOptions } from './paper'
import { fillPrice, orderCosts } from './costs'
import { sizePosition } from './sizing'
import { preTradeChecks } from './compliance'
import type { Bar, PaperRun, RejectReason } from './types'
import { defaultSpec, specHash } from '../state/strategy'
import type { StrategySpec } from '../state/strategy'
import type { Condition } from '../state/conditions'

/** IST wall-clock time on a date (IST = UTC+05:30). */
const ist = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return Date.parse(`${date}T00:00:00Z`) + (h * 60 + m - 330) * MINUTE_MS
}
const MON = '2026-09-14'
const TUE = '2026-09-15'

/** A 1-minute feed driven by a price function: quote(t) = price(t); a bar's close is the next minute's price. */
class ScriptFeed implements MarketFeed {
  private price: (t: number) => number
  constructor(price: (t: number) => number) {
    this.price = price
  }
  getQuote(_s: string, t: number) {
    return isMarketOpen(t) ? this.price(Math.floor(t / MINUTE_MS) * MINUTE_MS) : null
  }
  getBars(_s: string, _tf: string, count: number, atTime: number): Bar[] {
    const out: Bar[] = []
    let t = Math.floor(atTime / MINUTE_MS) * MINUTE_MS - MINUTE_MS
    for (let n = 0; out.length < count && n < 6000; n++, t -= MINUTE_MS) {
      if (!isMarketOpen(t)) continue
      const o = this.price(t)
      const c = this.price(t + MINUTE_MS)
      out.unshift({ t, o, c, h: Math.max(o, c), l: Math.min(o, c), v: 1000 })
    }
    return out
  }
}

/** 99 until `at`, then `after`. */
const stepUp = (at: number, after = 101) => (t: number) => (t < at ? 99 : after)

const cross = (over: Partial<Condition> = {}): Condition => ({
  kind: 'rule', symbol: 'RELIANCE', timeframe: '1m',
  left: { kind: 'indicator', indicator: 'price', params: {} },
  comparator: 'crosses_above', right: { kind: 'value', value: 100 },
  ...over,
})
const spec = (over: Partial<StrategySpec> = {}): StrategySpec => ({
  ...defaultSpec(),
  conditions: [cross()],
  exits: { takeProfitPct: null, stopLossPct: null },
  action: { side: 'BUY', symbol: 'RELIANCE', sizing: { mode: 'fixed', qty: 10 } },
  riskCeiling: 5000,
  ...over,
})
const run = (s: StrategySpec, feed: MarketFeed, from: number, to: number, opts?: StepOptions, base?: Partial<PaperRun>) =>
  stepPaperRun({ ...createPaperRun(specHash(s), from), ...base }, s, feed, to, opts)
const kinds = (r: PaperRun) => r.events.filter(e => e.kind !== 'scan' && e.kind !== 'session').map(e => e.kind)
const rejects = (r: PaperRun): (RejectReason | undefined)[] =>
  r.events.filter(e => e.kind === 'reject').map(e => e.reason as RejectReason)

describe('market calendar', () => {
  it('knows the session, weekends, holidays and the square-off window', () => {
    expect(isMarketOpen(ist(MON, '09:14'))).toBe(false)
    expect(isMarketOpen(ist(MON, '09:15'))).toBe(true)
    expect(isMarketOpen(ist(MON, '15:29'))).toBe(true)
    expect(isMarketOpen(ist(MON, '15:30'))).toBe(false)
    expect(isMarketOpen(ist('2026-09-12', '11:00'))).toBe(false) // Saturday
    expect(isTradingDay(ist('2026-10-02', '11:00'))).toBe(false) // stub holiday
    expect(inSquareOffWindow(ist(MON, '14:59'))).toBe(false)
    expect(inSquareOffWindow(ist(MON, '15:00'))).toBe(true)
    expect(tradingDaysBetween(ist('2026-09-11', '10:00'), ist(TUE, '10:00'))).toBe(3) // Fri, Mon, Tue
    expect(nextMarketOpen(ist('2026-09-12', '10:00'))).toBe(ist(MON, '09:15'))
  })
})

describe('stepPaperRun', () => {
  const start = ist(MON, '09:15')

  it('fires the signal on the bar that crosses and fills at the next quote with slippage', () => {
    const { run: r } = run(spec(), new ScriptFeed(stepUp(ist(MON, '10:00'))), start, ist(MON, '10:30'))
    const signal = r.events.find(e => e.kind === 'signal')!
    expect(signal.at).toBe(ist(MON, '10:00'))
    expect(kinds(r)).toEqual(['signal', 'validation', 'sizing', 'compliance', 'fill'])
    expect(r.position).toMatchObject({ qty: 10, entryPrice: 101 * 1.0005, entryAt: ist(MON, '10:00') })
    expect(r.signals).toBe(1)
    // one scan per 1-minute bar completed since the open
    expect(r.checks).toBe(75)
  })

  it('explains scans in plain English', () => {
    const { run: r } = run(spec(), new ScriptFeed(stepUp(ist(MON, '10:00'))), start, ist(MON, '09:20'))
    expect(r.events.find(e => e.kind === 'scan')!.detail).toBe('Price was ₹99.00, below your ₹100.00; no cross on this bar.')
  })

  it('produces no events outside market hours', () => {
    const { run: r, newEvents } = run(spec(), new ScriptFeed(() => 99), ist('2026-09-12', '09:00'), ist('2026-09-13', '23:00'))
    expect(newEvents).toEqual([])
    expect(r.checks).toBe(0)
  })

  it('rejects outside the time window', () => {
    const s = spec({ window: { start: '11:00', end: '12:00', days: [1, 2, 3, 4, 5] } })
    const { run: r } = run(s, new ScriptFeed(stepUp(ist(MON, '10:00'))), start, ist(MON, '10:30'))
    expect(rejects(r)).toEqual(['outside_window'])
    expect(r.position).toBeNull()
  })

  it('rejects in the square-off window', () => {
    const { run: r } = run(spec(), new ScriptFeed(stepUp(ist(MON, '15:05'))), start, ist(MON, '15:20'))
    expect(rejects(r)).toEqual(['square_off_window'])
  })

  it('suppresses a duplicate signal within 30 seconds', () => {
    const at = ist(MON, '10:00')
    const { run: r } = run(spec(), new ScriptFeed(stepUp(at)), start, ist(MON, '10:05'), {}, { lastSignalAt: at - 10_000 })
    expect(rejects(r)).toEqual(['duplicate'])
  })

  it('allows one open position per strategy (no pyramiding)', () => {
    const s = spec({ conditions: [cross({ comparator: 'is_above' })] })
    const { run: r } = run(s, new ScriptFeed(stepUp(ist(MON, '10:00'))), start, ist(MON, '10:03'))
    expect(r.trades).toHaveLength(0)
    expect(r.position?.qty).toBe(10)
    expect(rejects(r)).toEqual(['position_open', 'position_open', 'position_open'])
  })

  it('rejects a fixed size above the risk ceiling and an auto size below one share', () => {
    const feed = new ScriptFeed(stepUp(ist(MON, '10:00')))
    const big = spec({ action: { side: 'BUY', symbol: 'RELIANCE', sizing: { mode: 'fixed', qty: 60 } } })
    expect(rejects(run(big, feed, start, ist(MON, '10:05')).run)).toEqual(['risk_ceiling'])
    const tiny = spec({ action: { side: 'BUY', symbol: 'RELIANCE', sizing: { mode: 'auto' } }, riskCeiling: 50 })
    expect(rejects(run(tiny, feed, start, ist(MON, '10:05')).run)).toEqual(['qty_below_one'])
  })

  it('blocks the order when a pre-trade check fails', () => {
    const opts = { session: { brokerActive: true, ipWhitelisted: true, twoFactorValid: false } }
    const { run: r } = run(spec(), new ScriptFeed(stepUp(ist(MON, '10:00'))), start, ist(MON, '10:05'), opts)
    expect(rejects(r)).toEqual(['compliance'])
    expect(r.events.find(e => e.kind === 'reject')!.detail).toContain('2FA session: fail')
  })

  it('exits at the stop-loss and books net P&L after costs', () => {
    const s = spec({ exits: { takeProfitPct: 4, stopLossPct: 2 } })
    const price = (t: number) => (t < ist(MON, '10:00') ? 99 : t < ist(MON, '11:00') ? 101 : 98)
    const { run: r } = run(s, new ScriptFeed(price), start, ist(MON, '11:30'))
    expect(r.trades).toHaveLength(1)
    const t = r.trades[0]
    expect(t).toMatchObject({ exitReason: 'stop-loss', exitAt: ist(MON, '11:00'), exitPrice: 98 * 0.9995 })
    const gross = (98 * 0.9995 - 101 * 1.0005) * 10
    expect(t.grossPnl).toBeCloseTo(gross, 2)
    expect(t.netPnl).toBeCloseTo(gross - t.costs, 2)
    expect(t.costs).toBeGreaterThan(0)
    expect(r.position).toBeNull()
  })

  it('exits at the take-profit', () => {
    const s = spec({ exits: { takeProfitPct: 4, stopLossPct: 2 } })
    const price = (t: number) => (t < ist(MON, '10:00') ? 99 : t < ist(MON, '12:00') ? 101 : 106)
    const { run: r } = run(s, new ScriptFeed(price), start, ist(MON, '12:30'))
    expect(r.trades[0]).toMatchObject({ exitReason: 'take-profit', exitAt: ist(MON, '12:00') })
    expect(r.trades[0].netPnl).toBeGreaterThan(0)
  })

  it('squares off an open position at 15:15', () => {
    const { run: r } = run(spec(), new ScriptFeed(stepUp(ist(MON, '10:00'))), start, ist(MON, '15:29'))
    expect(r.trades[0]).toMatchObject({ exitReason: 'square-off', exitAt: ist(MON, '15:15') })
  })

  it('handles SELL (short) entries with inverted exits', () => {
    const s = spec({ action: { side: 'SELL', symbol: 'RELIANCE', sizing: { mode: 'fixed', qty: 10 } }, exits: { takeProfitPct: 2, stopLossPct: null } })
    const price = (t: number) => (t < ist(MON, '10:00') ? 99 : t < ist(MON, '11:00') ? 101 : 98)
    const { run: r } = run(s, new ScriptFeed(price), start, ist(MON, '11:30'))
    expect(r.trades[0]).toMatchObject({ side: 'SELL', exitReason: 'take-profit', entryPrice: 101 * 0.9995 })
    expect(r.trades[0].grossPnl).toBeGreaterThan(0)
  })
})

describe('sizing', () => {
  const flat: Bar[] = Array.from({ length: 40 }, (_, i) => ({ t: i, o: 100, h: 101, l: 99, c: 100, v: 1 }))
  const auto = (over: Partial<StrategySpec> = {}) => spec({ action: { side: 'BUY', symbol: 'RELIANCE', sizing: { mode: 'auto' } }, ...over })

  it('caps notional value when there is no stop', () => {
    const r = sizePosition(auto(), 100, flat)
    expect(r).toMatchObject({ ok: true, riskPerShare: 100, maxQtyByRisk: 50, atrRatio: 1, finalQty: 50 })
  })

  it('uses the stop distance as risk per share', () => {
    const r = sizePosition(auto({ exits: { takeProfitPct: null, stopLossPct: 2 } }), 100, flat)
    expect(r).toMatchObject({ riskPerShare: 2, maxQtyByRisk: 2500, finalQty: 2500 })
  })

  it('reduces size when volatility is above its average, never increases it', () => {
    // last bar's range doubles → current ATR above the 20-bar mean
    const spiky = flat.map((b, i) => (i === flat.length - 1 ? { ...b, h: 110, l: 90 } : b))
    const r = sizePosition(auto(), 100, spiky)
    expect(r.atrRatio).toBeLessThan(1)
    expect(r.finalQty).toBe(Math.floor(50 * r.atrRatio))
    const calm = flat.map((b, i) => (i < 30 ? { ...b, h: 110, l: 90 } : b))
    expect(sizePosition(auto(), 100, calm).finalQty).toBe(50)
  })

  it('rejects instead of resizing', () => {
    expect(sizePosition(spec({ action: { side: 'BUY', symbol: 'X', sizing: { mode: 'fixed', qty: 51 } } }), 100, flat))
      .toMatchObject({ ok: false, reject: 'risk_ceiling', finalQty: 0 })
    expect(sizePosition(auto({ riskCeiling: 99 }), 100, flat)).toMatchObject({ ok: false, reject: 'qty_below_one' })
    expect(sizePosition(auto({ exits: { takeProfitPct: null, stopLossPct: 0.1 }, paperCapital: 100000 }), 100, flat))
      .toMatchObject({ ok: false, reject: 'insufficient_capital' })
  })
})

describe('costs and compliance', () => {
  it('applies slippage against the trader', () => {
    expect(fillPrice('BUY', 1000)).toBeCloseTo(1000.5, 10)
    expect(fillPrice('SELL', 1000)).toBeCloseTo(999.5, 10)
  })

  it('computes charges per leg', () => {
    // ₹10,000 order: brokerage min(20, 3) = 3; exchange 0.297; SEBI 0.01; GST 18% of 3.307 = 0.595
    expect(orderCosts('BUY', 10, 1000)).toEqual({ brokerage: 3, stt: 0, exchange: 0.3, sebi: 0.01, stamp: 0.3, gst: 0.6, total: 4.2 })
    expect(orderCosts('SELL', 10, 1000)).toEqual({ brokerage: 3, stt: 2.5, exchange: 0.3, sebi: 0.01, stamp: 0, gst: 0.6, total: 6.4 })
    expect(orderCosts('BUY', 100, 1000).brokerage).toBe(20)
  })

  it('reports Algo-ID as n/a in paper mode', () => {
    const base = { brokerActive: true, ipWhitelisted: true, twoFactorValid: true, algoId: null }
    expect(preTradeChecks({ ...base, mode: 'paper' }).checks[3].status).toBe('n/a (paper)')
    expect(preTradeChecks({ ...base, mode: 'live' }).ok).toBe(false)
    expect(preTradeChecks({ ...base, mode: 'live', algoId: 'A1' }).ok).toBe(true)
  })
})

describe('multi-day runs on the fixture feed', () => {
  const tcs = spec({
    conditions: [cross({ symbol: 'TCS', timeframe: '15m', left: { kind: 'indicator', indicator: 'rsi', params: { period: 14 } }, comparator: 'is_below', right: { kind: 'value', value: 45 } })],
    action: { side: 'BUY', symbol: 'TCS', sizing: { mode: 'auto' } },
    exits: { takeProfitPct: 1, stopLossPct: 0.5 },
    riskCeiling: 1500,
  })
  const from = ist(MON, '09:00')
  const to = ist('2026-09-17', '18:00')

  it('replays deterministically, in one step or many', () => {
    const a = run(tcs, new FixtureFeed(INSTRUMENTS), from, to).run
    const b = run(tcs, new FixtureFeed(INSTRUMENTS), from, to).run
    expect(b).toEqual(a)
    // stepping every 37 minutes yields the same run
    let r = createPaperRun(specHash(tcs), from)
    const feed = new FixtureFeed(INSTRUMENTS)
    for (let t = from; t < to; t += 37 * MINUTE_MS) r = stepPaperRun(r, tcs, feed, t).run
    r = stepPaperRun(r, tcs, feed, to).run
    expect(r).toEqual(a)
  })

  it('completes after three trading days and produces a report', () => {
    const r = run(tcs, new FixtureFeed(INSTRUMENTS), from, to).run
    expect(r.status).toBe('complete')
    expect(r.tradingDaysCompleted).toBe(3)
    expect(isRunComplete(r)).toBe(true)
    expect(r.events.at(-1)!.kind).toBe('complete')
    expect(r.events.at(-1)!.at).toBe(ist('2026-09-16', '15:30'))
    expect(r.position).toBeNull()
    const rep = buildReport(r)
    expect(rep.tradingDays).toBe(3)
    expect(rep.checks).toBe(3 * 24)
    expect(rep.trades).toBe(r.trades.length)
    expect(rep.trades).toBeGreaterThan(0)
    expect(rep.smallSample).toBe(rep.trades < 10)
    expect(rep.netPnl).toBeCloseTo(r.trades.reduce((s, t) => s + t.netPnl, 0), 2)
    expect(['ready', 'net_loss']).toContain(rep.verdict)
  })

  it('does not count a partial first session', () => {
    const r = run(tcs, new FixtureFeed(INSTRUMENTS), ist(MON, '11:00'), ist(TUE, '16:00')).run
    expect(r.tradingDaysCompleted).toBe(1)
    expect(buildReport(r).verdict).toBe('too_few_days')
  })

  it('reports no signals when conditions never match', () => {
    const never = spec({ conditions: [cross({ comparator: 'is_above', right: { kind: 'value', value: 1e9 } })] })
    const rep = buildReport(run(never, new FixtureFeed(INSTRUMENTS), from, to).run)
    expect(rep.verdict).toBe('no_signals')
    expect(rep.winRate).toBe(0)
  })
})

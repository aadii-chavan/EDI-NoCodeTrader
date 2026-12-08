import { describe, expect, it } from 'vitest'
import {
  FixtureFeed, INSTRUMENTS, MARKET_OPEN_MIN, MINUTE_MS, SAMPLE_STRATEGIES, createPaperRun, istDayStart, istTime,
  specHash, stepPaperRun,
} from '@nct/core'
import type { Bar, StrategyCondition, StrategySpec } from '@nct/core'
import {
  CHECK_DELAY_MS, STALE_LAG_BARS, entryCutoffAt, evaluateCheck, expectedBarTime, fetchConditionBars, lagBars, nextBoundary,
} from './armed'
import type { BarsFn } from './armed'

/** Mon 14 Sep 2026, a trading day; Tue 15 Sep the next one. */
const DAY = Date.UTC(2026, 8, 14) - 330 * MINUTE_MS
const at = (h: number, m: number, s = 0, day = DAY) => istTime(day, h * 60 + m) + s * 1000
const NEXT = DAY + 86_400_000

const rule = (over: Partial<Extract<StrategyCondition, { kind: 'rule' }>> = {}): StrategyCondition => ({
  kind: 'rule', symbol: 'TCS', timeframe: '5m',
  left: { kind: 'indicator', indicator: 'price', params: {} }, comparator: 'is_above', right: { kind: 'value', value: 1 },
  ...over,
} as StrategyCondition)
const spec = (conditions: StrategyCondition[], over: Partial<StrategySpec> = {}): StrategySpec => ({
  entryMode: 'condition', conditions, join: 'AND', window: null,
  action: { side: 'BUY', symbol: 'TCS', sizing: { mode: 'auto' } }, exits: { takeProfitPct: 0.3, stopLossPct: 0.3 },
  riskCeiling: 5000, paperCapital: 500000, ...over,
})

describe('armed timing', () => {
  it('checks at each close of the fastest timeframe, before the 15:00 cutoff', () => {
    const s = spec([rule({ timeframe: '15m' }), rule({ timeframe: '5m' })])
    expect(nextBoundary(s, at(9, 0))).toBe(at(9, 20))
    expect(nextBoundary(s, at(9, 20))).toBe(at(9, 25))
    expect(nextBoundary(s, at(9, 22, 30))).toBe(at(9, 25))
    expect(nextBoundary(s, at(14, 55))).toBeNull()
    expect(entryCutoffAt(at(11, 0))).toBe(at(15, 0))
    expect(nextBoundary(spec([rule({ timeframe: '1h' })]), at(9, 30))).toBe(at(10, 15))
  })

  it('a daily strategy is checked once, at 09:16 IST', () => {
    const s = spec([rule({ timeframe: '1D' })])
    expect(nextBoundary(s, at(8, 0))).toBe(at(9, 16))
    expect(nextBoundary(s, at(9, 16))).toBeNull()
  })

  it('knows which bar each check should see, and how far behind a bar is', () => {
    expect(expectedBarTime('5m', at(9, 25))).toBe(at(9, 20))
    expect(expectedBarTime('15m', at(9, 20))).toBe(at(15, 15, 0, istDayStart(at(9, 0)) - 3 * 86_400_000)) // Fri's last 15m bar
    expect(expectedBarTime('1D', at(9, 16, 0, NEXT))).toBe(at(9, 15)) // Monday's daily bar, seen on Tuesday
    expect(lagBars('5m', at(9, 20), at(9, 25))).toBe(0)
    expect(lagBars('5m', at(9, 15), at(9, 25))).toBe(1)
    expect(lagBars('5m', at(9, 15), at(9, 30))).toBe(2)
    expect(lagBars('5m', at(15, 25, 0, DAY), at(9, 20, 0, NEXT))).toBe(1) // last bar of yesterday, then today's first
    expect(lagBars('1D', at(9, 15, 0, DAY - 3 * 86_400_000), at(9, 16, 0, NEXT))).toBe(1)
  })
})

/** A feed of hand-made 5m bars for TCS: closes as given, one bar every 5 minutes from 09:15. */
function barsFeed(closes: number[], day = DAY): { bars: BarsFn; setLatest: (n: number) => void } {
  const all: Bar[] = closes.map((c, i) => ({ t: istTime(day, MARKET_OPEN_MIN + i * 5), o: c, h: c, l: c, c, v: 100 }))
  let latest = all.length
  return {
    setLatest: n => (latest = n),
    bars: async (_sym, _tf, count, now) => all.slice(0, latest).filter(b => b.t + 5 * MINUTE_MS <= now).slice(-count),
  }
}

describe('evaluateCheck', () => {
  it('records each side, each condition and the rule; staleness and the window apply after a match', async () => {
    const s = spec([rule({ right: { kind: 'value', value: 100 } })])
    const f = barsFeed([99, 101, 102])
    const b = at(9, 30)
    const { check } = evaluateCheck(s, await fetchConditionBars(s, f.bars, b + CHECK_DELAY_MS), [], b, b + CHECK_DELAY_MS)
    expect(check).toMatchObject({
      boundary: b, barTime: at(9, 25), matched: true, outcome: 'match', join: 'AND',
      conditions: [{ pass: true, left: { label: 'Price', value: 102 }, right: { label: 'value', value: 100 }, lagBars: 0, timeframe: '5m' }],
    })

    // The same match on a bar STALE_LAG_BARS behind (data stopped) is ignored.
    f.setLatest(2)
    const late = at(9, 30 + 5 * STALE_LAG_BARS)
    expect(evaluateCheck(s, await fetchConditionBars(s, f.bars, late), [], late, late).check.outcome).toBe('stale')

    const windowed = { ...s, window: { start: '10:00', end: '11:00', days: [1, 2, 3, 4, 5] } }
    f.setLatest(3)
    expect(evaluateCheck(windowed, await fetchConditionBars(s, f.bars, b + 2000), [], b, b + 2000).check.outcome).toBe('outside_window')
  })

  it('AND needs every condition; OR needs one', async () => {
    const yes = rule({ right: { kind: 'value', value: 100 } })
    const no = rule({ right: { kind: 'value', value: 500 } })
    const f = barsFeed([101, 101, 101])
    const b = at(9, 30)
    const run = async (s: StrategySpec) => evaluateCheck(s, await fetchConditionBars(s, f.bars, b + 2000), [], b, b + 2000).check
    expect((await run(spec([yes, no], { join: 'AND' }))).matched).toBe(false)
    const or = await run(spec([yes, no], { join: 'OR' }))
    expect(or.matched).toBe(true)
    expect(or.conditions.map(c => c.pass)).toEqual([true, false])
  })

  it('an event fires once, on the bar where it happens', async () => {
    const s = spec([rule({ comparator: 'crosses_above', right: { kind: 'value', value: 100 } })])
    const f = barsFeed([99, 101, 102])
    let seen: (number | null)[] = []
    const check = async (b: number) => {
      const r = evaluateCheck(s, await fetchConditionBars(s, f.bars, b + 2000), seen, b, b + 2000)
      seen = r.entry.eventBars
      return r.check.matched
    }
    expect(await check(at(9, 25))).toBe(true) // 09:15 at 99, 09:20 at 101: the cross is on the 09:20 bar
    expect(await check(at(9, 25))).toBe(false) // same bar again: already counted
    expect(await check(at(9, 30))).toBe(false) // 102 is still above: no new cross
  })
})

describe('parity with the paper engine', () => {
  const custom = [
    spec([rule({ comparator: 'crosses_above', right: { kind: 'indicator', indicator: 'ema', params: { period: 9 } } })]),
    spec([
      rule({ left: { kind: 'indicator', indicator: 'rsi', params: { period: 14 } }, comparator: 'is_below', right: { kind: 'value', value: 55 } }),
      rule({ timeframe: '15m', comparator: 'is_above', right: { kind: 'indicator', indicator: 'sma', params: { period: 10 } } }),
    ], { join: 'AND' }),
    spec([
      rule({ comparator: 'crosses_below', right: { kind: 'indicator', indicator: 'vwap', params: {} } }),
      rule({ symbol: 'INFY', comparator: 'rises_by_pct', right: { kind: 'value', value: 0.2 }, lookback: 3 }),
    ], { join: 'OR' }),
    spec([{ kind: 'compare', symbol: 'TCS', symbol2: 'INFY', timeframe: '5m', comparator: 'rises_by_pct', pct: 0.05 } as StrategyCondition]),
  ]
  const cases: [string, StrategySpec][] = [
    ...SAMPLE_STRATEGIES.map(s => [s.name, s.spec] as [string, StrategySpec]),
    ...custom.map((s, i) => [`custom ${i + 1}`, s] as [string, StrategySpec]),
  ]

  for (const [name, s] of cases) {
    it(`the live check judges every evaluation exactly as the paper engine: ${name}`, async () => {
      const feed = new FixtureFeed(INSTRUMENTS)
      const from = at(9, 15)
      const to = at(15, 0)
      const { run } = stepPaperRun(createPaperRun(specHash(s), from), s, feed, to)
      const scans = run.events.filter(e => e.kind === 'scan')
      expect(scans.length).toBeGreaterThan(0)

      const bars: BarsFn = async (sym, tf, count, now) => feed.getBars(sym, tf, count, now)
      let seen: (number | null)[] = []
      let boundary: number | null = nextBoundary(s, from)
      const live: { at: number; pass: boolean; detail: string }[] = []
      while (boundary !== null) {
        const r = evaluateCheck(s, await fetchConditionBars(s, bars, boundary + CHECK_DELAY_MS), seen, boundary, boundary + CHECK_DELAY_MS)
        seen = r.entry.eventBars
        const detail = r.entry.results.map((x, i) => (r.entry.results.length > 1 ? `${i + 1}. ` : '') + x.text).join(' ')
        live.push({ at: boundary, pass: r.entry.pass, detail })
        boundary = nextBoundary(s, boundary)
      }
      // The paper engine also evaluates at 15:00 and after (signals there are refused by the square-off window); live runs stop at 15:00.
      const paper = scans.filter(e => e.at < at(15, 0)).map(e => ({ at: e.at, pass: e.title.includes('conditions met'), detail: e.detail }))
      // The paper engine keeps only its latest scan events (MAX_SCAN_EVENTS): compare the ones it kept.
      const kept = new Set(paper.map(p => p.at))
      expect(live.filter(l => kept.has(l.at))).toEqual(paper)
      // Every paper evaluation before the cutoff had a live check at the same close, and no more.
      expect(live.at(-1)!.at).toBe(paper.at(-1)!.at)
    })
  }
})

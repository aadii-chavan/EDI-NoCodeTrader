import { describe, expect, it } from 'vitest'
import {
  FixtureFeed, INSTRUMENTS, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MINUTE_MS, aggregate, buildReport, createPaperRun,
  defaultSpec, istDayStart, istTime, specHash, stepPaperRun,
} from '@nct/core'
import type { Bar } from '@nct/core'
import { tradingDays } from './dhan/candles'
import type { Instrument } from './dhan/candles'
import { lastCompletedSessions, paperRunOnRealData, specSymbols } from './paperRun'

const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) - 330 * MINUTE_MS

describe('lastCompletedSessions', () => {
  it('ends at the last close and spans three trading sessions', () => {
    // Wed 9 Sep 2026 at 12:00: today is still open, so the window is Fri 4 – Tue 8 Sep.
    const w = lastCompletedSessions(istTime(day(2026, 9, 9), 12 * 60))
    expect(w).toEqual({ start: istTime(day(2026, 9, 4), MARKET_OPEN_MIN), end: istTime(day(2026, 9, 8), MARKET_CLOSE_MIN), sessions: 3 })
    // After the close, today counts.
    expect(lastCompletedSessions(istTime(day(2026, 9, 9), MARKET_CLOSE_MIN)).end).toBe(istTime(day(2026, 9, 9), MARKET_CLOSE_MIN))
  })
})

describe('paperRunOnRealData', () => {
  it("gives the same run as core's runner on FixtureFeed when the candles are the fixture's", async () => {
    const fixture = new FixtureFeed(INSTRUMENTS)
    const store = {
      async minuteDays(ins: Instrument, from: number, to: number, now: number) {
        const out = new Map<number, Bar[]>()
        for (const d of tradingDays(from, Math.min(to, istDayStart(now)))) out.set(d, fixture.minuteBars(ins.symbol, d).filter(b => b.t + MINUTE_MS <= now))
        return out
      },
      async daily(ins: Instrument, from: number, to: number, now: number) {
        return tradingDays(from, to).filter(d => istTime(d, MARKET_CLOSE_MIN) <= now).map(d => aggregate(fixture.minuteBars(ins.symbol, d)))
      },
    }
    const spec = defaultSpec('WIPRO', 498)
    expect(specSymbols(spec)).toEqual(['WIPRO'])
    const now = istTime(day(2026, 9, 10), 10 * 60) // window: Mon 7 – Wed 9 Sep 2026
    const instruments = INSTRUMENTS.map((i, k) => ({ symbol: i.symbol, securityId: k + 1 }))
    const r = await paperRunOnRealData(spec, { client: { env: 'live', ltp: async () => new Map() }, store, instruments }, now)

    const expected = stepPaperRun(createPaperRun(specHash(spec), r.window.start, { targetTradingDays: 3 }), spec, fixture, r.window.end).run
    expect(r.run).toEqual(expected)
    expect(r.report).toEqual(buildReport(expected))
    expect(r.run.status).toBe('complete')
    expect(r.lastClose).toEqual({ symbol: 'WIPRO', price: fixture.getBars('WIPRO', '1D', 1, r.window.end)[0].c, at: istTime(day(2026, 9, 9), MARKET_OPEN_MIN) })
  })
})

import { describe, expect, it } from 'vitest'
import { FixtureFeed, INSTRUMENTS, MARKET_CLOSE_MIN, MINUTE_MS, aggregate, istDayStart, istTime } from '@nct/core'
import type { Bar } from '@nct/core'
import { DhanMarket } from './market'
import { tradingDays } from './dhan/candles'
import type { Instrument } from './dhan/candles'

/** Mon 14 Sep 2026. */
const DAY = Date.UTC(2026, 8, 14) - 330 * MINUTE_MS
const at = (h: number, m: number, s = 0) => istTime(DAY, h * 60 + m) + s * 1000

/** A candle store over FixtureFeed's minutes that records each fetch (no network). */
function store(fixture: FixtureFeed) {
  const calls: string[] = []
  return {
    calls,
    async minuteDays(ins: Instrument, from: number, to: number, now: number) {
      calls.push(`1m ${ins.symbol} ${tradingDays(from, Math.min(to, istDayStart(now))).length}d`)
      const out = new Map<number, Bar[]>()
      for (const d of tradingDays(from, Math.min(to, istDayStart(now)))) out.set(d, fixture.minuteBars(ins.symbol, d).filter(b => b.t + MINUTE_MS <= now))
      return out
    },
    async daily(ins: Instrument, from: number, to: number, now: number) {
      calls.push(`1D ${ins.symbol}`)
      return tradingDays(from, to).filter(d => istTime(d, MARKET_CLOSE_MIN) <= now).map(d => aggregate(fixture.minuteBars(ins.symbol, d)))
    },
  }
}

describe('DhanMarket bars for armed checks', () => {
  it('refreshes only today, and only when the minute that just closed is missing; bars match the paper feed', async () => {
    const fixture = new FixtureFeed(INSTRUMENTS)
    const s = store(fixture)
    let clock = at(10, 0, 30)
    const market = new DhanMarket({
      client: { env: 'live', ltp: async () => new Map() }, store: s,
      instruments: async () => INSTRUMENTS.map((i, k) => ({ symbol: i.symbol, securityId: 1000 + k })),
    })
    await market.prepare(['TCS'], [{ timeframe: '5m', count: 60 }], clock)
    const primeCalls = s.calls.length
    expect(primeCalls).toBeGreaterThan(0)

    clock = at(10, 5, 2)
    const bars = await market.latestBars('TCS', '5m', 30, clock)
    expect(s.calls.slice(primeCalls)).toEqual(['1m TCS 1d']) // today only, once
    expect(bars.at(-1)!.t).toBe(at(10, 0))
    expect(bars).toEqual(fixture.getBars('TCS', '5m', 30, clock))

    await market.latestBars('TCS', '5m', 30, at(10, 5, 4))
    await market.latestBars('TCS', '15m', 10, at(10, 5, 5))
    expect(s.calls.slice(primeCalls)).toEqual(['1m TCS 1d']) // already fresh: no more requests
  })
})

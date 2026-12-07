import { describe, expect, it } from 'vitest'
import {
  FixtureFeed, INSTRUMENTS, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MINUTE_MS, aggregate, istDayStart, istTime,
  isTradingDay, previousTradingDay,
} from '@nct/core'
import type { Bar, Timeframe } from '@nct/core'
import { DhanFeed, historyNeeds } from './DhanFeed'
import { tradingDays } from './candles'
import type { Instrument } from './candles'
import { makeError } from './errors'

/** A CandleStore serving FixtureFeed's own 1-minute paths, so DhanFeed and FixtureFeed see identical data. */
function fixtureStore(fixture: FixtureFeed) {
  const calls: string[] = []
  return {
    calls,
    async minuteDays(ins: Instrument, from: number, to: number, now: number) {
      calls.push(`1m ${ins.symbol}`)
      const out = new Map<number, Bar[]>()
      for (const d of tradingDays(from, Math.min(to, istDayStart(now)))) {
        out.set(d, fixture.minuteBars(ins.symbol, d).filter(b => b.t + MINUTE_MS <= now))
      }
      return out
    },
    async daily(ins: Instrument, from: number, to: number, now: number) {
      return tradingDays(from, to)
        .filter(d => istTime(d, MARKET_CLOSE_MIN) <= now)
        .map(d => aggregate(fixture.minuteBars(ins.symbol, d)))
    },
  }
}

const IDS: Instrument[] = INSTRUMENTS.map((i, k) => ({ symbol: i.symbol, securityId: 1000 + k }))
const noLtp = { env: 'live' as const, ltp: async () => new Map<number, number>() }

/** Fri 11 Sep 2026, after the close. */
const LAST = Date.UTC(2026, 8, 11) - 330 * MINUTE_MS
const NOW = istTime(LAST, MARKET_CLOSE_MIN + 60)

async function primed() {
  const fixture = new FixtureFeed(INSTRUMENTS)
  const feed = new DhanFeed(noLtp, fixtureStore(fixture), IDS, { intradayDays: 12, dailyDays: 90 })
  await feed.prime(['WIPRO', 'HDFC BANK'], NOW)
  return { fixture, feed }
}

describe('DhanFeed aggregation', () => {
  it('returns exactly what FixtureFeed returns for every timeframe, from the same 1-minute data', async () => {
    const { fixture, feed } = await primed()
    const counts: Record<Timeframe, number> = { '1m': 400, '5m': 150, '15m': 60, '1h': 30, '1D': 40 }
    let day = LAST
    for (let k = 0; k < 4; k++, day = previousTradingDay(day)) {
      for (const minute of [MARKET_OPEN_MIN - 1, MARKET_OPEN_MIN, MARKET_OPEN_MIN + 1, 10 * 60 + 7, 12 * 60, 15 * 60 + 14, 15 * 60 + 15, MARKET_CLOSE_MIN, 20 * 60]) {
        const at = istTime(day, minute) + 17_000
        for (const sym of ['WIPRO', 'HDFC BANK']) {
          for (const tf of Object.keys(counts) as Timeframe[]) {
            expect(feed.getBars(sym, tf, counts[tf], at), `${sym} ${tf} ${new Date(at).toISOString()}`).toEqual(fixture.getBars(sym, tf, counts[tf], at))
          }
          expect(feed.getQuote(sym, at)).toBe(fixture.getQuote(sym, at))
        }
      }
    }
  })
})

describe('atTime', () => {
  it('never returns a bar that had not closed by atTime', async () => {
    const { feed } = await primed()
    for (let m = MARKET_OPEN_MIN; m <= MARKET_CLOSE_MIN; m += 7) {
      const at = istTime(LAST, m) + 31_000
      for (const [tf, span] of [['1m', 1], ['5m', 5], ['15m', 15], ['1h', 60]] as const) {
        const bars = feed.getBars('WIPRO', tf, 50, at)
        const lastBar = bars.at(-1)!
        expect(Math.min(lastBar.t + span * MINUTE_MS, istTime(lastBar.t, MARKET_CLOSE_MIN))).toBeLessThanOrEqual(at)
      }
      const daily = feed.getBars('WIPRO', '1D', 5, at)
      expect(istDayStart(daily.at(-1)!.t)).toBe(at >= istTime(LAST, MARKET_CLOSE_MIN) ? LAST : previousTradingDay(LAST))
    }
  })

  it('builds the daily bar of a closed session from its 1-minute bars when Dhan has none yet', async () => {
    const fixture = new FixtureFeed(INSTRUMENTS)
    const store = fixtureStore(fixture)
    const feed = new DhanFeed(noLtp, { ...store, daily: async () => [] }, IDS, { intradayDays: 3, dailyDays: 10 })
    await feed.prime(['TCS'], NOW)
    expect(feed.getBars('TCS', '1D', 1, NOW)).toEqual(fixture.getBars('TCS', '1D', 1, NOW))
  })
})

describe('polling', () => {
  /** Mon 14 Sep 2026, a trading day. */
  const DAY = Date.UTC(2026, 8, 14) - 330 * MINUTE_MS

  function live(env: 'live' | 'sandbox', ltp: (ids: number[]) => Promise<Map<number, number>>) {
    let clock = istTime(DAY, 10 * 60) + 5_000
    const fixture = new FixtureFeed(INSTRUMENTS)
    const store = fixtureStore(fixture)
    const logs: string[] = []
    const ltpCalls: number[][] = []
    const client = { env, ltp: async (_s: string, ids: number[]) => { ltpCalls.push(ids); return ltp(ids) } }
    const feed = new DhanFeed(client, store, IDS, { intradayDays: 2, dailyDays: 10, now: () => clock, log: m => logs.push(m) })
    return { feed, store, logs, ltpCalls, setClock: (t: number) => { clock = t }, get clock() { return clock } }
  }

  it('polls LTP for all symbols in one request and refreshes 1-minute candles once per closed minute', async () => {
    const h = live('live', async ids => new Map(ids.map(id => [id, 500 + id])))
    await h.feed.prime(['WIPRO', 'TCS'], h.clock)
    h.store.calls.length = 0
    await h.feed.tick()
    expect(h.ltpCalls).toEqual([[1005, 1001]])
    expect(h.store.calls).toEqual(['1m WIPRO', '1m TCS'])
    expect(h.feed.lastQuote('WIPRO')).toEqual({ price: 1505, at: h.clock })

    h.setClock(h.clock + 1000) // same minute: no candle refresh
    await h.feed.tick()
    expect(h.store.calls).toHaveLength(2)

    h.setClock(istTime(DAY, 10 * 60 + 1) + 4_000) // 10:00 has closed and the grace period has passed
    await h.feed.tick()
    expect(h.store.calls).toHaveLength(4)
    expect(h.feed.getBars('WIPRO', '1m', 1, h.clock)[0].t).toBe(istTime(DAY, 10 * 60))
    // The forming 10:01 minute is not loaded, so the quote is the polled LTP.
    expect(h.feed.getQuote('WIPRO', h.clock)).toBe(1505)
  })

  it('does nothing outside market hours', async () => {
    const h = live('live', async () => new Map())
    await h.feed.prime(['WIPRO'], h.clock)
    h.store.calls.length = 0
    h.setClock(istTime(DAY, 8 * 60))
    await h.feed.tick()
    h.setClock(istTime(DAY + 6 * 86_400_000, 11 * 60)) // Sunday
    expect(isTradingDay(h.clock)).toBe(false)
    await h.feed.tick()
    expect(h.ltpCalls).toHaveLength(0)
    expect(h.store.calls).toHaveLength(0)
  })

  it('turns LTP polling off once in the sandbox, but keeps refreshing candles', async () => {
    const h = live('sandbox', async () => { throw makeError('unavailable', 'not in sandbox', { endpoint: 'ltp' }) })
    await h.feed.prime(['WIPRO'], h.clock)
    await h.feed.tick()
    h.setClock(h.clock + 60_000)
    await h.feed.tick()
    expect(h.ltpCalls).toHaveLength(1)
    expect(h.logs.filter(l => l.includes('LTP polling off'))).toHaveLength(1)
    expect(h.store.calls.filter(c => c === '1m WIPRO').length).toBeGreaterThanOrEqual(3)
  })
})

describe('historyNeeds', () => {
  it('sizes 1-minute sessions from intraday requests and daily days from 1D requests', () => {
    expect(historyNeeds([{ timeframe: '1h', count: 70 }], 3)).toMatchObject({ intradayDays: 3 + 10 + 1 })
    expect(historyNeeds([{ timeframe: '1D', count: 245 }], 3).dailyDays).toBeGreaterThanOrEqual(365)
  })
})

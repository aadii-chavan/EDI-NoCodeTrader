/**
 * DEMO_MODE: figures for the web app's strategy cards, computed from the
 * seeded simulated market data. Nothing here is typed in by hand:
 *
 *  - backtest: core's own paper engine (createPaperRun -> stepPaperRun ->
 *    buildReport) over the last completed sessions on the replay clock,
 *    cached per strategy and window (the past doesn't change);
 *  - today: the traded stock's 1-minute closes so far this session on the
 *    replay clock, its last price and the change from the previous close.
 */
import { MARKET_OPEN_MIN, buildReport, createPaperRun, istDayStart, istParts, istTime, isMarketOpen, specHash, stepPaperRun } from '@nct/core'
import type { Strategy } from '@nct/core'
import { lastCompletedSessions } from '../paperRun'
import type { SimulatedMarketData } from './marketData'

export const BACKTEST_SESSIONS = 10
const SPARK_POINTS = 60

export type StrategyStats = {
  id: string
  symbol: string
  backtest: { sessions: number; from: number; to: number; trades: number; winRate: number; netPnl: number; maxDrawdown: number; signals: number }
  today: { dateKey: string; open: boolean; last: number | null; prevClose: number | null; changePct: number | null; spark: number[]; at: number }
}

/** Evenly spaced picks so a session of 1-minute closes fits a small sparkline; the last point is always kept. */
export function downsample(xs: readonly number[], n = SPARK_POINTS): number[] {
  if (xs.length <= n) return [...xs]
  const out: number[] = []
  for (let i = 0; i < n - 1; i++) out.push(xs[Math.floor((i * (xs.length - 1)) / (n - 1))])
  out.push(xs[xs.length - 1])
  return out
}

export class StrategyStatsService {
  private readonly cache = new Map<string, StrategyStats['backtest']>()
  private readonly market: SimulatedMarketData
  constructor(market: SimulatedMarketData) {
    this.market = market
  }

  backtest(st: Strategy, now: number): StrategyStats['backtest'] {
    const w = lastCompletedSessions(now, BACKTEST_SESSIONS)
    const key = `${specHash(st.spec)}:${w.end}`
    const hit = this.cache.get(key)
    if (hit) return hit
    const { run } = stepPaperRun(createPaperRun(specHash(st.spec), w.start, { targetTradingDays: BACKTEST_SESSIONS }), st.spec, this.market, w.end)
    const r = buildReport(run)
    const v = { sessions: BACKTEST_SESSIONS, from: w.start, to: w.end, trades: r.trades, winRate: r.winRate, netPnl: r.netPnl, maxDrawdown: r.maxDrawdown, signals: r.signals }
    this.cache.set(key, v)
    return v
  }

  today(symbol: string, now: number): StrategyStats['today'] {
    const open = isMarketOpen(now)
    // Before the open (or on a day off) the latest session is the previous one: show that.
    const sessionStart = istTime(istDayStart(now), MARKET_OPEN_MIN)
    const bars = this.market.getBars(symbol, '1m', 375, now)
    const since = now >= sessionStart ? sessionStart : 0
    let shown = bars.filter(b => b.t >= since)
    if (!shown.length && bars.length) {
      const lastDay = istParts(bars[bars.length - 1].t).dateKey
      shown = bars.filter(b => istParts(b.t).dateKey === lastDay)
    }
    const closes = shown.map(b => b.c)
    const last = this.market.getQuote(symbol, now) ?? closes.at(-1) ?? null
    // The change is against the close before the session shown (before the open, that is the previous session).
    const prevClose = this.market.previousClose(symbol, shown[0]?.t ?? now)
    const changePct = last !== null && prevClose ? Math.round(((last - prevClose) / prevClose) * 10_000) / 100 : null
    return { dateKey: istParts(now).dateKey, open, last, prevClose, changePct, spark: downsample(closes), at: now }
  }

  all(strategies: readonly Strategy[], now: number): StrategyStats[] {
    return strategies.map(st => ({ id: st.id, symbol: st.spec.action.symbol, backtest: this.backtest(st, now), today: this.today(st.spec.action.symbol, now) }))
  }
}

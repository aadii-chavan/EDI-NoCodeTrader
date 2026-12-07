/**
 * A paper run of a strategy on real Dhan data, using core's runner
 * (createPaperRun -> stepPaperRun -> buildReport) and a DhanFeed. Shared by
 * the paper:real script and POST /runs. Paper only: the only Dhan calls are
 * market-data requests.
 */
import {
  MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MIN_PAPER_DAYS, SIZING_BARS, buildReport, createPaperRun, fastestTimeframe,
  historyFor, istDayStart, istTime, isTradingDay, previousTradingDay, specHash, stepPaperRun,
} from '@nct/core'
import type { PaperReport, PaperRun, StrategySpec } from '@nct/core'
import type { CandleStore, Instrument } from './dhan/candles'
import type { DhanClient } from './dhan/client'
import { DhanFeed, historyNeeds } from './dhan/DhanFeed'

export type RunWindow = { start: number; end: number; sessions: number }

/** The last `sessions` trading sessions (core calendar) that closed by `now`: first open to last close. */
export function lastCompletedSessions(now: number, sessions = MIN_PAPER_DAYS): RunWindow {
  let day = isTradingDay(now) && now >= istTime(now, MARKET_CLOSE_MIN) ? istDayStart(now) : previousTradingDay(now)
  const end = istTime(day, MARKET_CLOSE_MIN)
  for (let k = 1; k < sessions; k++) day = previousTradingDay(day)
  return { start: istTime(day, MARKET_OPEN_MIN), end, sessions }
}

/** Every symbol a spec reads or trades. */
export function specSymbols(spec: StrategySpec): string[] {
  return [...new Set([spec.action.symbol, ...spec.conditions.flatMap(c => (c.kind === 'compare' ? [c.symbol, c.symbol2] : [c.symbol]))])]
}

export type LastClose = { symbol: string; price: number; at: number }

export type RealPaperResult = {
  run: PaperRun
  report: PaperReport
  window: RunWindow
  /** The traded symbol's close at the end of the window (its last completed session). */
  lastClose: LastClose | null
}

export type RealPaperDeps = {
  client: Pick<DhanClient, 'ltp' | 'env'>
  store: Pick<CandleStore, 'minuteDays' | 'daily'>
  /** Dhan security IDs for (at least) the spec's symbols. */
  instruments: Instrument[]
  log?: (m: string) => void
}

export async function paperRunOnRealData(spec: StrategySpec, deps: RealPaperDeps, now: number, sessions = MIN_PAPER_DAYS): Promise<RealPaperResult> {
  const window = lastCompletedSessions(now, sessions)
  const needs = historyNeeds([
    ...spec.conditions.map(c => ({ timeframe: c.timeframe, count: historyFor(c) })),
    { timeframe: fastestTimeframe(spec), count: SIZING_BARS },
    { timeframe: '1m' as const, count: 1 },
  ], sessions)
  // A feed per run: its history is exactly what this run loaded, whatever else the server is doing.
  const feed = new DhanFeed(deps.client, deps.store, deps.instruments, { ...needs, log: deps.log })
  await feed.prime(specSymbols(spec), now)

  const { run } = stepPaperRun(createPaperRun(specHash(spec), window.start, { targetTradingDays: sessions }), spec, feed, window.end)
  const sym = spec.action.symbol
  const bar = feed.getBars(sym, '1D', 1, window.end)[0] ?? feed.getBars(sym, '1m', 1, window.end)[0]
  return {
    run,
    report: buildReport(run),
    window,
    lastClose: bar ? { symbol: sym, price: bar.c, at: bar.t } : null,
  }
}

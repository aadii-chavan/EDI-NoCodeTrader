/**
 * DEMO_MODE: what a strategy card shows from GET /demo/strategy-stats (pure,
 * tested). Every figure comes from the server's simulated data and every
 * label says so: a backtest on seeded data is not a real result.
 */
import { inr, numIN, rupees } from '@nct/core'
import type { DemoStatsAnswer, DemoStrategyStats } from './api'

export type DemoCard = {
  symbol: string
  pnl: string
  up: boolean
  down: boolean
  pnlLabel: string
  /** "20 trades · 35% wins · max drawdown ₹4,210", or "No signal in 10 sessions". */
  detail: string
  /** The 120 × 40 sparkline of today's simulated 1-minute closes. */
  spark: string
  sparkLabel: string
  quote: string
  change: string
  changeUp: boolean
  changeDown: boolean
  /** The replay market is open: the price is moving. */
  live: boolean
}

export function sparkPoints(closes: readonly number[], w = 120, h = 40): string {
  if (closes.length < 2) return ''
  const lo = Math.min(...closes)
  const hi = Math.max(...closes)
  return closes.map((c, k) => `${((k * w) / (closes.length - 1)).toFixed(1)},${(h - 4 - ((c - lo) / (hi - lo || 1)) * (h - 8)).toFixed(1)}`).join(' ')
}

const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + inr(Math.abs(Math.round(n)))

export function demoCard(s: DemoStrategyStats): DemoCard {
  const b = s.backtest
  const t = s.today
  const pct = t.changePct
  return {
    symbol: s.symbol,
    pnl: signed(b.netPnl),
    up: b.netPnl > 0,
    down: b.netPnl < 0,
    pnlLabel: `Backtest · last ${b.sessions} sessions · simulated data`,
    detail: b.trades === 0
      ? `No signal in ${b.sessions} sessions`
      : `${b.trades} ${b.trades === 1 ? 'trade' : 'trades'} · ${Math.round(b.winRate * 100)}% wins · max drawdown ${inr(Math.round(b.maxDrawdown))}`,
    spark: sparkPoints(t.spark),
    sparkLabel: `${s.symbol} today on the demo's replay clock (simulated market data)`,
    quote: t.last === null ? '—' : rupees(t.last),
    change: pct === null ? '' : `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${numIN(Math.abs(pct), 2, 2)}% today`,
    changeUp: (pct ?? 0) > 0,
    changeDown: (pct ?? 0) < 0,
    live: t.open,
  }
}

export type DemoSummary = { label: string; value: string; pos: boolean }[]

/** The summary strip: the backtests together, labelled as simulated. */
export function demoSummary(a: DemoStatsAnswer): DemoSummary {
  const net = a.strategies.reduce((x, s) => x + s.backtest.netPnl, 0)
  const trades = a.strategies.reduce((x, s) => x + s.backtest.trades, 0)
  const wins = a.strategies.reduce((x, s) => x + Math.round(s.backtest.winRate * s.backtest.trades), 0)
  const winning = a.strategies.filter(s => s.backtest.netPnl > 0).length
  return [
    { label: `Backtest net P&L · ${a.sessions} sessions · simulated`, value: signed(net), pos: net > 0 },
    { label: 'Backtest trades · simulated', value: String(trades), pos: false },
    { label: 'Backtest win rate · simulated', value: trades ? `${Math.round((wins / trades) * 100)}%` : '—', pos: false },
    { label: 'Samples in profit', value: `${winning} of ${a.strategies.length}`, pos: false },
  ]
}

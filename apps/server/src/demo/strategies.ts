/**
 * The demo's sample strategies, in core's Strategy shape, so the web app can
 * import them into "Your Strategies" as ordinary drafts and the showcase can
 * run them through the live runner. Every one is a plain BUY with a take
 * profit and a stop loss (a live run needs at least one), on a stock core
 * lists, and passes core's validateSpec.
 */
import { DEFAULT_PAPER_CAPITAL } from '@nct/core'
import type { Strategy, StrategyCondition, StrategySpec } from '@nct/core'

/** Fixed timestamps: the samples are the same on every machine and every reset. */
const CREATED = Date.parse('2026-11-30T18:00:00+05:30')

const price = { kind: 'indicator', indicator: 'price', params: {} } as const

const spec = (symbol: string, conditions: StrategyCondition[], exits: StrategySpec['exits']): StrategySpec => ({
  entryMode: 'condition', conditions, join: 'AND', window: null,
  action: { side: 'BUY', symbol, sizing: { mode: 'auto' } },
  exits, riskCeiling: 2000, paperCapital: DEFAULT_PAPER_CAPITAL,
})

const strategy = (id: string, name: string, s: StrategySpec): Strategy => ({
  id, name, spec: s, status: 'draft', paper: null, live: null, algoId: null, createdAt: CREATED, updatedAt: CREATED,
})

/** RSI(14) below 30 AND price above VWAP, 1-minute chart: a dip inside an up day. */
export const RSI_VWAP = strategy('demo-rsi-vwap', 'DEMO · ICICI BANK RSI dip above VWAP', spec('ICICI BANK', [
  { kind: 'rule', symbol: 'ICICI BANK', timeframe: '1m', left: { kind: 'indicator', indicator: 'rsi', params: { period: 14 } }, comparator: 'is_below', right: { kind: 'value', value: 30 } },
  { kind: 'rule', symbol: 'ICICI BANK', timeframe: '1m', left: price, comparator: 'is_above', right: { kind: 'indicator', indicator: 'vwap', params: {} } },
], { takeProfitPct: 0.5, stopLossPct: 0.4 }))

/** EMA 9 crossing above EMA 21, 5-minute chart. */
export const EMA_CROSS = strategy('demo-ema-cross', 'DEMO · INFY EMA 9 / 21 cross', spec('INFY', [
  { kind: 'rule', symbol: 'INFY', timeframe: '5m', left: { kind: 'indicator', indicator: 'ema', params: { period: 9 } }, comparator: 'crosses_above', right: { kind: 'indicator', indicator: 'ema', params: { period: 21 } } },
], { takeProfitPct: 0.4, stopLossPct: 0.3 }))

/** Price at or under the lower Bollinger Band (20, 2) with volume above its 20-bar average, 5-minute chart. */
export const BOLLINGER_VOLUME = strategy('demo-bb-volume', 'DEMO · HDFC BANK Bollinger touch on volume', spec('HDFC BANK', [
  { kind: 'rule', symbol: 'HDFC BANK', timeframe: '5m', left: price, comparator: 'is_below', right: { kind: 'indicator', indicator: 'bbands', params: { period: 20, stdDev: 2 }, line: 'lower' } },
  { kind: 'rule', symbol: 'HDFC BANK', timeframe: '5m', left: { kind: 'indicator', indicator: 'volume', params: {} }, comparator: 'is_above', right: { kind: 'indicator', indicator: 'avg_volume', params: { period: 20 } } },
], { takeProfitPct: 0.5, stopLossPct: 0.4 }))

export const DEMO_STRATEGIES: readonly Strategy[] = [RSI_VWAP, EMA_CROSS, BOLLINGER_VOLUME]

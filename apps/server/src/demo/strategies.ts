/**
 * The demo's sample strategies, in core's Strategy shape, so the web app can
 * import them into "Your Strategies" as ordinary drafts and the showcase can
 * run them through the live runner. Every one is a plain BUY with a take
 * profit and a stop loss (a live run needs at least one), on a stock core
 * lists, and passes core's validateSpec.
 */
import { DEFAULT_PAPER_CAPITAL } from '@nct/core'
import type { Operand, Strategy, StrategyCondition, StrategySpec } from '@nct/core'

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

const ind = (indicator: string, params: Record<string, number> = {}, line?: string): Operand =>
  (line ? { kind: 'indicator', indicator, params, line } : { kind: 'indicator', indicator, params }) as Operand
const rule = (symbol: string, timeframe: string, left: Operand, comparator: string, right: Operand) =>
  ({ kind: 'rule', symbol, timeframe, left, comparator, right }) as StrategyCondition
const MACD = { fast: 12, slow: 26, signal: 9 }
const STOCH = { k: 14, d: 3, smooth: 3 }

/** MACD line crossing above its signal line, 5-minute chart. */
export const WIPRO_MACD = strategy('demo-wipro-macd', 'DEMO · WIPRO MACD signal cross', spec('WIPRO', [
  rule('WIPRO', '5m', ind('macd', MACD, 'macd'), 'crosses_above', ind('macd', MACD, 'signal')),
], { takeProfitPct: 1.5, stopLossPct: 0.8 }))

/** Price crossing above SuperTrend (10, 3), 15-minute chart: a trend flip. */
export const RELIANCE_SUPERTREND = strategy('demo-reliance-supertrend', 'DEMO · RELIANCE SuperTrend flip', spec('RELIANCE', [
  rule('RELIANCE', '15m', price, 'crosses_above', ind('supertrend', { period: 10, multiplier: 3 })),
], { takeProfitPct: 1.5, stopLossPct: 0.5 }))

/** Price crossing above VWAP, 5-minute chart. */
export const ICICI_VWAP_RECLAIM = strategy('demo-icici-vwap', 'DEMO · ICICI BANK VWAP reclaim', spec('ICICI BANK', [
  rule('ICICI BANK', '5m', price, 'crosses_above', ind('vwap')),
], { takeProfitPct: 1, stopLossPct: 0.3 }))

/** Stochastic %K crossing above %D while %K is under 20, 5-minute chart. */
export const RELIANCE_STOCH = strategy('demo-reliance-stoch', 'DEMO · RELIANCE oversold Stochastic turn', spec('RELIANCE', [
  rule('RELIANCE', '5m', ind('stoch', STOCH, 'k'), 'crosses_above', ind('stoch', STOCH, 'd')),
  rule('RELIANCE', '5m', ind('stoch', STOCH, 'k'), 'is_below', { kind: 'value', value: 20 }),
], { takeProfitPct: 1.5, stopLossPct: 0.3 }))

/** EMA 20 above SMA 50 AND price above EMA 20, 15-minute chart: buy an established up-trend. */
export const INFY_TREND = strategy('demo-infy-trend', 'DEMO · INFY trend follow (EMA 20 > SMA 50)', spec('INFY', [
  rule('INFY', '15m', ind('ema', { period: 20 }), 'is_above', ind('sma', { period: 50 })),
  rule('INFY', '15m', price, 'crosses_above', ind('ema', { period: 20 })),
], { takeProfitPct: 1.5, stopLossPct: 0.5 }))

/** RSI(14) crossing back above 30, 15-minute chart: an oversold bounce. */
export const WIPRO_RSI_BOUNCE = strategy('demo-wipro-rsi', 'DEMO · WIPRO RSI oversold bounce', spec('WIPRO', [
  rule('WIPRO', '15m', ind('rsi', { period: 14 }), 'crosses_above', { kind: 'value', value: 30 }),
], { takeProfitPct: 1, stopLossPct: 0.3 }))

/** The three the showcase runs, then six more for a fuller Strategies page. */
export const DEMO_STRATEGIES: readonly Strategy[] = [
  RSI_VWAP, EMA_CROSS, BOLLINGER_VOLUME, WIPRO_MACD, RELIANCE_SUPERTREND, ICICI_VWAP_RECLAIM, RELIANCE_STOCH, INFY_TREND, WIPRO_RSI_BOUNCE,
]

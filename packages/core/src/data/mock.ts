/**
 * Seed data: the sample strategies a first visit starts with. Market data comes from the engine's feed, and decision feeds
 * and audit rows come from paper/live runs, so none of that is stored here.
 */

import { DEFAULT_PAPER_CAPITAL } from '../state/strategy'
import type { Strategy, StrategySpec, StrategyStatus } from '../state/strategy'
import type { StrategyCondition } from '../state/conditions'

/** Sample strategies, in the same Strategy shape the app stores. */
const SAMPLE_TIME = Date.UTC(2026, 8, 1, 3, 30) // 1 Sep 2026, 09:00 IST
const sample = (
  id: string, name: string, status: StrategyStatus, conditions: StrategyCondition[],
  action: StrategySpec['action'], riskCeiling: number, extra: Partial<StrategySpec> = {},
): Strategy => ({
  id, name, status,
  spec: {
    entryMode: 'condition', conditions, join: 'AND', window: null, action,
    exits: { takeProfitPct: null, stopLossPct: null }, riskCeiling,
    paperCapital: DEFAULT_PAPER_CAPITAL, ...extra,
  },
  // 'paper_complete' samples get a genuine completed paper run from the
  // engine at first load (see seedSamples); nothing is seeded live.
  paper: null, live: null, algoId: null,
  createdAt: SAMPLE_TIME, updatedAt: SAMPLE_TIME,
})

const SAMPLE_STRATEGIES: Strategy[] = [
  sample('sample-reliance-ma', 'RELIANCE MA Cross', 'paper_complete', [{
    kind: 'rule', symbol: 'RELIANCE', timeframe: '1D',
    left: { kind: 'indicator', indicator: 'price', params: {} },
    comparator: 'crosses_above',
    right: { kind: 'indicator', indicator: 'ema', params: { period: 20 } },
  }], { side: 'BUY', symbol: 'RELIANCE', sizing: { mode: 'auto' } }, 20000),
  sample('sample-tcs-rsi', 'TCS Oversold Bounce', 'paper_complete', [{
    kind: 'rule', symbol: 'TCS', timeframe: '15m',
    left: { kind: 'indicator', indicator: 'rsi', params: { period: 14 } },
    comparator: 'is_below',
    right: { kind: 'value', value: 32 },
  }], { side: 'BUY', symbol: 'TCS', sizing: { mode: 'auto' } }, 5000,
  { exits: { takeProfitPct: 4, stopLossPct: 2 } }),
  sample('sample-wipro-volume', 'WIPRO Volume Spike', 'paper_complete', [
    {
      kind: 'rule', symbol: 'WIPRO', timeframe: '1m',
      left: { kind: 'indicator', indicator: 'volume', params: {} },
      comparator: 'crosses_above',
      right: { kind: 'indicator', indicator: 'avg_volume', params: { period: 20 }, multiplier: 2 },
    },
    {
      kind: 'rule', symbol: 'WIPRO', timeframe: '1m',
      left: { kind: 'indicator', indicator: 'price', params: {} },
      comparator: 'is_above',
      right: { kind: 'indicator', indicator: 'vwap', params: {} },
    },
  ], { side: 'BUY', symbol: 'WIPRO', sizing: { mode: 'fixed', qty: 80 } }, 5000,
  { exits: { takeProfitPct: 3, stopLossPct: 1 } }),
  sample('sample-icici-bands', 'ICICI Band Reversion', 'draft', [{
    kind: 'rule', symbol: 'ICICI BANK', timeframe: '1D',
    left: { kind: 'indicator', indicator: 'price', params: {} },
    comparator: 'crosses_below',
    right: { kind: 'indicator', indicator: 'bbands', params: { period: 20, stdDev: 2 }, line: 'lower' },
  }], { side: 'BUY', symbol: 'ICICI BANK', sizing: { mode: 'auto' } }, 12000),
]

export { SAMPLE_STRATEGIES }

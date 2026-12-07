/**
 * Seed data: the sample strategies a first visit starts with, and the demo
 * notifications. Market data comes from the engine's feed, and decision feeds
 * and audit rows come from paper/live runs, so none of that is stored here.
 */

import { DEFAULT_PAPER_CAPITAL } from '../state/strategy'
import type { Strategy, StrategySpec, StrategyStatus } from '../state/strategy'
import type { StrategyCondition } from '../state/conditions'

export type Notif = {
  time: string; tag: string; title: string; body: string
  unread: boolean; action?: string; goTo?: string
}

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

const NOTIFS: Notif[] = [
  { time: '14:58', tag: 'Session', title: 'Broker session will expire in 15 minutes', body: 'Daily session termination is mandatory. Re-authenticate with Zerodha to keep live monitoring running past 15:15.', unread: true, action: 'Re-authenticate' },
  { time: '14:22', tag: 'Paused', title: 'Strategy paused: RELIANCE MA Cross', body: 'Daily loss limit reached. No further orders will be placed today; the strategy resumes tomorrow only if you restart it.', unread: true, goTo: 'monitor' },
  { time: '13:22', tag: 'Executed', title: 'New trade executed: TCS, +₹412', body: 'Bought 11 shares at ₹4,109.60 on an RSI trigger. Exit legs attached at +4% / −2%.', unread: true, goTo: 'audit' },
  { time: '10:04', tag: 'Rejected', title: 'Duplicate signal rejected on RELIANCE', body: 'A second identical trigger arrived 29 seconds after the first. Nothing was sent to the broker; the rejection is in your audit log.', unread: false, goTo: 'audit' },
  { time: '09:04', tag: 'Connected', title: 'Broker connected for today', body: 'Zerodha session authenticated at 09:04 IST. Static IP matched the whitelist.', unread: false }
];

export { NOTIFS, SAMPLE_STRATEGIES }

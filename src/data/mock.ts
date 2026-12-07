/** Sample market + activity data carried over from the design mockup. */

import { INSTRUMENTS } from './instruments'
import { DEFAULT_PAPER_CAPITAL, strategySentence } from '../state/strategy'
import type { Strategy, StrategySpec, StrategyStatus } from '../state/strategy'
import type { Join, StrategyCondition } from '../state/conditions'

export type Sym = { s: string; n: string; p: number }
export type AuditRow = {
  ts: string; sym: string; signal: string
  decision: 'Executed' | 'Rejected'
  qty: string; tag: string; order: string; rationale: string; day: string
}
export type SentencePart = { t: string; pill: boolean }
export type Strat = {
  name: string
  status: 'Active' | 'Paused' | 'Draft'
  pnl: string; pnlLabel: string; up: boolean
  sentence: SentencePart[]
  /** Entry conditions in the engine's shape, joined left to right by `joins`. */
  conditions: StrategyCondition[]
  joins: Join[]
  /** Monitoring context — what this strategy trades and how its feed reads. */
  sym: string
  qty: number
  avgPrice: number
  trigger: string
  triggerText: string
  orderId: string
}
export type Notif = {
  time: string; tag: string; title: string; body: string
  unread: boolean; action?: string; goTo?: string
}
export type FeedEntry = { tag?: string; kind?: 'reject'; title: string; body: string }
export type FeedContext = {
  sym: string; qty: number; trigger: string; triggerText: string; orderId: string
}

/** Legacy short-key view of the instrument list (the list itself lives in data/instruments.ts). */
const SYMS: Sym[] = INSTRUMENTS.map(i => ({ s: i.symbol, n: i.name, p: i.refPrice }))
const DAYS: string[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

const AUDIT_RAW = [
  { ts: '17 Sep · 10:04:12', sym: 'RELIANCE', signal: 'Price crossed above ₹2,850', decision: 'Executed', qty: '18', tag: 'Risk OK · IP OK', order: 'NSE-8841207', rationale: 'Price printed ₹2,851.40 on the 1-minute close, clearing the ₹2,850 trigger. Volatility-adjusted size came to 18 shares — ₹51,325 notional, ₹4,780 of risk against your ₹5,000 ceiling. Static IP matched the whitelist and the 2FA session was 6 minutes old, so the order was released to the broker immediately.', day: '17 Sep' },
  { ts: '17 Sep · 10:04:41', sym: 'RELIANCE', signal: 'Duplicate trigger within 30s', decision: 'Rejected', qty: '—', tag: 'Duplicate guard', order: '', rationale: 'A second identical trigger arrived 29 seconds after the first. The duplicate-signal window is 30 seconds, so this signal was rejected before sizing. No order was sent. The rejection is logged here permanently and counts against nothing — your position is unchanged.', day: '17 Sep' },
  { ts: '17 Sep · 13:22:08', sym: 'TCS', signal: 'RSI fell below 32', decision: 'Executed', qty: '11', tag: 'Risk OK · 2FA OK', order: 'NSE-8841944', rationale: '14-period RSI printed 31.6, below your 32 threshold. Sizing produced 11 shares (₹45,320 notional) with ₹4,110 of modelled risk. All four compliance checks passed.', day: '17 Sep' },
  { ts: '17 Sep · 14:58:30', sym: 'INFY', signal: 'Computed size breached ceiling', decision: 'Rejected', qty: '—', tag: 'Risk ceiling', order: '', rationale: 'The trigger was valid, but the volatility-adjusted quantity implied ₹6,240 of risk — above your ₹5,000 per-trade ceiling. The engine does not silently resize. The signal was rejected and no order was placed.', day: '17 Sep' },
  { ts: '16 Sep · 09:47:55', sym: 'HDFC BANK', signal: '20/50 MA crossover (bullish)', decision: 'Executed', qty: '26', tag: 'Risk OK · IP OK', order: 'NSE-8833102', rationale: 'The 20-period moving average crossed above the 50-period on the 5-minute series. Realised volatility was low that session, so sizing allowed 26 shares at ₹1,688.20 — ₹3,910 of risk, comfortably inside the ceiling.', day: '16 Sep' },
  { ts: '16 Sep · 11:15:03', sym: 'WIPRO', signal: 'Volume spiked 2.4× average', decision: 'Executed', qty: '84', tag: 'Risk OK · 2FA OK', order: 'NSE-8833618', rationale: 'Traded volume on the 1-minute bar reached 2.4× the 20-bar average while price held above VWAP. 84 shares at ₹497.80; ₹4,620 of risk.', day: '16 Sep' },
  { ts: '16 Sep · 14:31:19', sym: 'ICICI BANK', signal: 'Price fell below ₹1,240', decision: 'Rejected', qty: '—', tag: 'Outside time window', order: '', rationale: 'The trigger fired at 14:31, outside your 09:20–14:00 run window. Signals outside the window are never acted on, only recorded.', day: '16 Sep' },
  { ts: '15 Sep · 09:52:40', sym: 'RELIANCE', signal: 'SuperTrend flipped to buy', decision: 'Executed', qty: '17', tag: 'Risk OK · IP OK', order: 'NSE-8826455', rationale: 'SuperTrend (10, 3) flipped to the buy side at ₹2,842.10. Sizing gave 17 shares; ₹4,840 of risk. Take-profit at 4% and stop-loss at 2% were attached as broker-side orders in the same request.', day: '15 Sep' },
  { ts: '15 Sep · 12:09:11', sym: 'TCS', signal: 'MACD histogram turned positive', decision: 'Executed', qty: '9', tag: 'Risk OK · 2FA OK', order: 'NSE-8826901', rationale: 'MACD (12, 26, 9) histogram crossed zero from below. 9 shares at ₹4,109.60; ₹3,270 of risk.', day: '15 Sep' },
  { ts: '15 Sep · 15:04:57', sym: 'INFY', signal: 'Price crossed above ₹1,585', decision: 'Rejected', qty: '—', tag: 'Square-off window', order: '', rationale: 'The signal arrived inside the 15:00–15:30 intraday square-off window, when new intraday entries are blocked by policy. Rejected before sizing.', day: '15 Sep' },
  { ts: '14 Sep · 10:26:34', sym: 'ICICI BANK', signal: 'Bollinger lower band touched', decision: 'Executed', qty: '31', tag: 'Risk OK · IP OK', order: 'NSE-8819274', rationale: 'Price tagged the lower Bollinger band (20, 2) at ₹1,243.15 and closed back inside it. 31 shares; ₹4,290 of risk.', day: '14 Sep' },
  { ts: '14 Sep · 13:41:02', sym: 'WIPRO', signal: 'Price crossed below VWAP', decision: 'Executed', qty: '77', tag: 'Risk OK · 2FA OK', order: 'NSE-8819810', rationale: 'Price closed below session VWAP on rising volume, satisfying the exit-and-reverse leg. 77 shares at ₹496.40; ₹4,010 of risk. Broker acknowledged the order in 180 ms.', day: '14 Sep' },
  { ts: '13 Sep · 11:03:48', sym: 'HDFC BANK', signal: 'RSI rose above 68', decision: 'Rejected', qty: '—', tag: 'Duplicate guard', order: '', rationale: 'An identical RSI trigger had been processed 22 seconds earlier. Suppressed by the 30-second duplicate window; logged for the record.', day: '13 Sep' }
];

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
  // Samples are seeded as already-live strategies; their run history is
  // generated by the engine at first load rather than stored here.
  paper: null, live: null,
  algoId: status === 'live' || status === 'paused' ? 'NCT-4471-XG' : null,
  createdAt: SAMPLE_TIME, updatedAt: SAMPLE_TIME,
})

const SAMPLE_STRATEGIES: Strategy[] = [
  sample('sample-reliance-ma', 'RELIANCE MA Cross', 'live', [{
    kind: 'rule', symbol: 'RELIANCE', timeframe: '1D',
    left: { kind: 'indicator', indicator: 'price', params: {} },
    comparator: 'crosses_above',
    right: { kind: 'indicator', indicator: 'ema', params: { period: 20 } },
  }], { side: 'BUY', symbol: 'RELIANCE', sizing: { mode: 'auto' } }, 20000),
  sample('sample-tcs-rsi', 'TCS Oversold Bounce', 'live', [{
    kind: 'rule', symbol: 'TCS', timeframe: '15m',
    left: { kind: 'indicator', indicator: 'rsi', params: { period: 14 } },
    comparator: 'is_below',
    right: { kind: 'value', value: 32 },
  }], { side: 'BUY', symbol: 'TCS', sizing: { mode: 'auto' } }, 5000,
  { exits: { takeProfitPct: 4, stopLossPct: 2 } }),
  sample('sample-wipro-volume', 'WIPRO Volume Spike', 'paused', [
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

/**
 * Display fixtures for the current screens (P&L, scripted monitor feed).
 * Temporary: replaced by engine output when the app is wired to paper runs.
 */
type SampleDisplay = Pick<Strat, 'pnl' | 'pnlLabel' | 'up' | 'qty' | 'avgPrice' | 'trigger' | 'triggerText' | 'orderId'>
const SAMPLE_DISPLAY: Record<string, SampleDisplay> = {
  'sample-reliance-ma': { pnl: '+₹4,180', pnlLabel: 'P&L today', up: true, qty: 18, avgPrice: 2851.4, trigger: '₹2,850', triggerText: 'the 20-period average crossed above the 50-period', orderId: 'NSE-8841207' },
  'sample-tcs-rsi': { pnl: '+₹2,614', pnlLabel: 'P&L today', up: true, qty: 11, avgPrice: 4109.6, trigger: '32', triggerText: '14-period RSI printed 31.6, below the 32 threshold', orderId: 'NSE-8841944' },
  'sample-wipro-volume': { pnl: '−₹382', pnlLabel: 'Last known P&L', up: false, qty: 84, avgPrice: 497.8, trigger: '2× average', triggerText: 'traded volume reached 2.4× the 20-bar average while price held above VWAP', orderId: 'NSE-8833618' },
  'sample-icici-bands': { pnl: '₹0', pnlLabel: 'Never run', up: true, qty: 31, avgPrice: 1243.15, trigger: 'lower band', triggerText: 'price tagged the lower Bollinger band and closed back inside it', orderId: 'NSE-8819274' },
}

const STATUS_LABEL: Record<StrategyStatus, Strat['status']> = {
  draft: 'Draft', paper_running: 'Draft', paper_complete: 'Draft', live: 'Active', paused: 'Paused',
}

/** Legacy view of the samples used by the current screens. Sentences come from each spec. */
const STRATS: Strat[] = SAMPLE_STRATEGIES.map(s => ({
  ...SAMPLE_DISPLAY[s.id],
  name: s.name,
  status: STATUS_LABEL[s.status],
  sentence: strategySentence(s.spec),
  conditions: s.spec.conditions,
  joins: s.spec.conditions.slice(1).map(() => s.spec.join),
  sym: s.spec.action.symbol,
}))

const NOTIFS: Notif[] = [
  { time: '14:58', tag: 'Session', title: 'Broker session will expire in 15 minutes', body: 'Daily session termination is mandatory. Re-authenticate with Zerodha to keep live monitoring running past 15:15.', unread: true, action: 'Re-authenticate' },
  { time: '14:22', tag: 'Paused', title: 'Strategy paused: RELIANCE MA Cross', body: 'Daily loss limit reached. No further orders will be placed today; the strategy resumes tomorrow only if you restart it.', unread: true, goTo: 'monitor' },
  { time: '13:22', tag: 'Executed', title: 'New trade executed: TCS, +₹412', body: 'Bought 11 shares at ₹4,109.60 on an RSI trigger. Exit legs attached at +4% / −2%.', unread: true, goTo: 'audit' },
  { time: '10:04', tag: 'Rejected', title: 'Duplicate signal rejected on RELIANCE', body: 'A second identical trigger arrived 29 seconds after the first. Nothing was sent to the broker; the rejection is in your audit log.', unread: false, goTo: 'audit' },
  { time: '09:04', tag: 'Connected', title: 'Broker connected for today', body: 'Zerodha session authenticated at 09:04 IST. Static IP matched the whitelist.', unread: false }
];

/**
 * The decision feed reads as a narrative about one specific strategy, so it is
 * built per strategy rather than shared.
 */
function feedFor({ sym, qty, trigger, triggerText, orderId }: FeedContext): FeedEntry[] {
  return [
    { tag: 'Scan', title: `Checked ${sym} against condition 1`, body: `No match on the latest 1-minute close — ${trigger} trigger not reached. No action taken.` },
    { tag: 'Signal', title: `Trigger matched on ${sym}`, body: `${triggerText[0].toUpperCase()}${triggerText.slice(1)}. Passing to validation.` },
    { tag: 'Validation', title: 'Signal validated', body: 'Trigger confirmed on two consecutive ticks and inside the 09:20–15:10 run window.' },
    { tag: 'Sizing', title: `Position size computed — ${qty} shares`, body: '14-day realised volatility 1.8%. Size capped so modelled risk stays inside your per-trade ceiling.' },
    { tag: 'Compliance', title: 'All four compliance checks passed', body: 'Broker account active · static IP matched whitelist · 2FA session valid · Algo-ID attached.' },
    { tag: 'Order', title: `Buy order placed — ${qty} × ${sym}`, body: `Market order acknowledged by broker in 190 ms. Order ID ${orderId}. Exit legs attached at +4% / −2%.` },
    { kind: 'reject', title: 'Duplicate signal rejected', body: 'An identical trigger arrived 29 seconds after the first. Inside the 30-second duplicate window, so no order was sent. Recorded in the audit log.' },
    { tag: 'Scan', title: `Checked ${sym} against exit rules`, body: 'Unrealised gain 1.2% — below the 4% take-profit. Holding.' },
    { tag: 'Scan', title: `Checked ${sym} against exit rules`, body: 'Unrealised gain 1.6% — below the 4% take-profit. Holding.' },
  ]
}

/** Length of the scripted feed; every strategy shares the same cadence. */
export const FEED_LENGTH = 9

export const AUDIT = AUDIT_RAW as AuditRow[]
export { SYMS, DAYS, STRATS, NOTIFS, SAMPLE_STRATEGIES, feedFor }

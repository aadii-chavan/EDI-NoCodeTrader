/**
 * Plain-JSON records shared by the engine and the app. No Dates or functions:
 * runs are persisted to localStorage and must survive a JSON round trip.
 * All times are epoch milliseconds.
 */

/** One OHLCV candle. `t` is the bar's open time. */
export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number }

/** Why an entry signal did not become a trade. */
export type RejectReason =
  | 'outside_window'
  | 'square_off_window'
  | 'position_open'
  | 'risk_ceiling'
  | 'qty_below_one'
  | 'insufficient_capital'
  | 'compliance'
  | 'no_quote'

/** manual_exit: closed by a pause/edit/deactivate; gap_exit: closed on reopening after the app was closed. */
export type ExitReason = 'take-profit' | 'stop-loss' | 'square-off' | 'manual_exit' | 'gap_exit'

export type PaperEventKind =
  | 'scan' | 'signal' | 'validation' | 'sizing' | 'compliance' | 'fill' | 'exit'
  | 'reject' | 'session' | 'complete' | 'gap'

export type PaperEvent = {
  /** Unique within a run: `${at}-${seq}`. */
  id: string
  at: number
  kind: PaperEventKind
  title: string
  detail: string
  reason?: RejectReason | ExitReason
  /** Shares and fill price, on fill and exit events. */
  qty?: number
  price?: number
}

export type PaperPosition = {
  side: 'BUY' | 'SELL'
  symbol: string
  qty: number
  entryPrice: number
  entryAt: number
  /** Absolute price levels derived from the spec's exits; null = off. */
  stopPrice: number | null
  targetPrice: number | null
  entryCosts: number
}

export type PaperTrade = {
  side: 'BUY' | 'SELL'
  symbol: string
  qty: number
  entryPrice: number
  entryAt: number
  exitPrice: number
  exitAt: number
  exitReason: ExitReason
  grossPnl: number
  costs: number
  netPnl: number
  /** Set when the realised loss exceeded the risk ceiling: the price gapped past the stop. */
  flag?: 'ceiling_exceeded_by_gap'
}

export type PaperRun = {
  /** 'paper' validates a strategy; 'live' is a running strategy (simulated fills until a broker is wired in). */
  mode: 'paper' | 'live'
  /** specHash (64-bit, hex) of the exact spec this run is testing. */
  specHash: string
  targetTradingDays: number
  tradingDaysCompleted: number
  status: 'running' | 'complete' | 'stopped'
  startedAt: number
  /** Last time the engine has processed up to (inclusive). */
  cursor: number
  /** Total evaluations, including scans not kept in `events`. */
  checks: number
  signals: number
  rejections: number
  /**
   * Per condition, the bar time an event (crosses) condition was last
   * evaluated on. A cross counts once, on the first evaluation that sees its
   * bar; this latch is the guard against re-firing.
   */
  seenEventBars: (number | null)[]
  /** IST midnight of a session the app was closed for part of: it doesn't count as a trading day. */
  skipDay: number | null
  /** Next event sequence number. */
  seq: number
  events: PaperEvent[]
  position: PaperPosition | null
  trades: PaperTrade[]
}

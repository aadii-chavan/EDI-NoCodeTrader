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
  | 'duplicate'
  | 'position_open'
  | 'risk_ceiling'
  | 'qty_below_one'
  | 'insufficient_capital'
  | 'compliance'
  | 'no_quote'

export type ExitReason = 'take-profit' | 'stop-loss' | 'square-off'

export type PaperEventKind =
  | 'scan' | 'signal' | 'validation' | 'sizing' | 'compliance' | 'fill' | 'exit'
  | 'reject' | 'session' | 'complete'

export type PaperEvent = {
  /** Unique within a run: `${at}-${seq}`. */
  id: string
  at: number
  kind: PaperEventKind
  title: string
  detail: string
  reason?: RejectReason | ExitReason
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
  /** Time of the last entry signal, for the duplicate guard. */
  lastSignalAt: number | null
  /** Next event sequence number. */
  seq: number
  events: PaperEvent[]
  position: PaperPosition | null
  trades: PaperTrade[]
}

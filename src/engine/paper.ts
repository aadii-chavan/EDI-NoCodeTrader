/**
 * The paper-run engine: runs a strategy's real rule logic against a market
 * feed with simulated fills. stepPaperRun is pure — it is given the run, the
 * spec, the feed and the current time, and returns the advanced run plus the
 * events it produced. Replaying the same inputs gives identical events.
 *
 * The clock advances in whole minutes. On each minute while the market is
 * open the engine (1) checks exits on an open position against the 1-minute
 * bar that just closed (its high and low, so a stop touched inside the bar is
 * caught), (2) force-closes at 15:15, and (3) on evaluation minutes runs the
 * pipeline
 *   Scan -> Signal -> Validation -> Sizing -> Compliance -> Simulated fill
 * where every rejection is recorded as an event with its reason. Conditions
 * read completed bars of their own timeframe only, and a cross counts once
 * (latched by bar time in run.seenEventBars).
 */
import type { MarketFeed } from './feed'
import type { PaperEvent, PaperPosition, PaperRun, PaperTrade, RejectReason, ExitReason } from './types'
import { explainEntry } from './evaluate'
import type { BarsBySymbol } from './evaluate'
import { warmupBars } from './indicators'
import { rupees } from '../lib/format'
import { SIZING_BARS, sizePosition } from './sizing'
import { fillPrice, orderCosts } from './costs'
import { SESSION_FIXTURE, preTradeChecks } from './compliance'
import type { ComplianceContext } from './compliance'
import {
  FORCE_CLOSE_MIN, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MINUTE_MS, hhmmToMinutes, inSquareOffWindow,
  istDayStart, istParts, istTime, isTradingDay, nextMarketOpen,
} from './market'
import { DEFAULT_LOOKBACK, comparatorSpec } from '../state/conditions'
import type { Operand, StrategyCondition, Timeframe } from '../state/conditions'
import { fastestTimeframe } from '../state/strategy'
import type { StrategySpec } from '../state/strategy'

export const MIN_PAPER_DAYS = 3
export const DEFAULT_TARGET_DAYS = 3
/**
 * Daily-only strategies are evaluated once a day at this IST minute (09:16):
 * the previous session's daily bar is complete by then, and the position has
 * the whole session before the 15:15 square-off.
 */
export const DAILY_EVAL_MIN = MARKET_OPEN_MIN + 1
/** Scan events kept in run.events (all others are kept); run.checks still counts every scan. */
export const MAX_SCAN_EVENTS = 200
/** History is the larger of 4× the warm-up and warm-up + this, so EMA, RSI, ATR and MACD seeds settle close to standard charts. */
const HISTORY_PAD = 30
const HISTORY_MULT = 4

const TF_MINUTES: Record<Timeframe, number> = { '1m': 1, '5m': 5, '15m': 15, '1h': 60, '1D': 0 }

const money = rupees
const signed = (n: number) => (n >= 0 ? '+' : '−') + money(Math.abs(n))

export function createPaperRun(specHashValue: string, now: number, opts: {
  mode?: 'paper' | 'live'; targetTradingDays?: number
} = {}): PaperRun {
  return {
    mode: opts.mode ?? 'paper',
    specHash: specHashValue,
    targetTradingDays: opts.targetTradingDays ?? DEFAULT_TARGET_DAYS,
    tradingDaysCompleted: 0,
    status: 'running',
    startedAt: now,
    cursor: now - 1,
    checks: 0,
    signals: 0,
    rejections: 0,
    seenEventBars: [],
    skipDay: null,
    seq: 0,
    events: [],
    position: null,
    trades: [],
  }
}

export const requiredDays = (run: Pick<PaperRun, 'targetTradingDays'>) => Math.max(run.targetTradingDays, MIN_PAPER_DAYS)
export const isRunComplete = (run: Pick<PaperRun, 'targetTradingDays' | 'tradingDaysCompleted'>) =>
  run.tradingDaysCompleted >= requiredDays(run)

/** Bars a condition needs for one evaluation. */
export function historyFor(cond: StrategyCondition): number {
  if (cond.kind === 'compare') return 2
  const w = (op: Operand) => (op.kind === 'value' ? 1 : warmupBars(op.indicator, op.params))
  const look = comparatorSpec(cond.comparator).pct ? (cond.lookback ?? DEFAULT_LOOKBACK) : 1
  const warm = Math.max(w(cond.left), w(cond.right))
  return Math.max(warm * HISTORY_MULT, warm + HISTORY_PAD) + look
}

export type StepOptions = {
  /** Session state for live pre-trade checks; defaults to the demo fixture. Paper runs ignore it. */
  session?: Omit<ComplianceContext, 'mode' | 'algoId'>
  algoId?: string | null
}

/** Is `t` (a minute boundary inside the session) an evaluation minute for this spec? */
function isEvaluationMinute(spec: StrategySpec, minuteOfDay: number): boolean {
  const tf = fastestTimeframe(spec)
  if (tf === '1D') return minuteOfDay === DAILY_EVAL_MIN
  const since = minuteOfDay - MARKET_OPEN_MIN
  return since > 0 && since % TF_MINUTES[tf] === 0
}

/** Appends an event to a run copy (mutates `run`), and to `out` when given. */
/** At most this many events are kept per run; the audit ledger keeps the decisions. */
export const MAX_RUN_EVENTS = 2000

/** Trims a run's events to MAX_RUN_EVENTS, dropping the oldest scans first, then the oldest of anything. */
export function capEvents(run: PaperRun): void {
  const over = run.events.length - MAX_RUN_EVENTS
  if (over <= 0) return
  let drop = over
  let events = run.events.filter(e => (e.kind === 'scan' && drop > 0 ? (drop--, false) : true))
  if (events.length > MAX_RUN_EVENTS) events = events.slice(events.length - MAX_RUN_EVENTS)
  run.events = events
}

function emitTo(
  run: PaperRun, out: PaperEvent[] | null, at: number, kind: PaperEvent['kind'], title: string, detail: string,
  reason?: PaperEvent['reason'], fill?: { qty: number; price: number },
) {
  const e: PaperEvent = { id: `${at}-${run.seq}`, at, kind, title, detail, ...(reason ? { reason } : {}), ...(fill ?? {}) }
  run.seq += 1
  run.events.push(e)
  out?.push(e)
}

const EXIT_LABEL: Record<ExitReason, string> = {
  'take-profit': 'Take-profit hit',
  'stop-loss': 'Stop-loss hit',
  'square-off': 'Squared off at 15:15',
  manual_exit: 'Position closed manually',
  gap_exit: 'Position closed after a gap',
}

/** Books the exit of the open position at `level` (before slippage); `how` explains where the level came from. Mutates `run`. */
function closePositionIn(
  run: PaperRun, spec: StrategySpec, out: PaperEvent[] | null, at: number, level: number, why: ExitReason, how: string,
) {
  const p = run.position
  if (!p) return
  const exitSide = p.side === 'BUY' ? 'SELL' : 'BUY'
  const px = fillPrice(exitSide, level)
  const exitCosts = orderCosts(exitSide, p.qty, px).total
  const gross = (p.side === 'BUY' ? px - p.entryPrice : p.entryPrice - px) * p.qty
  const costs = Math.round((p.entryCosts + exitCosts) * 100) / 100
  const net = Math.round((gross - costs) * 100) / 100
  const trade: PaperTrade = {
    side: p.side, symbol: p.symbol, qty: p.qty, entryPrice: p.entryPrice, entryAt: p.entryAt,
    exitPrice: px, exitAt: at, exitReason: why, grossPnl: Math.round(gross * 100) / 100, costs, netPnl: net,
  }
  // The ceiling bounds the planned loss; only a gap past the stop can break it.
  const overCeiling = net < 0 && -net > spec.riskCeiling
  if (overCeiling) trade.flag = 'ceiling_exceeded_by_gap'
  run.trades = run.trades.concat(trade)
  run.position = null
  emitTo(run, out, at, 'exit', `${EXIT_LABEL[why]} — ${exitSide === 'SELL' ? 'sold' : 'bought back'} ${p.qty} × ${p.symbol} at ${money(px)}`,
    `${how} ${money(level)} with ${exitSide === 'SELL' ? '−' : '+'}slippage. Gross ${signed(trade.grossPnl)}, costs ${money(costs)}, net ${signed(net)}.`
    + (overCeiling ? ` The loss exceeded your ${money(spec.riskCeiling)} ceiling: the price gapped past the stop.` : ''), why, { qty: p.qty, price: px })
}

/** The price an out-of-band close uses at `at`: the quote, or the last traded price when the market is shut. */
function closeOutPrice(feed: MarketFeed, symbol: string, at: number, fallback: number): number {
  return feed.getQuote(symbol, at) ?? feed.getBars(symbol, '1m', 1, at)[0]?.c ?? fallback
}

/**
 * Closes the open position at the current price, booked into the run as an
 * exit (manual_exit when the user pauses, edits or deactivates; gap_exit on
 * reopening after the app was closed). Returns the run unchanged when flat.
 */
export function closeOutPosition(
  input: PaperRun, spec: StrategySpec, feed: MarketFeed, at: number, why: 'manual_exit' | 'gap_exit', how: string,
): PaperRun {
  const p = input.position
  if (!p) return input
  const run: PaperRun = { ...input, events: input.events.slice(), cursor: Math.max(input.cursor, at) }
  closePositionIn(run, spec, null, at, closeOutPrice(feed, p.symbol, at, p.entryPrice), why, how)
  capEvents(run)
  return run
}

/** The first minute after `t` the engine would act on: a session minute, or a session's 15:30 close. */
export function firstEngineMinuteAfter(t: number): number {
  const m0 = Math.floor(t / MINUTE_MS) * MINUTE_MS + MINUTE_MS
  if (isTradingDay(m0)) {
    const m = Math.floor(istParts(m0).minutes)
    if (m >= MARKET_OPEN_MIN && m <= MARKET_CLOSE_MIN) return m0
  }
  return nextMarketOpen(m0)
}

/** True when stepping from `cursor` to `to` would process market time (anything the app could have missed). */
export const missesMarketTime = (cursor: number, to: number) => firstEngineMinuteAfter(cursor) <= to

const istStamp = (t: number) => {
  const { dateKey, minutes } = istParts(t)
  const m = Math.floor(minutes)
  return `${dateKey} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')} IST`
}

/**
 * The offline policy (no backfill): nothing is evaluated for the time the
 * app was closed. One 'gap' event records the period, an open position is
 * closed at the first price available on reopening (gap_exit), a session the
 * gap cut into is marked so it doesn't count as a trading day, and the run
 * continues from `to`.
 */
export function applyGap(input: PaperRun, spec: StrategySpec, feed: MarketFeed, to: number): PaperRun {
  if (input.status !== 'running' || to <= input.cursor) return input
  const run: PaperRun = { ...input, events: input.events.slice() }
  emitTo(run, null, to, 'gap', 'App was closed — not evaluated',
    `The app was closed from ${istStamp(input.cursor)} to ${istStamp(to)}. Nothing was evaluated in between, and a session it covered doesn't count as a trading day.`)
  const p = run.position
  if (p) closePositionIn(run, spec, null, to, closeOutPrice(feed, p.symbol, to, p.entryPrice), 'gap_exit', 'First price after reopening:')
  const m = istParts(to).minutes
  if (isTradingDay(to) && m >= MARKET_OPEN_MIN && m < MARKET_CLOSE_MIN) run.skipDay = istDayStart(to)
  run.cursor = to
  capEvents(run)
  return run
}

export function stepPaperRun(
  input: PaperRun, spec: StrategySpec, feed: MarketFeed, now: number, opts: StepOptions = {},
): { run: PaperRun; newEvents: PaperEvent[] } {
  if (input.status !== 'running' || now <= input.cursor) return { run: input, newEvents: [] }

  const run: PaperRun = { ...input, events: input.events.slice(), trades: input.trades.slice() }
  const newEvents: PaperEvent[] = []
  const emit = (at: number, kind: PaperEvent['kind'], title: string, detail: string, reason?: PaperEvent['reason'], fill?: { qty: number; price: number }) =>
    emitTo(run, newEvents, at, kind, title, detail, reason, fill)
  const reject = (at: number, reason: RejectReason, title: string, detail: string) => {
    run.rejections += 1
    emit(at, 'reject', title, detail, reason)
  }
  const session = opts.session ?? SESSION_FIXTURE
  const sym = spec.action.symbol

  const closePosition = (at: number, level: number, why: ExitReason, how: string) =>
    closePositionIn(run, spec, newEvents, at, level, why, how)

  /**
   * Stop and target against the 1-minute bar that closed at `at` (high/low,
   * so a touch inside the bar counts). A bar that opens past a level fills at
   * its open (a gap); otherwise at the level. If one bar touches both, the
   * stop is assumed first (the conservative choice). Then the 15:15 square-off.
   */
  const checkExits = (at: number, minuteOfDay: number) => {
    const p = run.position
    if (!p) return
    const bar = feed.getBars(p.symbol, '1m', 1, at)[0]
    if (bar && bar.t === at - MINUTE_MS && bar.t >= p.entryAt) {
      const long = p.side === 'BUY'
      const level = (price: number | null, adverse: boolean) => {
        if (price === null) return null
        const down = long === adverse // a long's stop and a short's target are below
        if (down ? bar.o <= price : bar.o >= price) return { px: bar.o, gap: true }
        if (down ? bar.l <= price : bar.h >= price) return { px: price, gap: false }
        return null
      }
      const stop = level(p.stopPrice, true)
      if (stop) return closePosition(at, stop.px, 'stop-loss', stop.gap ? 'Bar opened past your stop at' : 'Stop touched inside the bar at')
      const target = level(p.targetPrice, false)
      if (target) return closePosition(at, target.px, 'take-profit', target.gap ? 'Bar opened past your target at' : 'Target touched inside the bar at')
    }
    if (minuteOfDay >= FORCE_CLOSE_MIN) {
      const q = feed.getQuote(p.symbol, at)
      if (q !== null) closePosition(at, q, 'square-off', 'Quote')
    }
  }

  const evaluate = (at: number, minuteOfDay: number, dow: number) => {
    const isFirstCheck = run.checks === 0
    run.checks += 1
    const conditionBars: BarsBySymbol[] = spec.conditions.map(c => {
      const n = historyFor(c)
      const bars: BarsBySymbol = { [c.symbol]: feed.getBars(c.symbol, c.timeframe, n, at) }
      if (c.kind === 'compare') bars[c.symbol2] = feed.getBars(c.symbol2, c.timeframe, n, at)
      return bars
    })
    const entry = explainEntry(spec, { conditionBars, isFirstCheck, seenEventBars: run.seenEventBars })
    run.seenEventBars = entry.eventBars
    const detail = entry.results.map((r, i) => (entry.results.length > 1 ? `${i + 1}. ` : '') + r.text).join(' ')
    emit(at, 'scan', `Checked ${sym}${entry.pass ? ' — conditions met' : ''}`, detail)
    if (!entry.pass) return

    /* Signal */
    run.signals += 1
    emit(at, 'signal', `Entry signal on ${sym}`, `${spec.entryMode === 'immediate' ? 'Immediate entry.' : spec.conditions.length > 1 ? `Conditions joined with ${spec.join} are met.` : 'Your condition is met.'} Passing to validation.`)

    /* Validation */
    if (spec.window) {
      const s = hhmmToMinutes(spec.window.start)
      const e = hhmmToMinutes(spec.window.end)
      if (!spec.window.days.includes(dow) || minuteOfDay < s || minuteOfDay >= e) {
        return reject(at, 'outside_window', 'Signal rejected — outside your time window',
          `Your strategy only trades ${spec.window.start}–${spec.window.end} on the days you picked.`)
      }
    }
    if (inSquareOffWindow(at)) {
      return reject(at, 'square_off_window', 'Signal rejected — square-off window',
        'No new intraday entries between 15:00 and 15:30; open positions close at 15:15.')
    }
    if (run.position) {
      return reject(at, 'position_open', 'Signal rejected — position already open',
        `Holding ${run.position.qty} × ${run.position.symbol}. One open position per strategy; no pyramiding.`)
    }
    emit(at, 'validation', 'Signal validated', `${spec.window ? 'Inside your time window, o' : 'O'}utside the square-off window, no open position.`)

    /* Sizing (at the quote the order would see) */
    const quote = feed.getQuote(sym, at)
    if (quote === null) return reject(at, 'no_quote', 'Signal rejected — no quote', `No ${sym} quote available.`)
    const sizingTf = fastestTimeframe(spec)
    const sz = sizePosition(spec, quote, feed.getBars(sym, sizingTf, SIZING_BARS, at))
    if (!sz.ok) {
      return reject(at, sz.reject ?? 'risk_ceiling', sz.reject === 'qty_below_one' ? 'Signal rejected — quantity below one share' : sz.reject === 'insufficient_capital' ? 'Signal rejected — not enough capital' : 'Signal rejected — risk ceiling breached', sz.reason)
    }
    emit(at, 'sizing', `Position size — ${sz.finalQty} shares`, sz.reason)

    /* Compliance */
    const cc = preTradeChecks({ ...session, mode: run.mode, algoId: opts.algoId ?? null })
    const summary = cc.checks.map(c => `${c.name}: ${c.status}`).join(' · ')
    if (!cc.ok) return reject(at, 'compliance', 'Order blocked by pre-trade checks', summary)
    emit(at, 'compliance', 'Pre-trade checks passed', summary)

    /* Simulated fill at the next quote after the signal */
    const side = spec.action.side
    const px = fillPrice(side, quote)
    const entryCosts = orderCosts(side, sz.finalQty, px).total
    const { takeProfitPct: tp, stopLossPct: sl } = spec.exits
    const long = side === 'BUY'
    const pos: PaperPosition = {
      side, symbol: sym, qty: sz.finalQty, entryPrice: px, entryAt: at, entryCosts,
      stopPrice: sl === null ? null : px * (long ? 1 - sl / 100 : 1 + sl / 100),
      targetPrice: tp === null ? null : px * (long ? 1 + tp / 100 : 1 - tp / 100),
    }
    run.position = pos
    const legs = [tp !== null ? `target ${money(pos.targetPrice as number)}` : '', sl !== null ? `stop ${money(pos.stopPrice as number)}` : ''].filter(Boolean).join(', ')
    emit(at, 'fill', `Simulated ${side === 'BUY' ? 'BUY' : 'short-sell'} filled — ${pos.qty} × ${sym} at ${money(px)}`,
      `Quote ${money(quote)} ${long ? '+' : '−'}0.05% slippage. Entry costs ${money(entryCosts)}. Planned worst case ${money(sz.plannedLoss)}.${legs ? ` Exits: ${legs}.` : ''} Squared off at 15:15 if still open.`, undefined, { qty: pos.qty, price: px })
  }

  const closeDay = (at: number) => {
    const openAt = istTime(at, MARKET_OPEN_MIN)
    // Only sessions the app evaluated in full count.
    if (run.skipDay === istDayStart(at)) {
      emit(at, 'session', 'Market closed — session not counted', 'The app was closed for part of this session, so it doesn\'t count as a trading day.')
      return
    }
    if (run.startedAt > openAt) {
      emit(at, 'session', 'Market closed', 'Partial first session; day 1 of the paper run starts at the next open.')
      return
    }
    run.tradingDaysCompleted += 1
    emit(at, 'session', `Market closed — day ${run.tradingDaysCompleted} complete`,
      run.mode === 'paper' ? `${run.tradingDaysCompleted} of ${requiredDays(run)} trading days done.` : 'Trading day complete.')
    if (run.mode === 'paper' && isRunComplete(run)) {
      run.status = 'complete'
      emit(at, 'complete', 'Paper run complete', `${run.tradingDaysCompleted} trading days, ${run.checks} checks, ${run.trades.length} trades.`)
    }
  }

  let t = Math.floor(run.cursor / MINUTE_MS) * MINUTE_MS + MINUTE_MS
  while (t <= now && run.status === 'running') {
    if (!isTradingDay(t)) {
      t = nextMarketOpen(t)
      continue
    }
    const { minutes, dow } = istParts(t)
    const m = Math.floor(minutes)
    if (m < MARKET_OPEN_MIN || m > MARKET_CLOSE_MIN) {
      t = nextMarketOpen(m > MARKET_CLOSE_MIN ? istDayStart(t) + 86_400_000 : t)
      continue
    }
    run.cursor = t
    if (m === MARKET_CLOSE_MIN) {
      closeDay(t)
      t = nextMarketOpen(t + MINUTE_MS)
      continue
    }
    if (m === MARKET_OPEN_MIN && run.startedAt <= t) {
      emit(t, 'session', 'Market open', `Watching ${sym}${spec.conditions.length ? ` on the ${fastestTimeframe(spec) === '1D' ? 'daily' : fastestTimeframe(spec)} timeframe` : ''}.`)
    }
    checkExits(t, m)
    if (isEvaluationMinute(spec, m)) evaluate(t, m, dow)
    t += MINUTE_MS
  }
  if (run.status === 'running') run.cursor = Math.max(run.cursor, now)

  // Bound storage: keep every non-scan event and only the latest scans.
  const scans = run.events.filter(e => e.kind === 'scan').length
  if (scans > MAX_SCAN_EVENTS) {
    let drop = scans - MAX_SCAN_EVENTS
    run.events = run.events.filter(e => !(e.kind === 'scan' && drop-- > 0))
  }
  capEvents(run)
  return { run, newEvents }
}

export function stopPaperRun(run: PaperRun): PaperRun {
  return run.status === 'running' ? { ...run, status: 'stopped' } : run
}

/* ── report ── */

export type Verdict = 'ready' | 'no_signals' | 'net_loss' | 'too_few_days'

export type PaperReport = {
  tradingDays: number
  checks: number
  signals: number
  rejections: number
  trades: number
  winRate: number
  netPnl: number
  avgPerTrade: number
  maxDrawdown: number
  worstTrade: PaperTrade | null
  smallSample: boolean
  verdict: Verdict
  message: string
}

export function buildReport(run: PaperRun): PaperReport {
  const trades = run.trades
  const netPnl = Math.round(trades.reduce((s, t) => s + t.netPnl, 0) * 100) / 100
  let peak = 0
  let equity = 0
  let maxDrawdown = 0
  for (const t of trades) {
    equity += t.netPnl
    peak = Math.max(peak, equity)
    maxDrawdown = Math.max(maxDrawdown, peak - equity)
  }
  const worstTrade = trades.reduce<PaperTrade | null>((w, t) => (w === null || t.netPnl < w.netPnl ? t : w), null)
  const wins = trades.filter(t => t.netPnl > 0).length
  const need = requiredDays(run)
  let verdict: Verdict
  let message: string
  if (run.tradingDaysCompleted < need) {
    verdict = 'too_few_days'
    message = `${run.tradingDaysCompleted} of ${need} trading days completed. Activation needs a full ${need}-day run.`
  } else if (trades.length === 0) {
    verdict = 'no_signals'
    message = run.signals === 0
      ? `Your conditions never matched in ${run.checks} checks. Activating would likely do nothing; consider loosening them.`
      : `Your conditions matched ${run.signals} times but every signal was rejected (${run.rejections} rejections). Check the rejection reasons before activating.`
  } else if (netPnl < 0) {
    verdict = 'net_loss'
    message = `The run lost ${money(-netPnl)} after costs over ${trades.length} trade${trades.length === 1 ? '' : 's'}. You can still activate, but review the trades first.`
  } else {
    verdict = 'ready'
    message = `Net ${signed(netPnl)} after costs over ${trades.length} trade${trades.length === 1 ? '' : 's'}.${trades.length < 10 ? ' Small sample: treat this as a check that the logic works, not as evidence of profit.' : ''}`
  }
  return {
    tradingDays: run.tradingDaysCompleted,
    checks: run.checks,
    signals: run.signals,
    rejections: run.rejections,
    trades: trades.length,
    winRate: trades.length ? wins / trades.length : 0,
    netPnl,
    avgPerTrade: trades.length ? Math.round((netPnl / trades.length) * 100) / 100 : 0,
    maxDrawdown: Math.round(maxDrawdown * 100) / 100,
    worstTrade,
    smallSample: trades.length < 10,
    verdict,
    message,
  }
}

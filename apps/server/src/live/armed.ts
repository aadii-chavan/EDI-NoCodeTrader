/**
 * The ARMED stage of a live run: waiting for the strategy's own conditions
 * to match on real market data before the entry. Pure parts (timing, the
 * check, the staleness rule), so they are tested with a fake clock and feed.
 *
 * The check uses the paper engine's own code: the same bar counts per
 * condition (core historyFor), the same evaluation (core explainEntry, with
 * the same event latch), on completed bars of each condition's timeframe.
 * Only what the paper engine does after a signal differs: here the entry is
 * a real (or DRY) BUY LIMIT through the order guards.
 *
 * Timing, like the paper engine's evaluation minutes: at every close of the
 * strategy's fastest condition timeframe (09:15 + k × timeframe), plus
 * CHECK_DELAY_MS; a daily strategy is checked once, at 09:16 IST, on the
 * last completed daily bar. Armed ends as no_signal at the 15:00 IST entry
 * cutoff (no new intraday entries from 15:00), or at the end of the day.
 */
import {
  DAILY_EVAL_MIN, DAY_MS, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MINUTE_MS, SESSION_MINUTES, SQUARE_OFF_WINDOW_MIN, TIMEFRAME_MINUTES, comparatorSpec,
  DEFAULT_LOOKBACK, explainEntry, fastestTimeframe, hhmmToMinutes, historyFor, indicatorLabel, indicatorSeries,
  istDayStart, istParts, istTime, isTradingDay, previousTradingDay,
} from '@nct/core'
import type { Bar, BarsBySymbol, EntryResult, Operand, StrategyCondition, StrategySpec, Timeframe } from '@nct/core'

/** First look at a bar this long after it closes. */
export const CHECK_DELAY_MS = 2_000
/** If the bar that just closed isn't in the data yet, look again after this long... */
export const LATE_RETRY_MS = 3_000
/** ...until this long after the close; then evaluate what there is (the staleness rule still applies). */
export const LATE_LIMIT_MS = 20_000
/** A signal on a bar this many bars or more behind the latest completed bar is ignored. */
export const STALE_LAG_BARS = 2
/** Checks kept on the run (newest last). */
export const MAX_CHECKS = 400

export type BarsFn = (symbol: string, timeframe: Timeframe, count: number, now: number) => Promise<Bar[]>

export type SideValue = { label: string; value: number | null }
export type ConditionCheck = {
  /** Plain-English result from core (the same text the paper engine records). */
  text: string
  pass: boolean
  left: SideValue
  right: SideValue
  timeframe: Timeframe
  /** The bar the condition was judged on (its start time), or null with no data. */
  barTime: number | null
  /** Bars behind the latest completed bar of its timeframe (0 = the latest). */
  lagBars: number | null
}

export type CheckOutcome =
  | 'no_match' //        conditions did not match
  | 'match' //           matched: the entry follows
  | 'stale' //           matched, but on a bar too old: ignored
  | 'outside_window' //  matched outside the strategy's time window: ignored
  | 'after_cutoff' //    matched at or after the 15:00 IST cutoff: ignored

export type LiveCheck = {
  at: number
  /** The close the check is for (a bar boundary of the fastest timeframe). */
  boundary: number
  /** The bar the first condition was judged on. */
  barTime: number | null
  join: 'AND' | 'OR'
  conditions: ConditionCheck[]
  /** The whole rule (the join applied), before the staleness, window and cutoff rules. */
  matched: boolean
  outcome: CheckOutcome
}

/** Milliseconds per bar of an intraday timeframe. */
const tfMs = (tf: Timeframe) => TIMEFRAME_MINUTES[tf] * MINUTE_MS

/** 15:00 IST on `t`'s day: no new entries from then (core's square-off window). */
export const entryCutoffAt = (t: number) => istTime(istDayStart(t), SQUARE_OFF_WINDOW_MIN)

/**
 * The next bar close of the strategy's fastest timeframe strictly after
 * `after` and before the cutoff, or null when there is none today. Daily: 09:16 IST.
 */
export function nextBoundary(spec: StrategySpec, after: number): number | null {
  const day = istDayStart(after)
  const cutoff = entryCutoffAt(after)
  const tf = fastestTimeframe(spec)
  if (tf === '1D') {
    const t = istTime(day, DAILY_EVAL_MIN)
    return t > after && t < cutoff ? t : null
  }
  const step = tfMs(tf)
  const open = istTime(day, MARKET_OPEN_MIN)
  const k = Math.max(1, Math.floor((after - open) / step) + 1)
  const t = open + k * step
  return t < cutoff ? t : null
}

/** Bars per session of an intraday timeframe (the last one may be short: 1h has 6 full bars and a 15-minute one). */
const perSession = (tf: Timeframe) => Math.ceil(SESSION_MINUTES / TIMEFRAME_MINUTES[tf])

/** The start time of the latest bar of `tf` completed by `boundary` (the bar a check at that close should see). */
export function expectedBarTime(tf: Timeframe, boundary: number): number {
  const today = istDayStart(boundary)
  if (tf === '1D') {
    // The last session that has closed by `boundary` (09:16 today -> the previous trading day).
    const closedToday = isTradingDay(today) && boundary >= istTime(today, MARKET_CLOSE_MIN)
    return istTime(closedToday ? today : previousTradingDay(today), MARKET_OPEN_MIN)
  }
  const step = tfMs(tf)
  const k = Math.floor((boundary - istTime(today, MARKET_OPEN_MIN)) / step)
  if (isTradingDay(today) && k >= 1) return istTime(today, MARKET_OPEN_MIN) + (Math.min(k, perSession(tf)) - 1) * step
  // Nothing of this timeframe has closed today yet: the previous session's last bar.
  return istTime(previousTradingDay(today), MARKET_OPEN_MIN) + (perSession(tf) - 1) * step
}

/** Trading sessions from `fromDay` to `toDay` (IST midnights), 0 when the same day. */
function sessionsBetween(fromDay: number, toDay: number): number {
  let n = 0
  for (let d = toDay; d > fromDay && n < 1000; d -= DAY_MS) if (isTradingDay(d)) n++
  return n
}

/** Bars between `barTime` and the expected latest bar of `tf` at `boundary`, across sessions. */
export function lagBars(tf: Timeframe, barTime: number, boundary: number): number {
  const expected = expectedBarTime(tf, boundary)
  if (barTime >= expected) return 0
  const days = sessionsBetween(istDayStart(barTime), istDayStart(expected))
  if (tf === '1D') return days
  const index = (t: number) => Math.floor((t - istTime(istDayStart(t), MARKET_OPEN_MIN)) / tfMs(tf))
  return days * perSession(tf) + index(expected) - index(barTime)
}

/** The bars a condition needs, as the paper engine fetches them. */
async function barsFor(c: StrategyCondition, bars: BarsFn, now: number): Promise<BarsBySymbol> {
  const n = historyFor(c)
  const out: BarsBySymbol = { [c.symbol]: await bars(c.symbol, c.timeframe, n, now) }
  if (c.kind === 'compare') out[c.symbol2] = await bars(c.symbol2, c.timeframe, n, now)
  return out
}

/** The bar data is not in yet: the fastest condition's latest bar is older than the bar that just closed. */
export function dataLate(spec: StrategySpec, conditionBars: BarsBySymbol[], boundary: number): boolean {
  return spec.conditions.some((c, k) => {
    const last = conditionBars[k]?.[c.symbol]?.at(-1)?.t
    return last === undefined || last < expectedBarTime(c.timeframe, boundary)
  })
}

const pctMove = (from: number, to: number) => ((to - from) / Math.abs(from)) * 100
const round = (v: number | null) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10_000) / 10_000)

function operandAt(op: Operand, bars: Bar[], i: number): number | null {
  if (op.kind === 'value') return op.value
  const v = indicatorSeries(op, bars)[i] ?? null
  const m = op.multiplier
  return v === null ? null : m === undefined || m === 1 ? v : v * m
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const operandLabel = (op: Operand) =>
  op.kind === 'value' ? 'value' : cap(`${op.multiplier !== undefined && op.multiplier !== 1 ? `${op.multiplier}× ` : ''}${indicatorLabel(op)}`)

/**
 * The two sides of a condition on its latest bar, for display (pass/fail
 * comes from core's explainEntry, not from these numbers).
 */
export function conditionSides(c: StrategyCondition, bars: BarsBySymbol): { left: SideValue; right: SideValue } {
  const a = bars[c.symbol] ?? []
  const i = a.length - 1
  if (c.kind === 'compare') {
    const b = bars[c.symbol2] ?? []
    const move = (s: Bar[]) => (s.length >= 2 ? pctMove(s[s.length - 2].c, s[s.length - 1].c) : null)
    return { left: { label: `${c.symbol} move %`, value: round(move(a)) }, right: { label: `${c.symbol2} move %`, value: round(move(b)) } }
  }
  if (comparatorSpec(c.comparator).pct) {
    const n = c.lookback ?? DEFAULT_LOOKBACK
    const now = i >= 0 ? operandAt(c.left, a, i) : null
    const from = i - n >= 0 ? operandAt(c.left, a, i - n) : null
    const move = now === null || from === null || from === 0 ? null : pctMove(from, now)
    return {
      left: { label: `${operandLabel(c.left)} move % over ${n}`, value: round(move) },
      right: { label: 'threshold %', value: c.right.kind === 'value' ? c.right.value : null },
    }
  }
  return {
    left: { label: operandLabel(c.left), value: i >= 0 ? round(operandAt(c.left, a, i)) : null },
    right: { label: operandLabel(c.right), value: i >= 0 ? round(operandAt(c.right, a, i)) : null },
  }
}

/** The conditions' bars at `now`, exactly as the paper engine fetches them. */
export async function fetchConditionBars(spec: StrategySpec, bars: BarsFn, now: number): Promise<BarsBySymbol[]> {
  const out: BarsBySymbol[] = []
  for (const c of spec.conditions) out.push(await barsFor(c, bars, now))
  return out
}

function inWindow(spec: StrategySpec, boundary: number): boolean {
  if (!spec.window) return true
  const { dow, minutes } = istParts(boundary)
  const m = Math.floor(minutes)
  return spec.window.days.includes(dow) && m >= hhmmToMinutes(spec.window.start) && m < hhmmToMinutes(spec.window.end)
}

/**
 * One check: core's explainEntry on the bars, then the live rules applied
 * after a match: staleness, the time window (at the bar close, as the paper
 * engine validates at its evaluation minute) and the 15:00 cutoff.
 */
export function evaluateCheck(
  spec: StrategySpec, conditionBars: BarsBySymbol[], seenEventBars: (number | null)[], boundary: number, at: number,
): { check: LiveCheck; entry: EntryResult } {
  const entry = explainEntry(spec, { conditionBars, isFirstCheck: false, seenEventBars })
  const conditions: ConditionCheck[] = spec.conditions.map((c, k) => {
    const bars = conditionBars[k] ?? {}
    const barTime = bars[c.symbol]?.at(-1)?.t ?? null
    return {
      text: entry.results[k]?.text ?? '',
      pass: entry.results[k]?.pass ?? false,
      ...conditionSides(c, bars),
      timeframe: c.timeframe,
      barTime,
      lagBars: barTime === null ? null : lagBars(c.timeframe, barTime, boundary),
    }
  })
  const stale = conditions.some(c => c.lagBars === null || c.lagBars >= STALE_LAG_BARS)
  const outcome: CheckOutcome = !entry.pass ? 'no_match'
    : stale ? 'stale'
      : !inWindow(spec, boundary) ? 'outside_window'
        : at >= entryCutoffAt(at) ? 'after_cutoff'
          : 'match'
  return {
    entry,
    check: { at, boundary, barTime: conditions[0]?.barTime ?? null, join: spec.join, conditions, matched: entry.pass, outcome },
  }
}

const hhmmss = (t: number) => {
  const m = istParts(t).minutes
  const h = Math.floor(m / 60)
  const mm = Math.floor(m % 60)
  const s = Math.round((m * 60) % 60)
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}
const num = (v: number | null) => (v === null ? 'n/a' : String(Math.round(v * 100) / 100))

/** One history line for a check. */
export function checkLine(c: LiveCheck): string {
  const parts = c.conditions.map((x, i) =>
    `${c.conditions.length > 1 ? `${i + 1}) ` : ''}${x.left.label} ${num(x.left.value)} vs ${x.right.label} ${num(x.right.value)}: ${x.pass ? 'yes' : 'no'}`)
  const what: Record<CheckOutcome, string> = {
    no_match: 'no match', match: 'MATCH: entering', stale: 'match ignored: the bar is stale',
    outside_window: 'match ignored: outside your time window', after_cutoff: 'match ignored: after the 15:00 IST cutoff',
  }
  return `check at ${hhmmss(c.at)} on the ${c.barTime === null ? 'missing' : hhmmss(c.barTime)} bar: ${parts.join('; ')}${c.conditions.length > 1 ? ` (${c.join})` : ''} -> ${what[c.outcome]}`
}

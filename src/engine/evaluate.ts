/**
 * Evaluates entry conditions against bars. Pure: the caller supplies the bars.
 *
 * - Events (crosses_above / crosses_below) compare bar i-1 with bar i, so they
 *   are true only on the bar where the relationship flips.
 * - States (is_above / is_below, rises/falls by % over `lookback` bars,
 *   converges_with within `tolerancePct` % of the close) are judged on bar i.
 * - Any warm-up (null) value makes a condition false.
 * - Bars are completed bars only (see MarketFeed), so a condition is always
 *   judged on its own timeframe's last closed bar.
 * - explainEntry latches events by bar time: a cross counts on the first
 *   evaluation that sees its bar, never again on later evaluations.
 */
import type { Bar } from './types'
import { indicatorSeries } from './indicators'
import type { Series } from './indicators'
import {
  DEFAULT_LOOKBACK, DEFAULT_TOLERANCE_PCT, comparatorSpec, indicatorLabel, valueKindOf,
} from '../state/conditions'
import type { Operand, StrategyCondition, ValueKind } from '../state/conditions'
import type { StrategySpec } from '../state/strategy'
import { numIN } from '../lib/format'

export type BarsBySymbol = Record<string, Bar[]>
export type ConditionResult = { pass: boolean; text: string }

function fmt(n: number, kind: ValueKind | null): string {
  const s = numIN(n, kind === 'price' ? 2 : 0, 2)
  return kind === 'price' ? '₹' + s : s
}

/** The operand as a series aligned to `bars`, multiplier applied. */
function operandSeries(op: Operand, bars: Bar[]): Series {
  if (op.kind === 'value') return bars.map(() => op.value)
  const s = indicatorSeries(op, bars)
  const m = op.multiplier
  return m === undefined || m === 1 ? s : s.map(v => (v === null ? null : v * m))
}

function operandName(op: Operand): string {
  if (op.kind === 'value') return ''
  const m = op.multiplier
  return (m !== undefined && m !== 1 ? `${fmt(m, null)}× ` : '') + indicatorLabel(op)
}

const pctMove = (from: number, to: number) => ((to - from) / Math.abs(from)) * 100

/** Pass/fail with a plain-English reason, e.g. "RSI(14) was 28.4, below your 30". */
export function explainCondition(cond: StrategyCondition, barsBySymbol: BarsBySymbol, i: number): ConditionResult {
  const r = explainRaw(cond, barsBySymbol, i)
  return { pass: r.pass, text: r.text.charAt(0).toUpperCase() + r.text.slice(1) }
}

function explainRaw(cond: StrategyCondition, barsBySymbol: BarsBySymbol, i: number): ConditionResult {
  const a = barsBySymbol[cond.symbol]
  if (!a || i < 0 || i >= a.length) return { pass: false, text: `No ${cond.symbol} data yet.` }

  if (cond.kind === 'compare') {
    const b = barsBySymbol[cond.symbol2]
    if (!b || i < 1 || i >= b.length) return { pass: false, text: `Not enough ${cond.symbol}/${cond.symbol2} history yet.` }
    const ma = pctMove(a[i - 1].c, a[i].c)
    const mb = pctMove(b[i - 1].c, b[i].c)
    const lead = cond.comparator === 'rises_by_pct' ? ma - mb : mb - ma
    const pass = Number.isFinite(lead) && lead >= cond.pct
    return {
      pass,
      text: `${cond.symbol} moved ${fmt(ma, null)}% vs ${cond.symbol2} ${fmt(mb, null)}%; `
        + `needs ${cond.comparator === 'rises_by_pct' ? 'to lead' : 'to trail'} by ${fmt(cond.pct, null)}%.`,
    }
  }

  const spec = comparatorSpec(cond.comparator)
  const kind = valueKindOf(cond.left)
  const L = operandSeries(cond.left, a)
  const R = operandSeries(cond.right, a)
  const leftName = operandName(cond.left)
  const rightText = cond.right.kind === 'value' ? `your ${fmt(cond.right.value, spec.pct ? null : kind)}` : operandName(cond.right)
  const l = L[i]
  const r = R[i]
  const warming = { pass: false, text: `${leftName} is still warming up (not enough history).` }

  if (spec.pct) {
    const n = cond.lookback ?? DEFAULT_LOOKBACK
    const from = i - n >= 0 ? L[i - n] : null
    if (l === null || from === null || from === 0 || cond.right.kind !== 'value') return warming
    const move = pctMove(from, l)
    const target = cond.right.value
    const pass = cond.comparator === 'rises_by_pct' ? move >= target : move <= -target
    return { pass, text: `${leftName} moved ${fmt(move, null)}% over ${n === 1 ? '1 bar' : `${n} bars`}; your threshold is ${cond.comparator === 'rises_by_pct' ? '+' : '−'}${fmt(target, null)}%.` }
  }

  if (l === null || r === null) return warming
  const rightVal = cond.right.kind === 'value' ? rightText : `${rightText} at ${fmt(r, kind)}`

  if (spec.event) {
    const pl = i > 0 ? L[i - 1] : null
    const pr = i > 0 ? R[i - 1] : null
    if (pl === null || pr === null) return warming
    const above = cond.comparator === 'crosses_above'
    const pass = above ? pl <= pr && l > r : pl >= pr && l < r
    const now = l > r ? 'above' : l < r ? 'below' : 'level with'
    return {
      pass,
      text: pass
        ? `${leftName} crossed ${above ? 'above' : 'below'} ${rightVal} (now ${fmt(l, kind)}).`
        : `${leftName} was ${fmt(l, kind)}, ${now} ${rightVal}; no cross on this bar.`,
    }
  }

  if (spec.tolerance) {
    const tol = cond.tolerancePct ?? DEFAULT_TOLERANCE_PCT
    const gap = Math.abs(l - r)
    const allowed = (tol / 100) * a[i].c
    return { pass: gap <= allowed, text: `${leftName} was ${fmt(l, kind)}, ${fmt(gap, kind)} from ${rightVal}; within ${fmt(tol, null)}% means ${fmt(allowed, kind)}.` }
  }

  const pass = cond.comparator === 'is_above' ? l > r : l < r
  const rel = l > r ? 'above' : l < r ? 'below' : 'equal to'
  return { pass, text: `${leftName} was ${fmt(l, kind)}, ${rel} ${rightVal}.` }
}

export function evaluateCondition(cond: StrategyCondition, barsBySymbol: BarsBySymbol, i: number): boolean {
  return explainCondition(cond, barsBySymbol, i).pass
}

export type EntryContext = {
  /** Completed bars for each condition (same order as spec.conditions), at that condition's timeframe. */
  conditionBars: BarsBySymbol[]
  /** True on the first evaluation of a run (immediate mode fires then). */
  isFirstCheck: boolean
  /** Per condition, the bar time an event condition was last evaluated on (null = never). */
  seenEventBars?: (number | null)[]
}

export type EntryResult = {
  pass: boolean
  results: ConditionResult[]
  /** Per condition, the bar time to remember for event conditions (null for states). */
  eventBars: (number | null)[]
}

/** True for conditions that are events (crosses): true only on the bar where they happen. */
export const isEventCondition = (c: StrategyCondition) => c.kind === 'rule' && comparatorSpec(c.comparator).event

/**
 * Applies the spec's single join. Each condition is judged on the last
 * completed bar of its own timeframe. An event whose bar was already
 * evaluated is not counted again, so a cross on a slower timeframe can't
 * re-fire on every faster evaluation, or after a stop-out.
 */
export function explainEntry(spec: StrategySpec, ctx: EntryContext): EntryResult {
  if (spec.entryMode === 'immediate') {
    return {
      pass: ctx.isFirstCheck,
      results: [{ pass: ctx.isFirstCheck, text: 'Immediate entry: trades once at the start of the run.' }],
      eventBars: [],
    }
  }
  const eventBars: (number | null)[] = []
  const results = spec.conditions.map((c, k) => {
    const bars = ctx.conditionBars[k] ?? {}
    const series = bars[c.symbol] ?? []
    const r = explainCondition(c, bars, series.length - 1)
    if (!isEventCondition(c)) {
      eventBars.push(null)
      return r
    }
    const barT = series.at(-1)?.t ?? null
    eventBars.push(barT)
    const seen = ctx.seenEventBars?.[k] ?? null
    if (r.pass && barT !== null && seen !== null && barT <= seen) {
      return { pass: false, text: `${r.text} Already counted: a cross counts once, on the bar where it happens.` }
    }
    return r
  })
  const pass = results.length > 0 && (spec.join === 'AND' ? results.every(r => r.pass) : results.some(r => r.pass))
  return { pass, results, eventBars }
}

export function evaluateEntry(spec: StrategySpec, ctx: EntryContext): boolean {
  return explainEntry(spec, ctx).pass
}

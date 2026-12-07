/**
 * Pure edits on a builder condition draft. Every function returns a new draft;
 * useApp wires them to the condition card's inputs.
 */
import { numIN } from '../lib/format'
import {
  comparatorSpec, comparatorsFor, defaultCompare, defaultOperand, defaultRule, indicatorSpec,
  normalizeExtras, parseNum, validateCondition, valueKindOf,
} from './conditions'
import type {
  Comparator, CompareCondition, IndicatorId, Operand, Rule, StrategyCondition, Timeframe,
} from './conditions'

/**
 * One condition card in the builder. `cond` is the engine-ready JSON; the rest
 * is editor state that never leaves the browser.
 */
export type CondDraft = {
  cond: StrategyCondition
  /**
   * Raw text of numeric inputs being edited, keyed by field path ('left.period',
   * 'right.value', 'lookback', ...). Lets a field be blank or half-typed without
   * putting a non-number into `cond`.
   */
  text: Record<string, string>
  /** Last rule used per left indicator, restored when the user switches back to it. */
  saved: Record<string, Rule>
  /** Last "Compare two stocks" setup, restored when switching back to it. */
  savedCompare?: CompareCondition
}

export function draftOf(cond: StrategyCondition): CondDraft {
  return { cond, text: {}, saved: {} }
}

/* ── numeric fields ── */

/** Numeric inputs the condition currently shows, by field path. */
export function numericFields(c: StrategyCondition): string[] {
  if (c.kind === 'compare') return ['pct']
  const out: string[] = []
  const add = (side: 'left' | 'right', op: Operand) => {
    if (op.kind === 'value') {
      out.push(`${side}.value`)
      return
    }
    for (const p of indicatorSpec(op.indicator).params) out.push(`${side}.${p.key}`)
    if (op.multiplier !== undefined) out.push(`${side}.multiplier`)
  }
  add('left', c.left)
  add('right', c.right)
  if (c.lookback !== undefined) out.push('lookback')
  if (c.tolerancePct !== undefined) out.push('tolerancePct')
  return out
}

function splitField(field: string): [string, string] {
  const i = field.indexOf('.')
  return i < 0 ? [field, ''] : [field.slice(0, i), field.slice(i + 1)]
}

export function readNumber(c: StrategyCondition, field: string): number | undefined {
  if (c.kind === 'compare') return field === 'pct' ? c.pct : undefined
  if (field === 'lookback') return c.lookback
  if (field === 'tolerancePct') return c.tolerancePct
  const [side, key] = splitField(field)
  const op = side === 'left' ? c.left : side === 'right' ? c.right : null
  if (!op) return undefined
  if (op.kind === 'value') return key === 'value' ? op.value : undefined
  if (key === 'multiplier') return op.multiplier
  return op.params[key]
}

function writeNumber(c: StrategyCondition, field: string, n: number): StrategyCondition {
  if (c.kind === 'compare') return field === 'pct' ? { ...c, pct: n } : c
  if (field === 'lookback') return { ...c, lookback: n }
  if (field === 'tolerancePct') return { ...c, tolerancePct: n }
  const [side, key] = splitField(field)
  if (side !== 'left' && side !== 'right') return c
  const op = c[side]
  let next: Operand
  if (op.kind === 'value') next = { ...op, value: n }
  else if (key === 'multiplier') next = { ...op, multiplier: n }
  else next = { ...op, params: { ...op.params, [key]: n } }
  return { ...c, [side]: next }
}

/** Whether a fixed right-hand value is entered with Indian digit grouping. */
function grouped(c: StrategyCondition, field: string): boolean {
  if (c.kind !== 'rule' || field !== 'right.value' || comparatorSpec(c.comparator).pct) return false
  const kind = valueKindOf(c.left)
  return kind === 'price' || kind === 'volume'
}

/** What a numeric input shows: the user's raw text while editing, else the stored number. */
export function fieldText(d: CondDraft, field: string): string {
  const raw = d.text[field]
  if (raw !== undefined) return raw
  const n = readNumber(d.cond, field)
  if (n === undefined) return ''
  return grouped(d.cond, field) ? numIN(n, 0, 2) : String(n)
}

/** Records the typed text; the condition only takes it once it parses as a number. */
export function setNumber(d: CondDraft, field: string, text: string): CondDraft {
  const n = parseNum(text)
  return {
    ...d,
    text: { ...d.text, [field]: text },
    cond: n === null ? d.cond : writeNumber(d.cond, field, n),
  }
}

/** Swaps in a new condition, dropping raw text for inputs that no longer exist. */
function withCond(d: CondDraft, cond: StrategyCondition): CondDraft {
  const keep = new Set(numericFields(cond))
  const text = Object.fromEntries(Object.entries(d.text).filter(([k]) => keep.has(k)))
  return { ...d, cond, text }
}

/** Field path -> first problem, combining unparseable inputs with model validation. */
export function draftIssues(d: CondDraft): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of numericFields(d.cond)) {
    const t = d.text[f]
    if (t !== undefined && parseNum(t) === null) out[f] = t.trim() ? 'Enter a number.' : 'Required.'
  }
  for (const issue of validateCondition(d.cond)) {
    if (!(issue.field in out)) out[issue.field] = issue.message
  }
  return out
}

/* ── structural edits ── */

/** A fixed level that makes sense against `left`, e.g. the stock's price for price indicators. */
export function fixedValueFor(left: Operand, refPrice: number): number {
  if (left.kind === 'indicator') {
    const suggested = defaultRule(left.indicator, refPrice).right
    if (suggested.kind === 'value') return suggested.value
  }
  switch (valueKindOf(left)) {
    case 'price': return Math.round(refPrice)
    case 'percent': return 50
    case 'volume': return 100000
    default: return 0
  }
}

/**
 * Switches the left operand to `id`. The rule restores what the user last had
 * for that indicator, or falls back to a smart default (RSI -> is below 30,
 * Price -> crosses above EMA(20), ...).
 */
export function pickLeft(d: CondDraft, id: IndicatorId, refPrice: number): CondDraft {
  const c = d.cond
  if (c.kind === 'rule' && c.left.kind === 'indicator' && c.left.indicator === id) return d
  const saved = { ...d.saved }
  let savedCompare = d.savedCompare
  if (c.kind === 'rule' && c.left.kind === 'indicator') {
    const { left, comparator, right, lookback, tolerancePct } = c
    saved[c.left.indicator] = { left, comparator, right, lookback, tolerancePct }
  } else if (c.kind === 'compare') {
    savedCompare = c
  }
  const rule = saved[id] ?? defaultRule(id, refPrice)
  const cond = normalizeExtras({ kind: 'rule', symbol: c.symbol, timeframe: c.timeframe, ...rule })
  return { cond, text: {}, saved, savedCompare }
}

/** Switches condition 1 to "Compare two stocks". */
export function pickCompare(d: CondDraft, fallbackSymbol2: string): CondDraft {
  const c = d.cond
  if (c.kind === 'compare') return d
  const saved = { ...d.saved }
  if (c.left.kind === 'indicator') {
    const { left, comparator, right, lookback, tolerancePct } = c
    saved[c.left.indicator] = { left, comparator, right, lookback, tolerancePct }
  }
  const prev = d.savedCompare
  const cond: CompareCondition = prev
    ? { ...prev, symbol: c.symbol, timeframe: c.timeframe }
    : defaultCompare(c.symbol, fallbackSymbol2, c.timeframe)
  return { cond, text: {}, saved, savedCompare: d.savedCompare }
}

export function pickComparator(d: CondDraft, cmp: Comparator, refPrice: number): CondDraft {
  const c = d.cond
  if (c.kind === 'compare') {
    return cmp === 'rises_by_pct' || cmp === 'falls_by_pct' ? withCond(d, { ...c, comparator: cmp }) : d
  }
  if (c.comparator === cmp) return d
  const prev = comparatorSpec(c.comparator)
  const next = comparatorSpec(cmp)
  let right = c.right
  if (next.pct) {
    if (!(prev.pct && right.kind === 'value')) right = { kind: 'value', value: 2 }
  } else if (prev.pct && c.left.kind === 'indicator') {
    right = defaultRule(c.left.indicator, refPrice).right
  }
  if (next.tolerance && right.kind !== 'indicator') {
    const suggested = c.left.kind === 'indicator' ? defaultRule(c.left.indicator, refPrice).right : null
    right = suggested?.kind === 'indicator' ? suggested : defaultOperand('ema', { params: { period: 50 } })
  }
  return withCond(d, normalizeExtras({ ...c, comparator: cmp, right }))
}

/** Right operand becomes a fixed value or the given indicator (with defaults). */
export function pickRight(d: CondDraft, choice: IndicatorId | 'value', refPrice: number): CondDraft {
  const c = d.cond
  if (c.kind !== 'rule') return d
  if (choice === 'value') {
    if (c.right.kind === 'value') return d
    return withCond(d, { ...c, right: { kind: 'value', value: fixedValueFor(c.left, refPrice) } })
  }
  if (c.right.kind === 'indicator' && c.right.indicator === choice) return d
  let right = defaultOperand(choice)
  // Picking the left indicator again: use its default partner (EMA(20) -> EMA(50)).
  if (c.left.kind === 'indicator' && c.left.indicator === choice) {
    const partner = defaultRule(choice, refPrice).right
    if (partner.kind === 'indicator' && partner.indicator === choice) right = partner
  }
  if (indicatorSpec(choice).valueKind === 'volume' && right.multiplier === undefined) {
    right = { ...right, multiplier: choice === 'avg_volume' ? 2 : 1 }
  }
  return withCond(d, { ...c, right })
}

export function pickLine(d: CondDraft, side: 'left' | 'right', line: string): CondDraft {
  const c = d.cond
  if (c.kind !== 'rule') return d
  const op = c[side]
  if (op.kind !== 'indicator') return d
  return withCond(d, { ...c, [side]: { ...op, line } })
}

export function pickTimeframe(d: CondDraft, timeframe: Timeframe): CondDraft {
  return withCond(d, { ...d.cond, timeframe })
}

/**
 * Symbols are upper-cased as they are typed (inner spaces kept: "ICICI BANK");
 * specFromForm trims them, so the spec always holds the exact listed symbol.
 */
export function setSymbol(d: CondDraft, which: 1 | 2, v: string): CondDraft {
  const c = d.cond
  const sym = v.toUpperCase()
  if (which === 2) return c.kind === 'compare' ? { ...d, cond: { ...c, symbol2: sym } } : d
  return { ...d, cond: { ...c, symbol: sym } }
}

/** Comparators offered for a condition (compare mode only moves by %). */
export function comparatorOptions(c: StrategyCondition) {
  if (c.kind === 'compare') {
    return comparatorsFor({ kind: 'value', value: 0 }).filter(x => x.pct)
  }
  return comparatorsFor(c.left)
}


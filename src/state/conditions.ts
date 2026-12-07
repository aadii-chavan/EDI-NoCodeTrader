/**
 * Operand-based entry-condition model.
 *
 * Everything exported as a type here is plain JSON (strings, numbers, arrays,
 * plain objects; no Dates, no functions, no NaN), because a strategy's
 * conditions are sent to the backend evaluation engine unchanged. The helpers
 * are pure and read the INDICATORS / COMPARATORS registries rather than
 * hardcoding indicator names, so the builder UI, the sentence generator and
 * validation all stay in step.
 */

/* ───────────────────────────── types ───────────────────────────── */

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '1D'

export type IndicatorId =
  | 'price' | 'volume' | 'avg_volume'
  | 'sma' | 'ema' | 'rsi' | 'macd' | 'bbands'
  | 'supertrend' | 'vwap' | 'atr' | 'stoch'

/**
 * What unit an indicator's output is in. Decides which operands can be
 * compared with each other and how a fixed value is entered and read back.
 */
export type ValueKind = 'price' | 'percent' | 'volume' | 'ratio'

export type IndicatorOperand = {
  kind: 'indicator'
  indicator: IndicatorId
  params: Record<string, number>
  /** Which output line, for multi-line indicators (MACD, Bollinger, Stochastic). */
  line?: string
  /** Scales the indicator's value, e.g. 2 × average volume. */
  multiplier?: number
}

export type ValueOperand = { kind: 'value'; value: number }

export type Operand = IndicatorOperand | ValueOperand

export type Comparator =
  | 'crosses_above' | 'crosses_below'
  | 'is_above' | 'is_below'
  | 'rises_by_pct' | 'falls_by_pct'
  | 'converges_with'

/** Left operand vs right operand, evaluated on one timeframe. */
export type Condition = {
  kind: 'rule'
  symbol: string
  left: Operand
  comparator: Comparator
  right: Operand
  timeframe: Timeframe
  /** Bars to measure the move over. rises_by_pct / falls_by_pct only. */
  lookback?: number
  /** |left − right| ≤ tolerancePct % of price. converges_with only. */
  tolerancePct?: number
}

/** "Compare two stocks": symbol outperforms (rises) or underperforms (falls) symbol2 by pct %. */
export type CompareCondition = {
  kind: 'compare'
  symbol: string
  symbol2: string
  comparator: 'rises_by_pct' | 'falls_by_pct'
  pct: number
  timeframe: Timeframe
}

export type StrategyCondition = Condition | CompareCondition

export type Join = 'AND' | 'OR'

/* ──────────────────────────── registries ──────────────────────────── */

export const TIMEFRAMES: { id: Timeframe; label: string; phrase: string }[] = [
  { id: '1m', label: '1 min', phrase: 'the 1-minute chart' },
  { id: '5m', label: '5 min', phrase: 'the 5-minute chart' },
  { id: '15m', label: '15 min', phrase: 'the 15-minute chart' },
  { id: '1h', label: '1 hour', phrase: 'the hourly chart' },
  { id: '1D', label: 'Daily', phrase: 'the daily chart' },
]

export const DEFAULT_TIMEFRAME: Timeframe = '1D'
const ALL_TF: Timeframe[] = TIMEFRAMES.map(t => t.id)
const INTRADAY_TF: Timeframe[] = ['1m', '5m', '15m', '1h']

export type ParamSpec = {
  key: string
  label: string
  default: number
  min: number
  max: number
  /** Whole numbers only (periods, bar counts). */
  integer: boolean
}

export type IndicatorSpec = {
  id: IndicatorId
  /** Name shown in pickers. */
  label: string
  /** Name used in sentences, before the params: "EMA" -> "EMA(20)". */
  short: string
  params: ParamSpec[]
  /** `phrase` overrides `label` in sentences ('' = just the indicator name). */
  lines?: { id: string; label: string; phrase?: string }[]
  /** Sentences put the line before the name ("lower Bollinger Band") instead of after. */
  lineFirst?: boolean
  valueKind: ValueKind
  timeframes: Timeframe[]
  /** Why some timeframes are excluded, shown inline when one is picked. */
  timeframeHint?: string
}

const period = (d: number, min = 2, max = 500): ParamSpec =>
  ({ key: 'period', label: 'Period', default: d, min, max, integer: true })

export const INDICATORS: IndicatorSpec[] = [
  { id: 'price', label: 'Price', short: 'price', params: [], valueKind: 'price', timeframes: ALL_TF },
  { id: 'volume', label: 'Volume', short: 'volume', params: [], valueKind: 'volume', timeframes: ALL_TF },
  {
    id: 'avg_volume', label: 'Average volume', short: 'average volume',
    params: [period(20, 2, 200)], valueKind: 'volume', timeframes: ALL_TF,
  },
  { id: 'sma', label: 'SMA', short: 'SMA', params: [period(20)], valueKind: 'price', timeframes: ALL_TF },
  { id: 'ema', label: 'EMA', short: 'EMA', params: [period(20)], valueKind: 'price', timeframes: ALL_TF },
  { id: 'rsi', label: 'RSI', short: 'RSI', params: [period(14, 2, 100)], valueKind: 'percent', timeframes: ALL_TF },
  {
    id: 'macd', label: 'MACD', short: 'MACD',
    params: [
      { key: 'fast', label: 'Fast', default: 12, min: 2, max: 100, integer: true },
      { key: 'slow', label: 'Slow', default: 26, min: 3, max: 200, integer: true },
      { key: 'signal', label: 'Signal', default: 9, min: 2, max: 100, integer: true },
    ],
    lines: [
      { id: 'macd', label: 'MACD line', phrase: '' },
      { id: 'signal', label: 'signal line' },
      { id: 'histogram', label: 'histogram' },
    ],
    valueKind: 'ratio', timeframes: ALL_TF,
  },
  {
    id: 'bbands', label: 'Bollinger Bands', short: 'Bollinger Band',
    params: [
      period(20, 2, 200),
      { key: 'stdDev', label: 'Std dev', default: 2, min: 0.5, max: 5, integer: false },
    ],
    lines: [
      { id: 'upper', label: 'upper' },
      { id: 'middle', label: 'middle' },
      { id: 'lower', label: 'lower' },
    ],
    lineFirst: true,
    valueKind: 'price', timeframes: ALL_TF,
  },
  {
    id: 'supertrend', label: 'SuperTrend', short: 'SuperTrend',
    params: [
      period(10, 2, 100),
      { key: 'multiplier', label: 'Multiplier', default: 3, min: 0.5, max: 10, integer: false },
    ],
    valueKind: 'price', timeframes: ALL_TF,
  },
  {
    id: 'vwap', label: 'VWAP', short: 'VWAP', params: [], valueKind: 'price',
    timeframes: INTRADAY_TF,
    timeframeHint: 'VWAP resets every session, so it only works on intraday charts (1 min to 1 hour).',
  },
  { id: 'atr', label: 'ATR', short: 'ATR', params: [period(14, 2, 100)], valueKind: 'price', timeframes: ALL_TF },
  {
    id: 'stoch', label: 'Stochastic', short: 'Stochastic',
    params: [
      { key: 'k', label: '%K', default: 14, min: 2, max: 100, integer: true },
      { key: 'd', label: '%D', default: 3, min: 1, max: 50, integer: true },
      { key: 'smooth', label: 'Smooth', default: 3, min: 1, max: 50, integer: true },
    ],
    lines: [
      { id: 'k', label: '%K' },
      { id: 'd', label: '%D' },
    ],
    valueKind: 'percent', timeframes: ALL_TF,
  },
]

const BY_ID = new Map(INDICATORS.map(s => [s.id, s]))

export function indicatorSpec(id: IndicatorId): IndicatorSpec {
  const s = BY_ID.get(id)
  if (!s) throw new Error(`Unknown indicator: ${id}`)
  return s
}

export function isIndicatorId(id: string): id is IndicatorId {
  return BY_ID.has(id as IndicatorId)
}

export type ComparatorSpec = {
  id: Comparator
  label: string
  /** Events fire once, on the candle where the relationship flips; states hold. */
  event: boolean
  /** Right operand is a % move, measured over `lookback` bars. */
  pct?: boolean
  /** Needs a tolerance (% of price). */
  tolerance?: boolean
}

export const COMPARATORS: ComparatorSpec[] = [
  { id: 'crosses_above', label: 'crosses above', event: true },
  { id: 'crosses_below', label: 'crosses below', event: true },
  { id: 'is_above', label: 'is above', event: false },
  { id: 'is_below', label: 'is below', event: false },
  { id: 'rises_by_pct', label: 'rises by %', event: false, pct: true },
  { id: 'falls_by_pct', label: 'falls by %', event: false, pct: true },
  { id: 'converges_with', label: 'converges with', event: false, tolerance: true },
]

export function comparatorSpec(id: Comparator): ComparatorSpec {
  const c = COMPARATORS.find(x => x.id === id)
  if (!c) throw new Error(`Unknown comparator: ${id}`)
  return c
}

export const COMPARATOR_HINT = {
  event: 'Event: fires once, on the candle it happens',
  state: 'State: true for as long as it holds',
} as const

export const DEFAULT_LOOKBACK = 1
export const DEFAULT_TOLERANCE_PCT = 0.5
export const LOOKBACK_RANGE = { min: 1, max: 500 }
export const TOLERANCE_RANGE = { min: 0.01, max: 10 }
export const MULTIPLIER_RANGE = { min: 0.1, max: 100 }

/* ───────────────────────────── defaults ───────────────────────────── */

/** An indicator operand with every param at its default and the first line selected. */
export function defaultOperand(id: IndicatorId, overrides: Partial<Omit<IndicatorOperand, 'kind' | 'indicator'>> = {}): IndicatorOperand {
  const spec = indicatorSpec(id)
  const op: IndicatorOperand = {
    kind: 'indicator',
    indicator: id,
    params: Object.fromEntries(spec.params.map(p => [p.key, p.default])),
  }
  if (spec.lines) op.line = spec.lines[0].id
  if (overrides.params) op.params = { ...op.params, ...overrides.params }
  if (overrides.line !== undefined) op.line = overrides.line
  if (overrides.multiplier !== undefined) op.multiplier = overrides.multiplier
  return op
}

export type Rule = Pick<Condition, 'left' | 'comparator' | 'right'> &
  Partial<Pick<Condition, 'lookback' | 'tolerancePct'>>

/**
 * A sensible comparator + right operand for a left indicator, so picking an
 * indicator gives a working rule straight away. `refPrice` seeds fixed price
 * levels (usually the stock's last traded price).
 */
export function defaultRule(id: IndicatorId, refPrice: number): Rule {
  const left = defaultOperand(id)
  const level = (n: number): ValueOperand => ({ kind: 'value', value: Math.round(n) })
  switch (id) {
    case 'price':
      return { left, comparator: 'crosses_above', right: defaultOperand('ema') }
    case 'volume':
      return { left, comparator: 'crosses_above', right: defaultOperand('avg_volume', { multiplier: 2 }) }
    case 'avg_volume':
      return { left, comparator: 'is_above', right: { kind: 'value', value: 100000 } }
    case 'sma':
      return { left, comparator: 'crosses_above', right: defaultOperand('sma', { params: { period: 50 } }) }
    case 'ema':
      return { left, comparator: 'crosses_above', right: defaultOperand('ema', { params: { period: 50 } }) }
    case 'rsi':
      return { left, comparator: 'is_below', right: { kind: 'value', value: 30 } }
    case 'macd':
      return { left, comparator: 'crosses_above', right: defaultOperand('macd', { line: 'signal' }) }
    case 'bbands':
      return {
        left: defaultOperand('bbands', { line: 'lower' }),
        comparator: 'crosses_above', right: defaultOperand('price'),
      }
    case 'supertrend':
    case 'vwap':
      return { left, comparator: 'crosses_below', right: defaultOperand('price') }
    case 'atr':
      return { left, comparator: 'is_above', right: level(refPrice * 0.02) }
    case 'stoch':
      return { left, comparator: 'crosses_above', right: { kind: 'value', value: 20 } }
  }
}

/** A complete rule condition with a default rule for `id`. */
export function defaultCondition(symbol: string, id: IndicatorId, refPrice: number, timeframe: Timeframe = DEFAULT_TIMEFRAME): Condition {
  return { kind: 'rule', symbol, timeframe, ...defaultRule(id, refPrice) }
}

export function defaultCompare(symbol: string, symbol2: string, timeframe: Timeframe = DEFAULT_TIMEFRAME): CompareCondition {
  return { kind: 'compare', symbol, symbol2, comparator: 'rises_by_pct', pct: 2, timeframe }
}

/**
 * Drops comparator extras that don't apply and fills in the ones that do, so
 * the JSON only ever carries fields the comparator actually reads.
 */
export function normalizeExtras(c: Condition): Condition {
  const spec = comparatorSpec(c.comparator)
  const out: Condition = { ...c }
  if (spec.pct) out.lookback = c.lookback ?? DEFAULT_LOOKBACK
  else delete out.lookback
  if (spec.tolerance) out.tolerancePct = c.tolerancePct ?? DEFAULT_TOLERANCE_PCT
  else delete out.tolerancePct
  return out
}

/* ─────────────────────────── compatibility ─────────────────────────── */

export function valueKindOf(op: Operand): ValueKind | null {
  return op.kind === 'indicator' ? indicatorSpec(op.indicator).valueKind : null
}

/** Comparators that make sense for a left operand. converges_with needs a price-scale tolerance. */
export function comparatorsFor(left: Operand): ComparatorSpec[] {
  const kind = valueKindOf(left)
  return COMPARATORS.filter(c => !c.tolerance || kind === 'price')
}

/** Indicators the right operand can be when compared against `left` (same unit). */
export function rightIndicatorsFor(left: Operand): IndicatorSpec[] {
  const kind = valueKindOf(left)
  return INDICATORS.filter(s => s.valueKind === kind)
}

/* ──────────────────────────── validation ──────────────────────────── */

export type Issue = { field: string; message: string }

/** Parses a user-typed number ("2,850", " 0.5 "). Empty or junk -> null. */
export function parseNum(text: string): number | null {
  const t = text.replace(/[,\s₹%×]/g, '')
  if (t === '' || !/^-?\d*\.?\d+$/.test(t)) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

function checkRange(field: string, label: string, v: number | undefined, min: number, max: number, integer: boolean, out: Issue[]) {
  if (v === undefined || !Number.isFinite(v)) {
    out.push({ field, message: `${label} is required.` })
  } else if (integer && !Number.isInteger(v)) {
    out.push({ field, message: `${label} must be a whole number.` })
  } else if (v < min || v > max) {
    out.push({ field, message: `${label} must be between ${min} and ${max}.` })
  }
}

/** Params and line of one indicator operand. Fields are prefixed with `side.`. */
export function validateOperand(op: Operand, side: 'left' | 'right'): Issue[] {
  const out: Issue[] = []
  if (op.kind === 'value') {
    if (!Number.isFinite(op.value)) out.push({ field: `${side}.value`, message: 'Enter a number.' })
    return out
  }
  if (!isIndicatorId(op.indicator)) {
    out.push({ field: side, message: 'Pick an indicator.' })
    return out
  }
  const spec = indicatorSpec(op.indicator)
  for (const p of spec.params) {
    checkRange(`${side}.${p.key}`, p.label, op.params[p.key], p.min, p.max, p.integer, out)
  }
  if (op.indicator === 'macd' && out.length === 0 && op.params.fast >= op.params.slow) {
    out.push({ field: `${side}.slow`, message: 'Slow period must be longer than fast.' })
  }
  if (spec.lines && !spec.lines.some(l => l.id === op.line)) {
    out.push({ field: `${side}.line`, message: 'Pick a line.' })
  }
  if (op.multiplier !== undefined) {
    checkRange(`${side}.multiplier`, 'Multiplier', op.multiplier, MULTIPLIER_RANGE.min, MULTIPLIER_RANGE.max, false, out)
  }
  return out
}

function sameOperand(a: Operand, b: Operand): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
}

/**
 * Every problem with a condition, keyed by field so the builder can show each
 * message next to its input. An empty list means the condition can be sent.
 */
export function validateCondition(c: StrategyCondition): Issue[] {
  const out: Issue[] = []
  if (!c.symbol.trim()) out.push({ field: 'symbol', message: 'Pick a stock symbol.' })
  if (!ALL_TF.includes(c.timeframe)) out.push({ field: 'timeframe', message: 'Pick a timeframe.' })

  if (c.kind === 'compare') {
    if (!c.symbol2.trim()) out.push({ field: 'symbol2', message: 'Pick a second stock.' })
    else if (c.symbol2.trim().toUpperCase() === c.symbol.trim().toUpperCase()) {
      out.push({ field: 'symbol2', message: 'Pick two different stocks.' })
    }
    checkRange('pct', 'Percent move', c.pct, 0.01, 100, false, out)
    return out
  }

  const cmp = COMPARATORS.find(x => x.id === c.comparator)
  if (c.left.kind !== 'indicator') {
    out.push({ field: 'left', message: 'The left side must be an indicator.' })
    return out
  }
  out.push(...validateOperand(c.left, 'left'))
  out.push(...validateOperand(c.right, 'right'))

  for (const op of [c.left, c.right]) {
    if (op.kind !== 'indicator' || !isIndicatorId(op.indicator)) continue
    const spec = indicatorSpec(op.indicator)
    const message = spec.timeframeHint ?? `${spec.label} is not available on this timeframe.`
    if (!spec.timeframes.includes(c.timeframe) && !out.some(x => x.message === message)) {
      out.push({ field: 'timeframe', message })
    }
  }

  if (!cmp) {
    out.push({ field: 'comparator', message: 'Pick a comparator.' })
    return out
  }
  if (!comparatorsFor(c.left).some(x => x.id === cmp.id)) {
    out.push({ field: 'comparator', message: `“${cmp.label}” only works on price-scale indicators.` })
  }

  if (cmp.pct) {
    if (c.right.kind !== 'value') {
      out.push({ field: 'right', message: 'A percent move needs a fixed percentage.' })
    } else {
      checkRange('right.value', 'Percent move', c.right.value, 0.01, 100, false, out)
    }
    checkRange('lookback', 'Lookback', c.lookback ?? DEFAULT_LOOKBACK, LOOKBACK_RANGE.min, LOOKBACK_RANGE.max, true, out)
    return out
  }

  if (cmp.tolerance) {
    if (c.right.kind !== 'indicator') {
      out.push({ field: 'right', message: 'Converges with needs an indicator to converge with.' })
    }
    checkRange('tolerancePct', 'Tolerance', c.tolerancePct ?? DEFAULT_TOLERANCE_PCT, TOLERANCE_RANGE.min, TOLERANCE_RANGE.max, false, out)
  }

  if (c.right.kind === 'indicator' && isIndicatorId(c.right.indicator)) {
    if (valueKindOf(c.right) !== valueKindOf(c.left)) {
      out.push({
        field: 'right',
        message: `${indicatorSpec(c.right.indicator).label} is on a different scale from ${indicatorSpec(c.left.indicator).label}.`,
      })
    } else if (sameOperand(c.left, c.right)) {
      out.push({ field: 'right', message: 'Both sides are identical, so this never changes.' })
    }
  } else if (c.right.kind === 'value' && Number.isFinite(c.right.value)) {
    const kind = valueKindOf(c.left)
    if (kind === 'percent') checkRange('right.value', 'Level', c.right.value, 0, 100, false, out)
    if ((kind === 'price' || kind === 'volume') && c.right.value < 0) {
      out.push({ field: 'right.value', message: 'Level cannot be negative.' })
    }
  }
  return out
}

/* ─────────────────────────── serialisation ─────────────────────────── */

/** Key-sorted deep copy, so equal conditions always serialise to the same string. */
export function canonical<T>(v: T): T {
  if (Array.isArray(v)) return v.map(canonical) as T
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(o).sort().filter(k => o[k] !== undefined).map(k => [k, canonical(o[k])]),
    ) as T
  }
  return v
}

/** Stable 31-bit FNV-1a hash of any value's canonical JSON. Equal content, equal number. */
export function hashJson(value: unknown): number {
  const s = JSON.stringify(canonical(value))
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) % 2147483646 + 1
}

/** Hash of a condition list and its joins. */
export function hashConditions(conds: StrategyCondition[], joins: Join[] = []): number {
  return hashJson({ conds, joins })
}

/* ──────────────────────────── sentences ──────────────────────────── */

/** One run of a plain-language sentence; `pill` marks a user-chosen value. */
export type SentencePart = { t: string; pill: boolean }

function fmtNum(n: number, kind: ValueKind | null): string {
  if (!Number.isFinite(n)) return '—'
  const s = n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
  return kind === 'price' ? '₹' + s : s
}

/** "EMA(20)", "lower Bollinger Band(20, 2)", "MACD(12, 26, 9) signal line", "price". */
export function indicatorLabel(op: IndicatorOperand): string {
  if (!isIndicatorId(op.indicator)) return '—'
  const spec = indicatorSpec(op.indicator)
  const args = spec.params.map(p => fmtNum(op.params[p.key], null)).join(', ')
  const name = args ? `${spec.short}(${args})` : spec.short
  const line = spec.lines?.find(l => l.id === op.line)
  const lineText = line ? (line.phrase ?? line.label) : ''
  if (!lineText) return name
  return spec.lineFirst ? `${lineText} ${name}` : `${name} ${lineText}`
}

export function timeframePhrase(tf: Timeframe): string {
  return TIMEFRAMES.find(t => t.id === tf)?.phrase ?? tf
}

/**
 * Sentence parts for one condition, without the timeframe. `withSymbol` is
 * false when the previous condition already named the same stock.
 */
export function conditionParts(c: StrategyCondition, withSymbol = true): SentencePart[] {
  const parts: SentencePart[] = []
  const text = (t: string) => parts.push({ t, pill: false })
  const pill = (t: string) => parts.push({ t, pill: true })
  const sym = c.symbol.trim() || '—'

  if (c.kind === 'compare') {
    pill(sym)
    text(c.comparator === 'falls_by_pct' ? ' underperforms ' : ' outperforms ')
    pill(c.symbol2.trim() || '—')
    text(' by ')
    pill(fmtNum(c.pct, null) + '%')
    return parts
  }

  if (withSymbol) {
    pill(sym)
    text(' ')
  }
  pill(c.left.kind === 'indicator' ? indicatorLabel(c.left) : fmtNum(c.left.value, null))

  const cmp = COMPARATORS.find(x => x.id === c.comparator)
  if (!cmp) {
    text(' …')
    return parts
  }
  if (cmp.pct) {
    text(` ${c.comparator === 'rises_by_pct' ? 'rises' : 'falls'} by `)
    pill((c.right.kind === 'value' ? fmtNum(c.right.value, null) : '—') + '%')
    const n = c.lookback ?? DEFAULT_LOOKBACK
    text(` over ${n === 1 ? '1 bar' : `${fmtNum(n, null)} bars`}`)
    return parts
  }

  text(` ${cmp.label} `)
  if (c.right.kind === 'value') {
    pill(fmtNum(c.right.value, valueKindOf(c.left)))
  } else {
    if (c.right.multiplier !== undefined && c.right.multiplier !== 1) {
      pill(fmtNum(c.right.multiplier, null) + '×')
      text(' ')
    }
    text('its ')
    pill(indicatorLabel(c.right))
  }
  if (cmp.tolerance) {
    text(' (within ')
    pill(fmtNum(c.tolerancePct ?? DEFAULT_TOLERANCE_PCT, null) + '%')
    text(')')
  }
  return parts
}

/**
 * The entry clause for a list of conditions: "RELIANCE price crosses above its
 * EMA(20) on the daily chart". A timeframe shared by every condition is said
 * once at the end; otherwise each condition names its own.
 */
export function conditionsSentence(conds: StrategyCondition[], joins: Join[]): SentencePart[] {
  const parts: SentencePart[] = []
  const shared = conds.every(c => c.timeframe === conds[0]?.timeframe)
  conds.forEach((c, i) => {
    if (i > 0) parts.push({ t: ` ${(joins[i - 1] ?? 'AND').toLowerCase()} `, pill: false })
    const prev = conds[i - 1]
    const sameSym = !!prev && c.kind === 'rule' && prev.symbol.trim() === c.symbol.trim()
    parts.push(...conditionParts(c, !sameSym))
    if (!shared) parts.push({ t: ` on ${timeframePhrase(c.timeframe)}`, pill: false })
  })
  if (shared && conds.length) parts.push({ t: ` on ${timeframePhrase(conds[0].timeframe)}`, pill: false })
  return parts
}

/** Short label for what a condition is waiting for, e.g. "₹2,850", "EMA(20)", "2× average volume(20)". */
export function triggerLabel(c: StrategyCondition): string {
  if (c.kind === 'compare') return fmtNum(c.pct, null) + '%'
  if (c.right.kind === 'value') {
    return COMPARATORS.find(x => x.id === c.comparator)?.pct
      ? fmtNum(c.right.value, null) + '%'
      : fmtNum(c.right.value, valueKindOf(c.left))
  }
  const m = c.right.multiplier
  return (m !== undefined && m !== 1 ? fmtNum(m, null) + '× ' : '') + indicatorLabel(c.right)
}

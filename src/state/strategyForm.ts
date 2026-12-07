/**
 * The builder edits a form (text inputs may be half-typed); the strategy
 * stores a StrategySpec. These two pure functions convert between them.
 */
import { draftOf } from './condEdit'
import type { Join, StrategyCondition } from './conditions'
import type { StrategySpec } from './strategy'
import type { CondDraft, SizingMode } from './types'

export const FORM_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as const
/** Mon..Fri -> JS getDay numbers. */
const DAY_NUM: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

export type StrategyForm = {
  conds: CondDraft[]
  join: Join
  timeOn: boolean
  tStart: string
  tEnd: string
  days: Record<string, boolean>
  side: 'BUY' | 'SELL'
  actionSymbol: string
  sizing: SizingMode
  qty: string
  /** UI only: whether the exit-rules panel is expanded. Never affects the spec. */
  exitOpen: boolean
  tpOn: boolean
  tp: string
  slOn: boolean
  sl: string
  risk: number
}

/** A number from a text input; anything unparseable becomes 0 so validation flags it (and it stays JSON-safe). */
const num = (text: string) => {
  const n = Number(text.trim())
  return text.trim() !== '' && Number.isFinite(n) ? n : 0
}

/** The one spelling of a symbol that validation, the feed and the engine all use. */
export const normSymbol = (s: string) => s.trim().toUpperCase()

/** A condition with its symbols normalised. */
export function normConditionSymbols(c: StrategyCondition): StrategyCondition {
  return c.kind === 'compare'
    ? { ...c, symbol: normSymbol(c.symbol), symbol2: normSymbol(c.symbol2) }
    : { ...c, symbol: normSymbol(c.symbol) }
}

/**
 * The risk input: whole rupees only. Grouping commas, "₹" and spaces are
 * ignored and decimals are rounded ("2,500.6" -> 2501); anything that isn't a
 * number becomes 0 so validation flags it. A decimal point is never dropped
 * (it used to turn 2500.5 into 25005).
 */
export function parseRupees(text: string): number {
  const cleaned = String(text).replace(/[₹,\s]/g, '')
  if (cleaned === '') return 0
  const n = Number(cleaned)
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0
}

export function formFromSpec(spec: StrategySpec): StrategyForm {
  const w = spec.window
  const { takeProfitPct: tp, stopLossPct: sl } = spec.exits
  return {
    conds: spec.conditions.map(c => draftOf(structuredClone(c))),
    join: spec.join,
    timeOn: w !== null,
    tStart: w?.start ?? '09:20',
    tEnd: w?.end ?? '15:00',
    days: Object.fromEntries(FORM_DAYS.map(d => [d, w ? w.days.includes(DAY_NUM[d]) : true])),
    side: spec.action.side,
    actionSymbol: spec.action.symbol,
    sizing: spec.action.sizing.mode,
    qty: spec.action.sizing.mode === 'fixed' ? String(spec.action.sizing.qty) : '25',
    exitOpen: tp !== null || sl !== null,
    tpOn: tp !== null,
    tp: tp !== null ? String(tp) : '4',
    slOn: sl !== null,
    sl: sl !== null ? String(sl) : '2',
    risk: spec.riskCeiling,
  }
}

/** The spec the form describes. Fields the form doesn't edit (entry mode, paper capital) come from `base`. */
export function specFromForm(f: StrategyForm, base: StrategySpec): StrategySpec {
  return {
    entryMode: base.entryMode,
    conditions: f.conds.map(d => normConditionSymbols(d.cond)),
    join: f.join,
    window: f.timeOn
      ? { start: f.tStart, end: f.tEnd, days: FORM_DAYS.filter(d => f.days[d]).map(d => DAY_NUM[d]) }
      : null,
    action: {
      side: f.side,
      symbol: normSymbol(f.actionSymbol),
      sizing: f.sizing === 'auto' ? { mode: 'auto' } : { mode: 'fixed', qty: num(f.qty) },
    },
    // Exits follow their own toggles, whether or not the panel is open.
    exits: { takeProfitPct: f.tpOn ? num(f.tp) : null, stopLossPct: f.slOn ? num(f.sl) : null },
    riskCeiling: f.risk,
    paperCapital: base.paperCapital,
  }
}

/**
 * The builder edits a form (text inputs may be half-typed); the strategy
 * stores a StrategySpec. These two pure functions convert between them.
 */
import { draftOf, normConditionSymbols, normSymbol, numIN } from '@nct/core'
import type { Join, StrategySpec } from '@nct/core'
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

export type RiskInput = { ok: true; risk: number } | { ok: false; message: string }

/**
 * Checks what was typed in the risk box before it becomes the risk ceiling.
 * Refuses anything that isn't whole rupees and anything above the paper
 * capital (no planned loss per trade can be larger than the account), so a
 * runaway value like ₹25,00,90,99,999 is never stored. Empty is allowed while
 * typing (it becomes 0, which validation flags).
 */
export function riskInput(text: string, paperCapital: number): RiskInput {
  const cleaned = String(text).replace(/[₹,\s]/g, '')
  if (cleaned === '') return { ok: true, risk: 0 }
  if (!/^\d+(\.\d*)?$/.test(cleaned)) return { ok: false, message: 'Enter the risk in whole rupees, e.g. 2,500.' }
  const risk = parseRupees(cleaned)
  if (risk > paperCapital) {
    return { ok: false, message: `The risk per trade can't be more than the ₹${numIN(paperCapital, 0, 0)} paper capital.` }
  }
  return { ok: true, risk }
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

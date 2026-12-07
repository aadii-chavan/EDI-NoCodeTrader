/**
 * Whole-strategy validation. Errors block a paper run and activation;
 * warnings explain behaviour the user might not expect.
 */
import type { Instrument } from '../data/instruments'
import { FORCE_CLOSE_MIN, MARKET_OPEN_MIN } from '../engine/market'
import { DAILY_EVAL_MIN } from '../engine/paper'
import { COMPARATORS, TIMEFRAMES, validateCondition } from './conditions'
import { MAX_CONDITIONS, fastestTimeframe } from './strategy'
import type { StrategySpec } from './strategy'

export type SpecIssue = { path: string; severity: 'error' | 'warning'; message: string }

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
const minutes = (t: string) => {
  const m = HHMM.exec(t)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

const isEvent = (cmp: string) => COMPARATORS.find(c => c.id === cmp)?.event === true
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

export function validateSpec(
  spec: StrategySpec,
  instruments: Instrument[],
  opts: { paperDays?: number } = {},
): SpecIssue[] {
  const out: SpecIssue[] = []
  const error = (path: string, message: string) => out.push({ path, severity: 'error', message })
  const warn = (path: string, message: string) => out.push({ path, severity: 'warning', message })
  // Exact match: the engine and the feed look symbols up exactly as stored
  // (the form and the loader normalise them), so validation must too.
  const listed = (s: string) => instruments.some(i => i.symbol === s)

  /* conditions */
  if (spec.conditions.length > MAX_CONDITIONS) {
    error('conditions', `A strategy can have at most ${MAX_CONDITIONS} conditions.`)
  }
  if (spec.entryMode === 'condition') {
    if (spec.conditions.length === 0) error('conditions', 'Add at least one entry condition.')
    spec.conditions.forEach((c, i) => {
      const base = `conditions.${i}`
      for (const issue of validateCondition(c)) error(`${base}.${issue.field}`, issue.message)
      if (c.symbol.trim() && !listed(c.symbol)) error(`${base}.symbol`, `“${c.symbol}” is not a listed instrument.`)
      if (c.kind === 'compare' && c.symbol2.trim() && !listed(c.symbol2)) {
        error(`${base}.symbol2`, `“${c.symbol2}” is not a listed instrument.`)
      }
    })
  }

  /* action */
  const sym = spec.action.symbol
  if (!sym.trim()) error('action.symbol', 'Pick the stock to trade.')
  else if (!listed(sym)) error('action.symbol', `“${sym}” is not a listed instrument.`)
  if (spec.action.sizing.mode === 'fixed') {
    const q = spec.action.sizing.qty
    if (!Number.isInteger(q) || q < 1) error('action.sizing.qty', 'Quantity must be a whole number of at least 1.')
  }

  /* exits */
  const pct = (path: string, label: string, v: number | null) => {
    if (v !== null && !(Number.isFinite(v) && v >= 0.01 && v <= 100)) {
      error(path, `${label} must be between 0.01% and 100%.`)
    }
  }
  pct('exits.takeProfitPct', 'Take profit', spec.exits.takeProfitPct)
  pct('exits.stopLossPct', 'Stop loss', spec.exits.stopLossPct)

  /* money */
  if (!(Number.isFinite(spec.paperCapital) && spec.paperCapital > 0)) {
    error('paperCapital', 'Paper capital must be more than ₹0.')
  }
  if (!(Number.isFinite(spec.riskCeiling) && spec.riskCeiling > 0)) {
    error('riskCeiling', 'The risk ceiling must be more than ₹0.')
  } else if (!Number.isInteger(spec.riskCeiling)) {
    error('riskCeiling', 'Enter the risk ceiling in whole rupees.')
  } else if (spec.riskCeiling > spec.paperCapital) {
    error('riskCeiling', 'The risk ceiling cannot be more than the paper capital.')
  }

  /* time window */
  if (spec.window) {
    const s = minutes(spec.window.start)
    const e = minutes(spec.window.end)
    if (s === null) error('window.start', 'Enter a start time as HH:MM.')
    if (e === null) error('window.end', 'Enter an end time as HH:MM.')
    if (s !== null && e !== null && s >= e) error('window.end', 'The end time must be after the start time.')
    else if (s !== null && e !== null && (e <= MARKET_OPEN_MIN || s >= FORCE_CLOSE_MIN)) {
      error('window.start', `This window is outside market hours (${hhmm(MARKET_OPEN_MIN)}–${hhmm(FORCE_CLOSE_MIN)}), so the strategy could never trade.`)
    }
    if (spec.window.days.length === 0) error('window.days', 'Pick at least one day.')
    else if (spec.window.days.some(d => !Number.isInteger(d) || d < 1 || d > 5)) {
      error('window.days', 'Trading days must be Monday to Friday.')
    }
  }

  /* warnings (condition mode only: they describe how conditions combine) */
  if (spec.entryMode === 'condition' && spec.conditions.length > 0) {
    const events = spec.conditions.filter(c => c.kind === 'rule' && isEvent(c.comparator))
    if (spec.join === 'AND' && events.length >= 2) {
      warn('join', 'Two “crosses” conditions joined with AND must both flip on the same bar, which is rare. Consider OR, or “is above / is below” for one of them.')
    }
    const tfs = new Set(spec.conditions.map(c => c.timeframe))
    if (tfs.size === 1 && tfs.has('1D')) {
      const days = opts.paperDays ?? 3
      warn('conditions', `Every condition uses the daily chart, so the rule is checked once per trading day, at ${hhmm(DAILY_EVAL_MIN)} on the previous session's completed candle: about ${days} checks in a ${days}-day paper run.`)
      const w = spec.window
      const s = w ? minutes(w.start) : null
      const e = w ? minutes(w.end) : null
      if (s !== null && e !== null && s < e && (DAILY_EVAL_MIN < s || DAILY_EVAL_MIN >= e)) {
        warn('window', `Daily-only strategies are checked at ${hhmm(DAILY_EVAL_MIN)}, which is outside your time window, so every signal would be rejected.`)
      }
    } else if (tfs.size > 1) {
      const fast = TIMEFRAMES.find(t => t.id === fastestTimeframe(spec))?.label ?? ''
      warn('conditions', `Conditions use different timeframes. The rule is evaluated at the fastest one (${fast}); each condition reads its own last completed bar, and a cross counts only once.`)
    }
  }
  warn('intraday', `Positions are intraday and close at ${hhmm(FORCE_CLOSE_MIN)}.`)
  return out
}

export const errorsOf = (issues: SpecIssue[]) => issues.filter(i => i.severity === 'error')
export const warningsOf = (issues: SpecIssue[]) => issues.filter(i => i.severity === 'warning')

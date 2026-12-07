/**
 * The strategy model: what a strategy is (StrategySpec), its lifecycle record
 * (Strategy), its fingerprint (specHash) and pure update helpers. Everything is
 * plain JSON; helpers never read the clock — `now` is passed in.
 */
import type { PaperRun } from '../engine/types'
import { conditionsSentence, hash64 } from './conditions'
import type { Join, SentencePart, StrategyCondition, Timeframe } from './conditions'
import { inr } from '../lib/format'

export const MAX_CONDITIONS = 3
export const DEFAULT_PAPER_CAPITAL = 500000

/** Weekday numbers follow JS `Date#getDay`: 0 = Sunday … 6 = Saturday. */
export const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
export const TRADING_WEEKDAYS = [1, 2, 3, 4, 5]

/** How a strategy sizes its trades (stored in the spec). */
export type SizingRule = { mode: 'auto' } | { mode: 'fixed'; qty: number }

export type TimeWindow = {
  /** 'HH:MM', IST. */
  start: string
  end: string
  days: number[]
}

export type StrategySpec = {
  /** 'immediate' trades once at the start of a run, ignoring conditions. Not offered in the builder UI. */
  entryMode: 'condition' | 'immediate'
  conditions: StrategyCondition[]
  /** One join for the whole strategy. */
  join: Join
  /** null = run all session. */
  window: TimeWindow | null
  action: { side: 'BUY' | 'SELL'; symbol: string; sizing: SizingRule }
  /** null = off. Independent of whether any UI panel is open. */
  exits: { takeProfitPct: number | null; stopLossPct: number | null }
  /** Maximum ₹ at risk per trade. */
  riskCeiling: number
  /** Notional ₹ capital the paper run trades with. */
  paperCapital: number
}

export type StrategyStatus = 'draft' | 'paper_running' | 'paper_complete' | 'live' | 'paused'

export type Strategy = {
  id: string
  /** May be blank: displayName() falls back to "<symbol> strategy". */
  name: string
  spec: StrategySpec
  status: StrategyStatus
  /** The latest paper run (kept after edits; activation checks its specHash). */
  paper: PaperRun | null
  /** The run backing a live/paused strategy. */
  live: PaperRun | null
  algoId: string | null
  /**
   * How the strategy went live: after a completed paper run ('paper'), or
   * directly, skipping the paper run ('direct', real orders only). Absent
   * when it isn't live.
   */
  liveSource?: 'paper' | 'direct'
  createdAt: number
  updatedAt: number
}

/**
 * Fingerprint of everything that changes how a strategy trades: a 64-bit hash
 * of the spec's canonical JSON. The name is not part of the spec.
 */
export function specHash(spec: StrategySpec): string {
  return hash64(spec)
}

export function displayName(s: Pick<Strategy, 'name' | 'spec'>): string {
  const sym = s.spec.action.symbol.trim()
  return s.name.trim() || (sym ? `${sym} strategy` : 'Untitled strategy')
}

/** A new strategy's starting spec: RELIANCE price crosses above ₹2,850 on the daily chart. */
export function defaultSpec(symbol = 'RELIANCE', refPrice = 2850): StrategySpec {
  return {
    entryMode: 'condition',
    conditions: [{
      kind: 'rule', symbol, timeframe: '1D',
      left: { kind: 'indicator', indicator: 'price', params: {} },
      comparator: 'crosses_above',
      right: { kind: 'value', value: Math.round(refPrice) },
    }],
    join: 'AND',
    window: null,
    action: { side: 'BUY', symbol, sizing: { mode: 'auto' } },
    exits: { takeProfitPct: 4, stopLossPct: 2 },
    riskCeiling: 5000,
    paperCapital: DEFAULT_PAPER_CAPITAL,
  }
}

/** The fastest timeframe among the conditions (what the engine evaluates at). */
export function fastestTimeframe(spec: StrategySpec): Timeframe {
  const order: Timeframe[] = ['1m', '5m', '15m', '1h', '1D']
  let best = 4
  for (const c of spec.conditions) best = Math.min(best, order.indexOf(c.timeframe))
  return spec.entryMode === 'immediate' && spec.conditions.length === 0 ? '1m' : order[best]
}

/** The whole strategy as one plain-English sentence; `pill` marks user-chosen values. */
export function strategySentence(spec: StrategySpec): SentencePart[] {
  const parts: SentencePart[] = []
  const text = (t: string) => parts.push({ t, pill: false })
  const pill = (t: string) => parts.push({ t, pill: true })
  const immediate = spec.entryMode === 'immediate'
  const joins = spec.conditions.slice(1).map(() => spec.join)

  if (!immediate) {
    text('When ')
    parts.push(...conditionsSentence(spec.conditions, joins))
    if (spec.window) {
      text(' between ')
      pill(`${spec.window.start}–${spec.window.end}`)
      text(' on ' + spec.window.days.map(d => WEEKDAY_NAMES[d] ?? '?').join(', '))
    }
    text(', ')
  }
  // A SELL entry opens an intraday short: the position is bought back by 15:15.
  const side = spec.action.side === 'BUY' ? 'buy' : 'short-sell (intraday)'
  pill(immediate ? side[0].toUpperCase() + side.slice(1) : side)
  text(' ')
  pill(spec.action.sizing.mode === 'auto' ? 'a volatility-adjusted quantity' : `${spec.action.sizing.qty} shares`)
  text(' of ')
  pill(spec.action.symbol.trim() || '—')
  if (immediate) text(' immediately on activation')
  text(', risking no more than ')
  pill(inr(spec.riskCeiling))
  text(' on the trade')
  const { takeProfitPct: tp, stopLossPct: sl } = spec.exits
  if (tp !== null || sl !== null) {
    text('. Exit at ')
    if (tp !== null) pill(`+${tp}% profit`)
    if (tp !== null && sl !== null) text(' or ')
    if (sl !== null) pill(`−${sl}% loss`)
  }
  text('.')
  return parts
}

/* ── pure reducer-style helpers ── */

export function createStrategy(input: {
  id: string; name?: string; spec?: StrategySpec; now: number
}): Strategy {
  return {
    id: input.id,
    name: input.name ?? '',
    spec: input.spec ?? defaultSpec(),
    status: 'draft',
    paper: null,
    live: null,
    algoId: null,
    createdAt: input.now,
    updatedAt: input.now,
  }
}

/** A fresh draft copy: new id, no paper run, no Algo-ID. */
export function duplicateStrategy(s: Strategy, newId: string, now: number): Strategy {
  return {
    ...createStrategy({ id: newId, spec: structuredClone(s.spec), now }),
    name: s.name.trim() ? `${s.name.trim()} (copy)` : '',
  }
}

/** Renaming is metadata, so it's allowed in any status. */
export function renameStrategy(s: Strategy, name: string, now: number): Strategy {
  return { ...s, name, updatedAt: now }
}

/** Spec edits are only accepted on drafts; anything else comes back unchanged. */
export function updateSpec(s: Strategy, spec: StrategySpec, now: number): Strategy {
  if (s.status !== 'draft') return s
  return { ...s, spec, updatedAt: now }
}

export function canRemove(s: Strategy): boolean {
  return s.status !== 'live' && s.status !== 'paused' && s.status !== 'paper_running'
}

/** Removes a strategy unless it is live, paused or mid paper run. */
export function removeStrategy(list: Strategy[], id: string): Strategy[] {
  const s = list.find(x => x.id === id)
  return s && canRemove(s) ? list.filter(x => x.id !== id) : list
}

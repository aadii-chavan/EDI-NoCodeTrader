/**
 * Shape checks for strategies read back from storage. Stored JSON can be
 * corrupt, hand-edited or written by an older build, so nothing is trusted:
 * parseStrategy returns a Strategy only when every field has the right type
 * and range, and null otherwise (the caller drops it and counts it).
 *
 * Drafts may carry placeholder zeros from half-typed form fields (an emptied
 * stop-loss input is stored as 0 so validation can flag it); every other
 * status must hold a spec the engine can run: exits, risk ceiling and
 * quantity above 0. Paper capital must be above 0 for every status.
 */
import { COMPARATORS, TIMEFRAMES, isIndicatorId } from './conditions'
import type { Operand, StrategyCondition } from './conditions'
import type { Strategy, StrategySpec, StrategyStatus } from './strategy'
import type { PaperEvent, PaperPosition, PaperRun, PaperTrade } from '../engine/types'
import { normConditionSymbols, normSymbol } from './strategyForm'

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const str = (v: unknown): v is string => typeof v === 'string'
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => typeof v === 'string' && (list as readonly string[]).includes(v)
const optFin = (v: unknown) => v === undefined || fin(v)
const nullFin = (v: unknown) => v === null || fin(v)

export const STATUSES: readonly StrategyStatus[] = ['draft', 'paper_running', 'paper_complete', 'live', 'paused']
const TIMEFRAME_IDS = TIMEFRAMES.map(t => t.id)
const COMPARATOR_IDS = COMPARATORS.map(c => c.id)
const EVENT_KINDS: readonly PaperEvent['kind'][] = [
  'scan', 'signal', 'validation', 'sizing', 'compliance', 'fill', 'exit', 'reject', 'session', 'complete', 'gap',
]

function operandOk(v: unknown): v is Operand {
  if (!isObj(v)) return false
  if (v.kind === 'value') return fin(v.value)
  return v.kind === 'indicator'
    && str(v.indicator) && isIndicatorId(v.indicator)
    && isObj(v.params) && Object.values(v.params).every(fin)
    && (v.line === undefined || str(v.line))
    && optFin(v.multiplier)
}

function conditionOk(v: unknown): v is StrategyCondition {
  if (!isObj(v) || !str(v.symbol) || !oneOf(v.timeframe, TIMEFRAME_IDS)) return false
  if (v.kind === 'compare') {
    return str(v.symbol2) && oneOf(v.comparator, ['rises_by_pct', 'falls_by_pct'] as const) && fin(v.pct)
  }
  return v.kind === 'rule'
    && oneOf(v.comparator, COMPARATOR_IDS)
    && operandOk(v.left) && operandOk(v.right)
    && optFin(v.lookback) && optFin(v.tolerancePct)
}

/** `strict`: the spec must be runnable (any status but draft). */
export function specOk(v: unknown, strict: boolean): v is StrategySpec {
  if (!isObj(v)) return false
  const positive = (n: unknown) => fin(n) && (strict ? n > 0 : n >= 0)
  const exitOk = (n: unknown) => n === null || positive(n)
  const w = v.window
  const windowOk = w === null || (isObj(w) && str(w.start) && str(w.end)
    && Array.isArray(w.days) && w.days.every(d => Number.isInteger(d) && d >= 0 && d <= 6))
  const a = v.action
  const sizingOk = isObj(a) && isObj(a.sizing)
    && (a.sizing.mode === 'auto' || (a.sizing.mode === 'fixed' && positive(a.sizing.qty)))
  const ex = v.exits
  return oneOf(v.entryMode, ['condition', 'immediate'] as const)
    && Array.isArray(v.conditions) && v.conditions.every(conditionOk)
    && oneOf(v.join, ['AND', 'OR'] as const)
    && windowOk
    && isObj(a) && oneOf(a.side, ['BUY', 'SELL'] as const) && str(a.symbol) && sizingOk
    && isObj(ex) && exitOk(ex.takeProfitPct) && exitOk(ex.stopLossPct)
    && positive(v.riskCeiling)
    && fin(v.paperCapital) && v.paperCapital > 0
}

function eventOk(v: unknown): v is PaperEvent {
  return isObj(v) && str(v.id) && fin(v.at) && oneOf(v.kind, EVENT_KINDS) && str(v.title) && str(v.detail)
    && (v.reason === undefined || str(v.reason)) && optFin(v.qty) && optFin(v.price)
}

function positionOk(v: unknown): v is PaperPosition {
  return isObj(v) && oneOf(v.side, ['BUY', 'SELL'] as const) && str(v.symbol)
    && fin(v.qty) && v.qty > 0 && fin(v.entryPrice) && v.entryPrice > 0 && fin(v.entryAt)
    && nullFin(v.stopPrice) && nullFin(v.targetPrice) && fin(v.entryCosts)
}

function tradeOk(v: unknown): v is PaperTrade {
  return isObj(v) && oneOf(v.side, ['BUY', 'SELL'] as const) && str(v.symbol) && str(v.exitReason)
    && [v.qty, v.entryPrice, v.entryAt, v.exitPrice, v.exitAt, v.grossPnl, v.costs, v.netPnl].every(fin)
}

/** A stored run, or null. Runs saved before the 64-bit hash keep a hash that can never match. */
export function parseRun(v: unknown): PaperRun | null {
  if (!isObj(v)) return null
  const hash = str(v.specHash) ? v.specHash : fin(v.specHash) ? `legacy-${v.specHash}` : null
  const ok = hash !== null
    && oneOf(v.mode, ['paper', 'live'] as const)
    && oneOf(v.status, ['running', 'complete', 'stopped'] as const)
    && [v.targetTradingDays, v.tradingDaysCompleted, v.startedAt, v.cursor, v.checks, v.signals, v.rejections, v.seq].every(fin)
    && (v.seenEventBars === undefined || (Array.isArray(v.seenEventBars) && v.seenEventBars.every(nullFin)))
    && (v.skipDay === undefined || nullFin(v.skipDay))
    && Array.isArray(v.events) && v.events.every(eventOk)
    && (v.position === null || positionOk(v.position))
    && Array.isArray(v.trades) && v.trades.every(tradeOk)
  if (!ok) return null
  // Runs saved before the event latch existed start with an empty one.
  const { lastSignalAt: _old, ...rest } = v
  void _old
  return {
    ...rest, specHash: hash,
    seenEventBars: Array.isArray(v.seenEventBars) ? v.seenEventBars : [],
    skipDay: fin(v.skipDay) ? v.skipDay : null,
  } as PaperRun
}

/** A stored strategy with every field checked, or null when anything is off. */
export function parseStrategy(v: unknown): Strategy | null {
  if (!isObj(v) || !str(v.id) || !v.id || !str(v.name) || !oneOf(v.status, STATUSES)) return null
  if (!specOk(v.spec, v.status !== 'draft')) return null
  if (!fin(v.createdAt) || !fin(v.updatedAt) || !(v.algoId === null || str(v.algoId))) return null
  if (v.liveSource !== undefined && !oneOf(v.liveSource, ['paper', 'direct'] as const)) return null
  const paper = v.paper === null ? null : parseRun(v.paper)
  const live = v.live === null ? null : parseRun(v.live)
  if ((v.paper !== null && !paper) || (v.live !== null && !live)) return null
  // Symbols are normalised on load, so validation and the engine agree on them.
  const spec = v.spec as StrategySpec
  return {
    ...(v as Strategy),
    spec: { ...spec, conditions: spec.conditions.map(normConditionSymbols), action: { ...spec.action, symbol: normSymbol(spec.action.symbol) } },
    paper, live,
  }
}

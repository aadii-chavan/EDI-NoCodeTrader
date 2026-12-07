/**
 * Loading one user's strategies: the per-user store, then shape-checked and
 * status-repaired, or the sample strategies on a first sign-in. App layer
 * (uses the shared feed), but deterministic for a given `now`.
 */
import {
  SAMPLE_STRATEGIES, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, istDayStart, istParts, istTime, isTradingDay,
  previousTradingDay, MIN_PAPER_DAYS, createPaperRun, stepPaperRun, reconcileStatus, specHash,
} from '@nct/core'
import type { MarketFeed, PaperRun, Strategy, StrategySpec } from '@nct/core'
import { loadStrategies } from './strategyStore'
import type { StorageLike } from './strategyStore'
import { FEED, makeAlgoId } from './usePaperRunner'

/** IST midnight of the latest trading day whose session has closed by `now`. */
function lastClosedSession(now: number): number {
  return isTradingDay(now) && istParts(now).minutes >= MARKET_CLOSE_MIN ? istDayStart(now) : previousTradingDay(now)
}

/**
 * A genuine paper run of `spec`: the engine run on the feed over the last
 * MIN_PAPER_DAYS full sessions before `now`. Null if it somehow didn't complete.
 */
export function completedPaperRun(spec: StrategySpec, now: number, feed: MarketFeed = FEED): PaperRun | null {
  const last = lastClosedSession(now)
  let first = last
  for (let k = 1; k < MIN_PAPER_DAYS; k++) first = previousTradingDay(first)
  const start = istTime(first, MARKET_OPEN_MIN)
  const { run } = stepPaperRun(createPaperRun(specHash(spec), start), spec, feed, istTime(last, MARKET_CLOSE_MIN))
  return run.status === 'complete' ? run : null
}

/** First sign-in: the samples, with real completed paper runs where the sample says paper_complete. */
export function seedSamples(now: number, feed: MarketFeed = FEED): Strategy[] {
  return SAMPLE_STRATEGIES.map(sample => {
    const s: Strategy = { ...structuredClone(sample), createdAt: now, updatedAt: now }
    if (s.status !== 'paper_complete') return s
    const paper = completedPaperRun(s.spec, now, feed)
    return paper ? { ...s, paper } : { ...s, status: 'draft' }
  })
}

/** Repairs every status, then makes sure no two strategies share an Algo-ID. */
export function reconcileAll(list: Strategy[], newAlgoId = makeAlgoId): { strategies: Strategy[]; demoted: number } {
  let demoted = 0
  const taken = new Set<string>()
  const strategies = list.map(s0 => {
    const s = reconcileStatus(s0)
    if (s.status !== s0.status) demoted++
    if (!s.algoId) return s
    if (!taken.has(s.algoId)) {
      taken.add(s.algoId)
      return s
    }
    const algoId = newAlgoId(taken)
    taken.add(algoId)
    return { ...s, algoId }
  })
  return { strategies, demoted }
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

const SAMPLES = new Map(SAMPLE_STRATEGIES.map(s => [s.id, s]))
const blank = (s: string) => !s.trim()

/**
 * A saved copy of a sample strategy, still a draft, with a stock left blank
 * (shown as "—" on its card) or a risk outside 1 rupee to the paper capital
 * (like the old runaway ₹25,00,90,99,999): those fields are restored so the
 * card reads as a full sentence with a real stock. A blank stock takes the
 * strategy's own stock where it has one, else the sample's. Everything else
 * the user changed is kept. Returns null when nothing needed repair.
 */
export function completeSeededDraft(s: Strategy): Strategy | null {
  const sample = SAMPLES.get(s.id)
  if (!sample || s.status !== 'draft') return null
  const spec = s.spec
  let changed = false
  const action = blank(spec.action.symbol)
    ? spec.conditions.map(c => c.symbol).find(x => !blank(x)) ?? sample.spec.action.symbol
    : spec.action.symbol
  if (action !== spec.action.symbol) changed = true
  const conditions = spec.conditions.map((c, i) => {
    const was = sample.spec.conditions[i]
    let next = c
    if (blank(c.symbol)) next = { ...next, symbol: action }
    if (c.kind === 'compare' && blank(c.symbol2)) {
      next = { ...next, symbol2: was?.kind === 'compare' && !blank(was.symbol2) ? was.symbol2 : sample.spec.action.symbol } as typeof c
    }
    if (next !== c) changed = true
    return next
  })
  const r = spec.riskCeiling
  const riskOk = Number.isInteger(r) && r > 0 && r <= spec.paperCapital
  if (!riskOk) changed = true
  if (!changed) return null
  return {
    ...s,
    spec: {
      ...spec,
      conditions,
      action: { ...spec.action, symbol: action },
      riskCeiling: riskOk ? r : sample.spec.riskCeiling,
    },
  }
}

export type UserLoad = { strategies: Strategy[]; note: string }

/** One user's strategies at sign-in, with a one-line note when anything had to be repaired. */
export function loadUserStrategies(email: string, now: number, storage?: StorageLike, feed: MarketFeed = FEED): UserLoad {
  const r = loadStrategies(email, now, storage)
  if (r.fresh) return { strategies: seedSamples(now, feed), note: '' }
  let completed = 0
  const loaded = r.strategies.map(s => {
    const fixed = completeSeededDraft(s)
    if (fixed) completed++
    return fixed ?? s
  })
  const { strategies, demoted } = reconcileAll(loaded)
  const notes: string[] = []
  if (completed) notes.push(`Restored a missing stock or an out-of-range risk on ${completed} sample ${plural(completed, 'draft', 'drafts')}.`)
  if (r.backedUp) {
    notes.push(r.backedUp === 'newer'
      ? 'Your saved strategies were written by a newer version of the app. They are kept in a backup and this session starts empty.'
      : 'Your saved strategies could not be read. They are kept in a backup and this session starts empty.')
  }
  if (r.dropped) notes.push(`${r.dropped} saved ${plural(r.dropped, 'strategy was', 'strategies were')} unreadable and skipped.`)
  if (demoted) notes.push(`${demoted} ${plural(demoted, 'strategy was', 'strategies were')} moved back to draft: no completed paper run matches ${plural(demoted, 'its', 'their')} current rules.`)
  return { strategies, note: notes.join(' ') }
}

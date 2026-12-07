/**
 * Loading one user's strategies: the per-user store, then shape-checked and
 * status-repaired, or the sample strategies on a first sign-in. App layer
 * (uses the shared feed), but deterministic for a given `now`.
 */
import { SAMPLE_STRATEGIES } from '../data/mock'
import type { MarketFeed } from '../engine/feed'
import {
  MARKET_CLOSE_MIN, MARKET_OPEN_MIN, istDayStart, istParts, istTime, isTradingDay, previousTradingDay,
} from '../engine/market'
import { MIN_PAPER_DAYS, createPaperRun, stepPaperRun } from '../engine/paper'
import type { PaperRun } from '../engine/types'
import { reconcileStatus } from './lifecycle'
import { specHash } from './strategy'
import type { Strategy, StrategySpec } from './strategy'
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

export type UserLoad = { strategies: Strategy[]; note: string }

/** One user's strategies at sign-in, with a one-line note when anything had to be repaired. */
export function loadUserStrategies(email: string, now: number, storage?: StorageLike, feed: MarketFeed = FEED): UserLoad {
  const r = loadStrategies(email, now, storage)
  if (r.fresh) return { strategies: seedSamples(now, feed), note: '' }
  const { strategies, demoted } = reconcileAll(r.strategies)
  const notes: string[] = []
  if (r.backedUp) {
    notes.push(r.backedUp === 'newer'
      ? 'Your saved strategies were written by a newer version of the app. They are kept in a backup and this session starts empty.'
      : 'Your saved strategies could not be read. They are kept in a backup and this session starts empty.')
  }
  if (r.dropped) notes.push(`${r.dropped} saved ${plural(r.dropped, 'strategy was', 'strategies were')} unreadable and skipped.`)
  if (demoted) notes.push(`${demoted} ${plural(demoted, 'strategy was', 'strategies were')} moved back to draft: no completed paper run matches ${plural(demoted, 'its', 'their')} current rules.`)
  return { strategies, note: notes.join(' ') }
}

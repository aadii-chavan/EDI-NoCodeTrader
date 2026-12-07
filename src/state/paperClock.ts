/**
 * The clock that drives paper and live runs. Normally it is wall-clock time.
 * In development, ?paperSpeed=N runs simulated time N times faster and skips
 * closed-market periods, so a full 3-day paper run can be watched in minutes.
 */
import { isMarketOpen, nextMarketOpen } from '../engine/market'

/** Reads ?paperSpeed=N (dev builds only). 1 = real time. */
export function readPaperSpeed(search: string, dev: boolean): number {
  if (!dev) return 1
  const n = Number(new URLSearchParams(search).get('paperSpeed'))
  return Number.isFinite(n) && n > 1 ? Math.min(n, 100_000) : 1
}

/** Advances simulated time by `realDeltaMs` of wall-clock time. */
export function advanceClock(simNow: number, realDeltaMs: number, speed: number): number {
  if (speed <= 1) return simNow + realDeltaMs
  const next = simNow + Math.max(0, realDeltaMs) * speed
  // Closed periods (nights, weekends, holidays) pass instantly. The engine
  // still processes the 15:30 close because it walks every minute up to `next`.
  return isMarketOpen(next) ? next : nextMarketOpen(next)
}

/**
 * The demo's replay clock: market time that runs faster than wall time and
 * skips the nights, weekends and holidays, so a whole session plays in a
 * minute or two. Everything time-based on the demo server (OrderManager's
 * market-hours guard, the live runner's 15:00 entry cutoff and 15:10
 * square-off, quotes, bars) reads this clock instead of Date.now(), so the
 * product's own rules run unchanged on replayed time.
 *
 * Model: each trading day contributes the window 09:10 to 15:35 IST (the
 * 09:15 to 15:30 session with five minutes either side). Replayed time is
 *   window position = offset + (wall now − wall start) × speed
 * laid over consecutive trading days from `startDay`. At 60x one session
 * takes about 6.5 minutes; at 120x about 3 minutes; at 300x about 80 s.
 *
 * Two drivers, same mapping:
 *   - realtime (the server, demo:showcase): a wall-clock anchor and a speed.
 *   - manual (tests): time moves only when advance()/runUntil() is called,
 *     and schedule() is a discrete-event queue, so a run is deterministic.
 */
import { DAY_MS, MINUTE_MS, istDayStart, isTradingDay } from '@nct/core'

/** Minutes after IST midnight where each replayed day starts and ends. */
export const WINDOW_START_MIN = 9 * 60 + 10
export const WINDOW_END_MIN = 15 * 60 + 35
export const WINDOW_MS = (WINDOW_END_MIN - WINDOW_START_MIN) * MINUTE_MS

/** IST midnight of the trading day `k` trading days after `startDay` (k ≥ 0). */
export function tradingDayAfter(startDay: number, k: number): number {
  let d = startDay
  for (let i = 0; i < k; i++) {
    d += DAY_MS
    while (!isTradingDay(d)) d += DAY_MS
  }
  return d
}

/** "YYYY-MM-DD" -> IST midnight. Throws when it is not a trading day (the replay needs a session). */
export function parseDemoDate(key: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw new Error(`DEMO_DATE must be YYYY-MM-DD, got "${key}".`)
  const day = istDayStart(Date.parse(`${key}T12:00:00+05:30`))
  if (!Number.isFinite(day) || !isTradingDay(day)) throw new Error(`DEMO_DATE ${key} is not an NSE trading day (weekend or holiday in core's calendar).`)
  return day
}

export type ClockSnapshot = { now: number; speed: number; startDay: number; mode: 'realtime' | 'manual'; paused: boolean }

export type ReplayClockOptions = {
  /** IST midnight of the first replayed trading day. */
  startDay: number
  /** Replayed ms per wall ms (default 60). */
  speed?: number
  /** Where in the replay to begin, as market time (default 09:14 IST on startDay). */
  startAt?: number
  /** 'realtime' follows the wall clock; 'manual' moves only when told. */
  mode?: 'realtime' | 'manual'
  /** The wall clock (tests). */
  wallNow?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
}

export class ReplayClock {
  readonly startDay: number
  readonly mode: 'realtime' | 'manual'
  private speedValue: number
  private paused = false
  /** Window position (ms into the replay) at the anchor... */
  private anchorPos: number
  /** ...and the wall time of the anchor (realtime only). */
  private anchorWall: number
  private readonly wallNow: () => number
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  /** Manual mode: pending callbacks by due market time. */
  private queue: { at: number; seq: number; fn: () => void | Promise<void> }[] = []
  private seq = 0
  /** IST midnight of the k-th replayed day, cached. */
  private readonly days: number[]

  constructor(o: ReplayClockOptions) {
    if (!isTradingDay(o.startDay)) throw new Error('ReplayClock: startDay must be a trading day.')
    this.startDay = istDayStart(o.startDay)
    this.days = [this.startDay]
    this.mode = o.mode ?? 'realtime'
    this.speedValue = checkSpeed(o.speed ?? 60)
    this.wallNow = o.wallNow ?? Date.now
    this.setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.anchorPos = this.positionOf(o.startAt ?? this.startDay + (9 * 60 + 14) * MINUTE_MS)
    this.anchorWall = this.wallNow()
  }

  get speed(): number {
    return this.speedValue
  }

  private day(k: number): number {
    while (this.days.length <= k) this.days.push(tradingDayAfter(this.days[this.days.length - 1], 1))
    return this.days[k]
  }

  /** Market time -> window position. Times outside a window snap to the next window's start. */
  positionOf(t: number): number {
    let k = 0
    while (this.day(k) + WINDOW_START_MIN * MINUTE_MS + WINDOW_MS <= t) k++
    const start = this.day(k) + WINDOW_START_MIN * MINUTE_MS
    return k * WINDOW_MS + Math.max(0, t - start)
  }

  /** Window position -> market time. */
  timeAt(pos: number): number {
    const k = Math.floor(pos / WINDOW_MS)
    return this.day(k) + WINDOW_START_MIN * MINUTE_MS + (pos - k * WINDOW_MS)
  }

  private position(): number {
    if (this.mode === 'manual' || this.paused) return this.anchorPos
    return this.anchorPos + (this.wallNow() - this.anchorWall) * this.speedValue
  }

  /** Replayed market time now (epoch ms). */
  now = (): number => Math.floor(this.timeAt(this.position()))

  /** Changes the speed from now on (time so far is kept). */
  setSpeed(speed: number): void {
    this.anchorPos = this.position()
    this.anchorWall = this.wallNow()
    this.speedValue = checkSpeed(speed)
  }

  setPaused(paused: boolean): void {
    this.anchorPos = this.position()
    this.anchorWall = this.wallNow()
    this.paused = paused
  }

  snapshot(): ClockSnapshot {
    return { now: this.now(), speed: this.speedValue, startDay: this.startDay, mode: this.mode, paused: this.paused }
  }

  /**
   * Runs `fn` after `ms` of market time (LiveRunService's Schedule). Realtime:
   * a wall timer of ms / speed. Manual: queued until the clock reaches it.
   */
  schedule = (fn: () => void | Promise<void>, ms: number): void => {
    const delay = Math.max(0, ms)
    if (this.mode === 'manual') {
      this.queue.push({ at: this.now() + delay, seq: this.seq++, fn })
      this.queue.sort((a, b) => a.at - b.at || a.seq - b.seq)
      return
    }
    // The wall wait covers only replayed window time: a wait across a night takes no extra wall time.
    const pos = this.position()
    this.setTimer(() => void fn(), Math.max(0, this.positionOf(this.timeAt(pos) + delay) - pos) / this.speedValue)
  }

  /** Real milliseconds to wait for `ms` of market time (for scripts that sleep on the clock). */
  wallMs(ms: number): number {
    return this.mode === 'manual' ? 0 : ms / this.speedValue
  }

  /** Manual: moves market time forward by `ms` without running queued callbacks. */
  advance(ms: number): void {
    if (this.mode !== 'manual') throw new Error('advance() is for a manual clock.')
    this.anchorPos = this.positionOf(this.now() + ms)
  }

  /** Manual: moves to market time `t` (never backwards) without running queued callbacks. */
  jumpTo(t: number): void {
    if (this.mode !== 'manual') throw new Error('jumpTo() is for a manual clock.')
    this.anchorPos = Math.max(this.anchorPos, this.positionOf(t))
  }

  /**
   * Manual: runs queued callbacks in time order, moving the clock to each,
   * until none is due by `until` (or `maxEvents` ran). Each callback may
   * queue more. Then the clock is left at `until`.
   */
  async runUntil(until: number, maxEvents = 100_000): Promise<number> {
    let ran = 0
    while (this.queue.length && this.queue[0].at <= until && ran < maxEvents) {
      const e = this.queue.shift()!
      this.anchorPos = Math.max(this.anchorPos, this.positionOf(e.at))
      await e.fn()
      ran++
    }
    this.jumpTo(until)
    return ran
  }

  /**
   * Either mode: skips forward to 09:14 IST on the next replayed trading day
   * (never backwards). Timers already set fire on their wall schedule; the
   * live runner re-reads the clock when they do, so it just sees a new day.
   */
  skipToNextSession(): number {
    const k = Math.floor(this.position() / WINDOW_MS) + 1
    this.anchorPos = Math.max(this.position(), k * WINDOW_MS + 4 * MINUTE_MS)
    this.anchorWall = this.wallNow()
    return this.now()
  }

  /** Manual: callbacks still queued. */
  get pending(): number {
    return this.queue.length
  }
}

function checkSpeed(s: number): number {
  if (!Number.isFinite(s) || s <= 0 || s > 100_000) throw new Error(`Replay speed must be a number from just above 0 to 100000, got ${s}.`)
  return s
}

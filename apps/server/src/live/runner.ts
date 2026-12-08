/**
 * One live run: entry -> holding -> exit, for 1 share, BUY only.
 *
 * The runner never holds a broker. Every order goes through OrderManager
 * (place / get / cancel), so every order guard applies to every order it
 * makes. It is driven by step(): each call does one unit of work and returns
 * the delay until the next call (or null when the run has ended), so a
 * scheduler or a test can drive it with any clock. Steps never overlap.
 *
 * DRY mode (no real-send conditions) sends nothing: OrderManager records each
 * order as a dry run and the runner fills it at the last price, walking the
 * whole lifecycle as a rehearsal.
 */
import { MARKET_OPEN_MIN, ceilToTick, exitLevels, fastestTimeframe, floorToTick, istDayStart, istParts, isTradingDay } from '@nct/core'
import type { StrategySpec } from '@nct/core'
import {
  CHECK_DELAY_MS, LATE_LIMIT_MS, LATE_RETRY_MS, MAX_CHECKS, checkLine, dataLate, entryCutoffAt, evaluateCheck, fetchConditionBars, nextBoundary,
} from './armed'
import type { BarsFn } from './armed'
import type { CancelResult, OrderManager, PlaceResult } from '../orders/manager'
import type { OrderRecord } from '../orders/store'
import { CONFIRM_PHRASE } from '../orders/types'
import { LIVE, isActive } from './types'
import type { ExitReason, LiveOrderRef, LiveRun, LiveStatus } from './types'

export type RunnerDeps = {
  orders: Pick<OrderManager, 'place' | 'get' | 'cancel' | 'killSwitchActive'>
  lastPrice: (symbol: string, now: number) => Promise<number | null>
  /** Tick size in rupees, or null when unknown (0.05 is then assumed). */
  tick: (symbol: string) => Promise<number | null>
  /** Completed bars for the armed checks (the server's DhanFeed, today's minutes refreshed when needed). */
  bars?: BarsFn
  /** Loads the history the conditions need, once, before the first check. */
  prepare?: (spec: StrategySpec, now: number) => Promise<void>
  now: () => number
  save: (run: LiveRun) => Promise<void>
  log: (m: string) => void
}

const DEAD = ['REJECTED', 'CANCELLED', 'EXPIRED']
const DEFAULT_TICK = 0.05

export class LiveRunner {
  private run: LiveRun
  private readonly d: RunnerDeps
  private lock: Promise<unknown> = Promise.resolve()

  constructor(run: LiveRun, deps: RunnerDeps) {
    this.run = run
    this.d = deps
  }

  get state(): LiveRun {
    return structuredClone(this.run)
  }

  get active(): boolean {
    return isActive(this.run.status)
  }

  /** Runs `fn` after any step in progress: steps and stop requests never interleave. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lock.then(fn)
    this.lock = next.catch(() => undefined)
    return next
  }

  private get confirm(): string | undefined {
    return this.run.mode === 'REAL' ? CONFIRM_PHRASE : undefined
  }

  private async note(event: string, patch: Partial<LiveRun> = {}): Promise<void> {
    const at = this.d.now()
    this.run = { ...this.run, ...patch, updatedAt: at, history: [...this.run.history, { at, event }] }
    this.d.log(`[live] ${this.run.id} ${this.run.status}: ${event}`)
    await this.d.save(this.run)
  }

  private async end(status: LiveStatus, message: string): Promise<null> {
    await this.note(message, { status, message })
    return null
  }

  private attention(message: string): Promise<null> {
    return this.end('needs_attention', message)
  }

  private holdingText(): string {
    const p = this.run.position
    return p.qty > 0 ? `${p.qty} × ${this.run.symbol} bought at ₹${p.entryPrice}` : 'no position'
  }

  /** One unit of work. Returns ms until the next step, or null when the run has ended. */
  step(): Promise<number | null> {
    return this.exclusive(async () => {
      try {
        return await this.stepInner()
      } catch (e) {
        return this.attention(`Unexpected error while ${this.run.status} (${this.holdingText()}): ${String((e as Error)?.message ?? e)}. Nothing more will be sent; check the Dhan app.`)
      }
    })
  }

  private async stepInner(): Promise<number | null> {
    switch (this.run.status) {
      case 'armed': return this.armed()
      case 'entering': return this.run.entry ? this.pollEntry() : this.placeEntry()
      case 'holding': return this.hold()
      case 'exiting': return this.pollExit()
      default: return null
    }
  }

  /** Stop: cancel an unfilled entry; exit now if holding; nothing more if already exiting or ended. */
  requestStop(): Promise<LiveRun> {
    return this.exclusive(async () => {
      if (!this.active) return this.state
      await this.note('stop requested', { stopRequested: true })
      if (this.run.status === 'armed') {
        await this.end('stopped', `Stopped while armed after ${this.run.checks?.length ?? 0} checks: no order was placed.`)
      } else if (this.run.status === 'entering') {
        if (!this.run.entry) await this.end('stopped', 'Stopped before an entry order was placed.')
        else await this.cancelEntry('manual stop')
      } else if (this.run.status === 'holding') {
        await this.beginExit('manual_stop')
      }
      // exiting: the exit already in progress stands; a second SELL would sell more than is held.
      return this.state
    })
  }

  /* ---------------- armed ---------------- */

  /**
   * Waits for the next bar close, checks the conditions on completed bars
   * (core's explainEntry, as the paper engine), and moves to the entry on a
   * match. Ends as no_signal at the 15:00 IST cutoff or when the day ends.
   */
  private async armed(): Promise<number | null> {
    const now = this.d.now()
    const spec = this.run.spec
    const day = this.run.armedDay ?? istDayStart(this.run.createdAt)
    const checks = this.run.checks ?? []
    if (!isTradingDay(day) || istDayStart(now) !== day) {
      return this.end('no_signal', `The trading day ended without a signal after ${checks.length} checks; nothing was bought.`)
    }
    const cutoff = entryCutoffAt(now)
    if (now >= cutoff) return this.end('no_signal', `No signal by the 15:00 IST entry cutoff after ${checks.length} checks; nothing was bought.`)
    if (!this.d.bars) return this.attention('The server has no market data for armed checks. Nothing was sent.')

    let due = this.run.nextCheckAt ?? null
    if (due === null) {
      const first = nextBoundary(spec, now)
      if (first === null) return this.end('no_signal', 'No bar closes before the 15:00 IST entry cutoff today, so nothing can be checked; nothing was bought.')
      await this.d.prepare?.(spec, now)
      due = first + CHECK_DELAY_MS
      const tf = fastestTimeframe(spec)
      await this.note(`armed: checking at every ${tf === '1D' ? 'completed daily bar (once, at 09:16 IST)' : `${tf} bar close`}; first check at ${clock(due)} IST`, { nextCheckAt: due })
    }
    if (now < due) return Math.min(due - now, cutoff - now)

    const boundary = due - CHECK_DELAY_MS
    let bars
    try {
      bars = await fetchConditionBars(spec, this.d.bars, now)
    } catch (e) {
      const next = this.nextDue(now)
      await this.note(`check at ${clock(now)} IST failed: ${String((e as Error)?.message ?? e)}; still armed, next check at ${clock(next)} IST`, { nextCheckAt: next })
      return Math.max(0, next - now)
    }
    // The bar that just closed isn't in the data yet: look again shortly (it is evaluated anyway after LATE_LIMIT_MS).
    if (dataLate(spec, bars, boundary) && now < boundary + LATE_LIMIT_MS) return LATE_RETRY_MS

    const { check, entry } = evaluateCheck(spec, bars, this.run.seenEventBars ?? [], boundary, now)
    const next = this.nextDue(now)
    await this.note(checkLine(check), {
      checks: [...checks, check].slice(-MAX_CHECKS), seenEventBars: entry.eventBars, nextCheckAt: next,
    })
    if (check.outcome !== 'match') return Math.max(0, Math.min(next, cutoff) - now)
    await this.note('conditions matched: placing the entry', { status: 'entering' })
    return this.placeEntry()
  }

  /** The next check time after `now`, or the cutoff when no bar closes before it. */
  private nextDue(now: number): number {
    const b = nextBoundary(this.run.spec, now)
    return b === null ? entryCutoffAt(now) : b + CHECK_DELAY_MS
  }

  /* ---------------- entry ---------------- */

  private async placeEntry(): Promise<number | null> {
    const now = this.d.now()
    if (istParts(now).minutes >= LIVE.squareOffMin) return this.end('entry_rejected', 'Too late in the day: entries stop at the 15:10 IST square-off.')
    if (istParts(now).minutes < MARKET_OPEN_MIN) return this.end('entry_rejected', 'The market has not opened (09:15 IST).')
    const kill = this.d.orders.killSwitchActive()
    if (kill) return this.end('entry_rejected', `${kill} No entry was placed.`)
    const last = await this.d.lastPrice(this.run.symbol, now)
    if (last === null) return this.end('entry_rejected', 'No last price, so no entry was placed.')
    const tick = (await this.d.tick(this.run.symbol)) ?? DEFAULT_TICK
    const limit = floorToTick(last * (1 + LIVE.entryBuffer), tick)
    const ref = await this.place('BUY', limit, `${this.run.id}-e1`, now)
    if (typeof ref === 'string') return ref.startsWith('!') ? this.attention(ref.slice(1)) : this.end('entry_rejected', ref)
    await this.note(`entry BUY LIMIT 1 @ ₹${limit} placed (${ref.outcome}); last ₹${last}`, { entry: ref, lastPrice: last, lastPriceAt: now })
    return LIVE.orderPollMs
  }

  private async pollEntry(): Promise<number | null> {
    const now = this.d.now()
    const entry = this.run.entry!
    if (this.run.mode === 'DRY') {
      const px = (await this.d.lastPrice(this.run.symbol, now)) ?? entry.limit
      return this.entryFilled(px, now, 'simulated fill at the last price (dry run)')
    }
    const rec = await this.d.orders.get(entry.correlationId)
    if (!rec) return this.attention(`Entry order ${entry.correlationId} is missing from the order store. Check the Dhan app.`)
    const filled = this.filledPrice(rec)
    if (filled !== null) return this.entryFilled(filled, now, `entry filled (${rec.status})`)
    if (rec.outcome === 'send_unknown' || rec.outcome === 'sending') return this.mayBePlaced(rec)
    if (DEAD.includes(rec.status)) return this.end('entry_not_filled', `Entry order ended ${rec.status} at the exchange; no position.`)
    if (now - entry.placedAt >= LIVE.fillTimeoutMs) return this.cancelEntry('not filled within 60 s')
    return LIVE.orderPollMs
  }

  private async cancelEntry(why: string): Promise<number | null> {
    const entry = this.run.entry!
    const c = await this.d.orders.cancel(entry.correlationId, this.confirm ?? null)
    const rec = await this.d.orders.get(entry.correlationId)
    const filled = rec ? this.filledPrice(rec) : null
    if (filled !== null) {
      // It filled before the cancel landed: we hold the share now.
      const next = await this.entryFilled(filled, this.d.now(), `entry filled before the cancel (${why})`)
      if (this.run.stopRequested && this.run.status === 'holding') return this.beginExit('manual_stop')
      return next
    }
    if (this.cancelled(c, rec)) {
      return this.run.stopRequested
        ? this.end('stopped', `Stopped: the unfilled entry was cancelled (${why}).`)
        : this.end('entry_not_filled', `Entry not filled within 60 s; it was cancelled.`)
    }
    return this.attention(`Could not confirm the cancel of entry order ${entry.correlationId} (${why}): ${describeCancel(c)}. It may still be open: cancel it in the Dhan app.`)
  }

  private async entryFilled(price: number, at: number, event: string): Promise<number | null> {
    const levels = exitLevels('BUY', price, this.run.spec.exits)
    await this.note(`${event} at ₹${price}; target ${fmt(levels.targetPrice)}, stop ${fmt(levels.stopPrice)}`, {
      status: 'holding',
      position: { qty: 1, entryPrice: price, entryAt: at },
      entry: { ...this.run.entry!, status: 'TRADED', fillPrice: price, filledAt: at },
      ...levels,
    })
    if (this.run.stopRequested) return this.beginExit('manual_stop')
    return LIVE.pricePollMs
  }

  /* ---------------- holding ---------------- */

  private async hold(): Promise<number | null> {
    const now = this.d.now()
    const kill = this.d.orders.killSwitchActive()
    if (kill) {
      return this.attention(`${kill} The runner stopped and sent nothing while holding ${this.holdingText()}${this.run.mode === 'DRY' ? ' (simulated, dry run)' : ''}. Close the position manually in the Dhan app.`)
    }
    if (this.run.stopRequested) return this.beginExit('manual_stop')
    const entryDay = this.run.position.entryAt === null ? istDayStart(now) : istDayStart(this.run.position.entryAt)
    if (istParts(now).minutes >= LIVE.squareOffMin || istDayStart(now) !== entryDay) return this.beginExit('squareoff')
    const last = await this.d.lastPrice(this.run.symbol, now)
    if (last === null) return LIVE.pricePollMs
    this.run = { ...this.run, lastPrice: last, lastPriceAt: now }
    const { targetPrice: tp, stopPrice: sl } = this.run
    if (tp !== null && last >= tp) return this.beginExit('target')
    if (sl !== null && last <= sl) return this.beginExit('stop')
    return LIVE.pricePollMs
  }

  /* ---------------- exit ---------------- */

  private async beginExit(reason: ExitReason): Promise<number | null> {
    if (this.run.position.qty < 1) return this.end('closed', 'No position to exit.')
    if (this.openExit()) return LIVE.orderPollMs
    await this.note(`exit (${reason}) at last ₹${this.run.lastPrice ?? '?'}`, { status: 'exiting', exitReason: this.run.exitReason ?? reason })
    return this.placeExit()
  }

  /** The exit order still working, if any: one at a time, so we never sell more than is held. */
  private openExit(): LiveOrderRef | null {
    const x = this.run.exits.at(-1)
    return x && x.fillPrice === null && !DEAD.includes(x.status) && x.status !== 'NOT_FILLED' ? x : null
  }

  private async placeExit(): Promise<number | null> {
    const now = this.d.now()
    // Never sell more than is held, and never go short: exactly the held quantity (1), and only one SELL at a time.
    if (this.run.position.qty !== 1 || this.openExit()) return this.attention(`Refused to place a SELL: holding ${this.run.position.qty}, open exit ${this.openExit()?.correlationId ?? 'none'}.`)
    const attempt = this.run.exits.length + 1
    const last = (await this.d.lastPrice(this.run.symbol, now)) ?? this.run.lastPrice
    if (last === null) return this.attention(`No last price to price the exit while holding ${this.holdingText()}. Close the position manually in the Dhan app.`)
    const tick = (await this.d.tick(this.run.symbol)) ?? DEFAULT_TICK
    const limit = ceilToTick(last * (1 - LIVE.exitBuffer), tick)
    const ref = await this.place('SELL', limit, `${this.run.id}-x${attempt}`, now)
    if (typeof ref === 'string') {
      const msg = ref.startsWith('!') ? ref.slice(1) : ref
      return this.attention(`Exit ${attempt} could not be placed: ${msg} Still holding ${this.holdingText()}: close it manually in the Dhan app.`)
    }
    await this.note(`exit ${attempt} SELL LIMIT 1 @ ₹${limit} placed (${ref.outcome}); last ₹${last}`, { exits: [...this.run.exits, ref], lastPrice: last, lastPriceAt: now })
    return LIVE.orderPollMs
  }

  private async pollExit(): Promise<number | null> {
    const now = this.d.now()
    const x = this.openExit()
    if (!x) return this.retryOrGiveUp()
    if (this.run.mode === 'DRY') {
      const px = (await this.d.lastPrice(this.run.symbol, now)) ?? x.limit
      return this.exitFilled(px, now, 'simulated fill at the last price (dry run)')
    }
    const rec = await this.d.orders.get(x.correlationId)
    if (!rec) return this.attention(`Exit order ${x.correlationId} is missing from the order store. Check the Dhan app.`)
    const filled = this.filledPrice(rec)
    if (filled !== null) return this.exitFilled(filled, now, `exit filled (${rec.status})`)
    if (rec.outcome === 'send_unknown' || rec.outcome === 'sending') return this.mayBePlaced(rec)
    if (DEAD.includes(rec.status)) {
      await this.markExit({ status: rec.status }, `exit ${x.correlationId} ended ${rec.status}`)
      return this.retryOrGiveUp()
    }
    if (now - x.placedAt < LIVE.fillTimeoutMs) return LIVE.orderPollMs

    const c = await this.d.orders.cancel(x.correlationId, this.confirm ?? null)
    const after = await this.d.orders.get(x.correlationId)
    const late = after ? this.filledPrice(after) : null
    if (late !== null) return this.exitFilled(late, this.d.now(), 'exit filled before the cancel')
    if (!this.cancelled(c, after)) {
      return this.attention(`Could not confirm the cancel of exit order ${x.correlationId}: ${describeCancel(c)}. Still holding ${this.holdingText()} unless it filled: check the Dhan app.`)
    }
    await this.markExit({ status: 'NOT_FILLED' }, `exit ${x.correlationId} not filled within 60 s; cancelled`)
    return this.retryOrGiveUp()
  }

  private async retryOrGiveUp(): Promise<number | null> {
    if (this.run.exits.length < LIVE.maxExitAttempts) return this.placeExit()
    return this.attention(`The exit was not filled after ${LIVE.maxExitAttempts} attempts. Still holding ${this.holdingText()}: close it manually in the Dhan app.`)
  }

  private async markExit(patch: Partial<LiveOrderRef>, event: string) {
    const exits = this.run.exits.slice()
    exits[exits.length - 1] = { ...exits[exits.length - 1], ...patch }
    await this.note(event, { exits })
  }

  private async exitFilled(price: number, at: number, event: string): Promise<null> {
    const exits = this.run.exits.slice()
    exits[exits.length - 1] = { ...exits[exits.length - 1], status: 'TRADED', fillPrice: price, filledAt: at }
    const entry = this.run.position.entryPrice ?? price
    const pnl = Math.round((price - entry) * 100) / 100
    await this.note(`${event} at ₹${price}`, {
      exits, exitPrice: price, position: { ...this.run.position, qty: 0 },
    })
    return this.end('closed', `Closed (${this.run.exitReason}): bought at ₹${entry}, sold at ₹${price}, ${pnl >= 0 ? '+' : '−'}₹${Math.abs(pnl)} before costs.`)
  }

  /* ---------------- helpers ---------------- */

  /**
   * Places one order through OrderManager. Returns the order ref, or a
   * message: plain when nothing was placed, prefixed with "!" when a person
   * must look (it may have been placed, or a real run got a dry-run result).
   */
  private async place(side: 'BUY' | 'SELL', limit: number, correlationId: string, now: number): Promise<LiveOrderRef | string> {
    const r: PlaceResult = await this.d.orders.place({
      side, symbol: this.run.symbol, quantity: 1, orderType: 'LIMIT', price: limit, product: 'INTRADAY', validity: 'DAY',
      correlationId, confirm: this.confirm,
    })
    if (r.kind === 'invalid') return `The order was invalid: ${r.errors.join(' ')}`
    if (r.kind === 'duplicate') return `!Order id ${correlationId} was already used; nothing new was sent.`
    const o = r.order
    const ref: LiveOrderRef = { correlationId, side, limit, placedAt: now, outcome: o.outcome, status: o.status, fillPrice: null, filledAt: null }
    switch (o.outcome) {
      case 'sent': return this.run.mode === 'REAL' ? ref : `!A dry run got a real send for ${correlationId}.`
      case 'dry_run': return this.run.mode === 'DRY' ? ref : `!Expected a real send but ${correlationId} was a dry run.`
      case 'rejected': return `Blocked by the order guards: ${o.reasons.map(x => x.message).join(' ')}`
      case 'send_failed': return `The broker refused it: ${o.error ?? o.status}.`
      default: return `!${o.error ?? `Order ${correlationId} may have been placed.`}`
    }
  }

  private filledPrice(rec: OrderRecord): number | null {
    if (rec.status !== 'TRADED') return null
    return rec.fill?.price ?? rec.intent.price
  }

  private cancelled(c: CancelResult, rec: OrderRecord | null): boolean {
    return (c.kind === 'cancelled' && c.order.status !== 'TRADED') || rec?.status === 'CANCELLED' || rec?.status === 'DRY_RUN_CANCELLED'
  }

  private mayBePlaced(rec: OrderRecord): Promise<null> {
    return this.attention(`Order ${rec.id} may have been placed (${rec.outcome}): ${rec.error ?? ''} Holding ${this.holdingText()}. Check the Dhan order book.`)
  }
}

const fmt = (p: number | null) => (p === null ? 'none' : `₹${Math.round(p * 100) / 100}`)

/** HH:MM:SS IST. */
function clock(t: number): string {
  const total = Math.round(istParts(t).minutes * 60)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return [h, m, s].map(x => String(x).padStart(2, '0')).join(':')
}

function describeCancel(c: CancelResult): string {
  switch (c.kind) {
    case 'cancelled': return `status ${c.order.status}`
    case 'dry_run': return `not sent (${c.reasons.join('; ')})`
    case 'not_found': return 'order not found'
    case 'not_cancellable': return c.message
    case 'failed': return c.message
  }
}

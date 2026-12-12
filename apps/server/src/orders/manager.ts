/**
 * OrderManager: the only code that may call a broker. Every guard is applied
 * here, in this order, on every request:
 *
 *   1. Shape:        side, listed symbol, whole quantity, positive price, INTRADAY, DAY, correlationId
 *   2. Idempotency:  a correlationId seen before returns its stored record; it is never sent again
 *   3. Kill switch:  /etc/nct/KILL exists or NCT_KILL=1 -> reject new orders (cancels stay allowed)
 *   4. Guards:       LIMIT only; quantity ≤ 1; value ≤ ₹2,000; 09:15–15:15 IST on trading days;
 *                    limit within 10% of the last price; on the tick grid
 *   5. Real send:    only if DRY_RUN=false AND confirm="PLACE_REAL_ORDER", to the DHAN_ENV target:
 *                    sandbox (sandbox URL and DHAN_SANDBOX_* credentials) or live (api.dhan.co and
 *                    DHAN_CLIENT_ID / DHAN_ACCESS_TOKEN); otherwise the exact request it would send,
 *                    and its target, is logged (secrets redacted) and nothing is sent
 *
 * The record is saved as `sending` before a real request goes out, so even a
 * crash mid-request can't lead to a second send of the same correlationId.
 */
import type { DhanEnv, OrderTargetName } from '../config'
import { DhanError } from '../dhan/errors'
import { checkGuards, killSwitch, parseIntent, realSendAllowed } from './guards'
import type { GuardFailure } from './guards'
import type { OrderRecord, OrderStore } from './store'
import type { Broker, BrokerIntent, OrderIntent, WouldSend } from './types'

export type PlaceResult =
  | { kind: 'invalid'; errors: string[] }
  | { kind: 'duplicate'; order: OrderRecord }
  | { kind: 'done'; order: OrderRecord }

export type CancelResult =
  | { kind: 'not_found' }
  | { kind: 'not_cancellable'; order: OrderRecord; message: string }
  | { kind: 'dry_run'; order: OrderRecord; wouldSend: WouldSend; reasons: string[] }
  | { kind: 'cancelled'; order: OrderRecord }
  | { kind: 'failed'; order: OrderRecord; message: string }

export type OrderManagerOptions = {
  broker: Broker
  config: { env: DhanEnv; dryRun: boolean; demo?: boolean }
  store: OrderStore
  /** Dhan security ID and tick size (rupees) of a listed symbol. */
  resolve: (symbol: string) => Promise<{ securityId: number; tick: number | null }>
  /** The last traded price (or last close when the market is shut), or null. */
  lastPrice: (symbol: string, now: number) => Promise<number | null>
  now?: () => number
  /** Read on every request (default process.env), so NCT_KILL takes effect immediately. */
  env?: Record<string, string | undefined>
  killFile?: string
  exists?: (path: string) => boolean
  log?: (m: string) => void
  redact?: (s: string) => string
}

/** Errors after which the broker certainly did not place the order. */
const DEFINITE_REFUSAL = new Set(['auth', 'bad_request', 'rate_limit', 'not_subscribed', 'unavailable', 'no_data'])

export class OrderManager {
  private readonly o: OrderManagerOptions
  private readonly now: () => number
  private readonly log: (m: string) => void
  private readonly redact: (s: string) => string
  /** Requests in progress, by lower-cased correlationId: concurrent duplicates wait for the first. */
  private readonly inflight = new Map<string, Promise<PlaceResult>>()

  constructor(o: OrderManagerOptions) {
    this.o = o
    this.now = o.now ?? Date.now
    this.log = o.log ?? (() => undefined)
    this.redact = o.redact ?? (s => s)
  }

  /** Why new orders are blocked right now (kill switch), or null. Read-only: callers may show it or stop on it. */
  killSwitchActive(): string | null {
    return this.killed()
  }

  private killed(): string | null {
    return killSwitch({ env: this.o.env ?? process.env, killFile: this.o.killFile, exists: this.o.exists })
  }

  private async save(r: OrderRecord, event: string): Promise<OrderRecord> {
    const at = this.now()
    const next = { ...r, updatedAt: at, history: [...r.history, { at, event }] }
    await this.o.store.put(next)
    return next
  }

  private where(target: string, w: WouldSend): string {
    return `${target.toUpperCase()} (${w.url})`
  }

  /**
   * A broker must send where DHAN_ENV says (a mock broker is a test double and
   * goes nowhere). Fail closed both ways: in DEMO_MODE only the simulated
   * broker may be called, and the simulated broker only in DEMO_MODE.
   */
  private targetMismatch(target: OrderTargetName): string | null {
    const b = this.o.broker.target
    if (b === 'mock') return null
    if (target === 'demo' && b !== 'demo') return `DEMO_MODE is on but the broker sends to ${b}; nothing sent.`
    if (b === 'demo' && target !== 'demo') return `The simulated broker is only for DEMO_MODE, but the target is ${target}; nothing sent.`
    return b === target ? null : `The broker sends to ${b} but DHAN_ENV is ${target}; nothing sent.`
  }

  private show(w: WouldSend): string {
    return this.redact(JSON.stringify(w))
  }

  async place(body: unknown): Promise<PlaceResult> {
    const parsed = parseIntent(body)
    if ('errors' in parsed) return { kind: 'invalid', errors: parsed.errors }
    const key = parsed.intent.correlationId.toLowerCase()
    const pending = this.inflight.get(key)
    if (pending) {
      const r = await pending
      return r.kind === 'invalid' ? r : { kind: 'duplicate', order: r.order }
    }
    const p = this.placeOnce(parsed.intent, parsed.confirm).finally(() => this.inflight.delete(key))
    this.inflight.set(key, p)
    return p
  }

  private async placeOnce(intent: OrderIntent, confirm: string | null): Promise<PlaceResult> {
    const existing = await this.o.store.get(intent.correlationId)
    if (existing) {
      this.log(`[orders] ${intent.correlationId}: duplicate correlationId; returning the stored order, nothing sent`)
      return { kind: 'duplicate', order: existing }
    }
    const at = this.now()
    let order: OrderRecord = {
      id: intent.correlationId, intent, target: null, securityId: null, outcome: 'rejected', status: 'REJECTED_BY_GUARD',
      brokerOrderId: null, fill: null, reasons: [], lastPrice: null, wouldSend: null, error: null,
      createdAt: at, updatedAt: at, history: [],
    }
    const reject = async (reasons: GuardFailure[]) => {
      this.log(`[orders] ${intent.correlationId}: rejected, nothing sent: ${reasons.map(r => r.message).join(' ')}`)
      return { kind: 'done' as const, order: await this.save({ ...order, reasons }, `rejected: ${reasons.map(r => r.guard).join(', ')}`) }
    }

    const kill = this.killed()
    if (kill) return reject([{ guard: 'kill_switch', message: kill }])

    let securityId: number
    let tick: number | null
    let lastPrice: number | null
    try {
      ;({ securityId, tick } = await this.o.resolve(intent.symbol))
      lastPrice = await this.o.lastPrice(intent.symbol, at)
    } catch (e) {
      return reject([{ guard: 'market_data', message: `Could not check the order against market data: ${this.redact(String((e as Error)?.message ?? e))}` }])
    }
    order = { ...order, securityId, lastPrice }
    const failures = checkGuards(intent, { now: at, lastPrice, tick })
    if (failures.length) return reject(failures)

    const brokerIntent: BrokerIntent = { ...intent, securityId }
    const wouldSend = this.o.broker.describePlace(brokerIntent)
    order = { ...order, wouldSend }
    const gate = realSendAllowed(this.o.config, confirm)
    order = { ...order, target: gate.target }
    if (!gate.allowed) {
      this.log(`[orders] DRY RUN ${intent.correlationId}: target ${this.where(gate.target, wouldSend)}; not sent because ${gate.reasons.join('; ')}. Would send ${this.show(wouldSend)}`)
      return { kind: 'done', order: await this.save({ ...order, outcome: 'dry_run', status: 'DRY_RUN', reasons: [] }, `dry run (target ${gate.target}): ${gate.reasons.join('; ')}`) }
    }
    const mismatch = this.targetMismatch(gate.target)
    if (mismatch) return reject([{ guard: 'target', message: mismatch }])

    // Kill switch again, right before the send.
    const lateKill = this.killed()
    if (lateKill) return reject([{ guard: 'kill_switch', message: lateKill }])

    order = await this.save({ ...order, outcome: 'sending', status: 'SENDING' }, `sending to ${gate.target}`)
    this.log(`[orders] SENDING ${intent.correlationId} to ${this.where(gate.target, wouldSend)}: ${this.show(wouldSend)}`)
    try {
      const ack = await this.o.broker.placeOrder(brokerIntent)
      this.log(`[orders] ${intent.correlationId}: broker order ${ack.orderId}, status ${ack.status}`)
      return { kind: 'done', order: await this.save({ ...order, outcome: 'sent', status: ack.status, brokerOrderId: ack.orderId }, `placed: ${ack.status}`) }
    } catch (e) {
      const message = this.redact(String((e as Error)?.message ?? e))
      const refused = e instanceof DhanError && DEFINITE_REFUSAL.has(e.kind)
      const outcome = refused ? 'send_failed' : 'send_unknown'
      const note = refused ? message : `${message}. The order may or may not have been placed: check the Dhan order book for correlationId ${intent.correlationId}.`
      this.log(`[orders] ${intent.correlationId}: ${outcome}: ${note}`)
      return { kind: 'done', order: await this.save({ ...order, outcome, status: refused ? 'SEND_FAILED' : 'UNKNOWN', error: note }, outcome) }
    }
  }

  /** The stored order, refreshed from the broker when it was really sent. Reading is never blocked by the kill switch. */
  async get(id: string): Promise<OrderRecord | null> {
    const order = await this.o.store.get(id)
    if (!order || order.outcome !== 'sent' || !order.brokerOrderId) return order
    try {
      const b = await this.o.broker.getOrder(order.brokerOrderId)
      const fill = b.filledQty === null && b.averagePrice === null ? order.fill : { qty: b.filledQty ?? 0, price: b.averagePrice }
      if (b.status === order.status && JSON.stringify(fill) === JSON.stringify(order.fill)) return order
      return await this.save({ ...order, status: b.status, fill, error: b.message ?? order.error }, `status: ${b.status}`)
    } catch (e) {
      this.log(`[orders] ${id}: status refresh failed: ${this.redact(String((e as Error)?.message ?? e))}`)
      return order
    }
  }

  /**
   * Cancels an order. A dry-run order is cancelled locally. A real one is
   * cancelled at the broker only under the same real-send conditions as
   * placing; otherwise the DELETE it would send is logged. Cancels are exempt
   * from the kill switch and have no time window: a cancel only reduces
   * exposure, and it must work while trading is halted.
   */
  async cancel(id: string, confirm: string | null): Promise<CancelResult> {
    const order = await this.o.store.get(id)
    if (!order) return { kind: 'not_found' }
    if (order.outcome === 'dry_run') {
      if (order.status === 'DRY_RUN_CANCELLED') return { kind: 'cancelled', order }
      return { kind: 'cancelled', order: await this.save({ ...order, status: 'DRY_RUN_CANCELLED' }, 'dry-run order cancelled (nothing sent)') }
    }
    if (order.outcome !== 'sent' || !order.brokerOrderId) {
      const why = order.outcome === 'send_unknown' || order.outcome === 'sending'
        ? 'Its broker order id is unknown; cancel it in Dhan by correlationId.'
        : 'It was never placed.'
      return { kind: 'not_cancellable', order, message: why }
    }
    if (['CANCELLED', 'TRADED', 'REJECTED', 'EXPIRED'].includes(order.status)) {
      return { kind: 'not_cancellable', order, message: `It is already ${order.status}.` }
    }
    const wouldSend = this.o.broker.describeCancel(order.brokerOrderId)
    const gate = realSendAllowed(this.o.config, confirm)
    if (!gate.allowed) {
      this.log(`[orders] DRY RUN cancel ${id}: target ${this.where(gate.target, wouldSend)}; not sent because ${gate.reasons.join('; ')}. Would send ${this.show(wouldSend)}`)
      return { kind: 'dry_run', order, wouldSend, reasons: gate.reasons }
    }
    const mismatch = this.targetMismatch(gate.target)
    if (mismatch) return { kind: 'failed', order, message: mismatch }
    if (order.target && order.target !== gate.target) {
      return { kind: 'failed', order, message: `This order was sent to ${order.target}, but DHAN_ENV is now ${gate.target}; cancel it from a ${order.target} server.` }
    }
    try {
      const ack = await this.o.broker.cancelOrder(order.brokerOrderId)
      this.log(`[orders] ${id}: cancel sent, status ${ack.status}`)
      return { kind: 'cancelled', order: await this.save({ ...order, status: ack.status }, `cancel: ${ack.status}`) }
    } catch (e) {
      const message = this.redact(String((e as Error)?.message ?? e))
      this.log(`[orders] ${id}: cancel failed: ${message}`)
      return { kind: 'failed', order, message }
    }
  }
}

/**
 * SimulatedBroker: the demo's broker, in-process, with no network code at
 * all. It implements the same Broker interface DhanBroker does, so
 * OrderManager (every guard, idempotency, the kill switch, the real-send
 * gate) and the live runner drive it exactly as they drive Dhan. Its
 * target is 'demo', which OrderManager accepts only in DEMO_MODE.
 *
 * Exchange behaviour, judged lazily against SimulatedMarketData at the
 * replay clock's time whenever an order is read, so it is deterministic and
 * needs no timers:
 *   - LIMIT only (anything else is REJECTED).
 *   - Latency: an order is PENDING for 150–600 ms (seeded per order) before
 *     the exchange sees it; then it is OPEN, or REJECTED with a reason:
 *       · price outside the 10% band around the previous close
 *       · insufficient funds: the order's margin exceeds the available balance
 *       · market closed
 *   - Fills: a BUY fills once the traded price is at or below its limit
 *     (at the price then, if already marketable, else at the limit); a SELL
 *     the mirror. Quantities above 1 fill in tranches (PART_TRADED, then
 *     TRADED), a few seconds apart, while the price stays marketable.
 *   - Cancel: an order that is still working becomes CANCELLED (it may have
 *     filled first). The live runner cancels an entry not filled in 60 s.
 *   - Funds, an order book, a trade book and positions with live P&L, as
 *     Dhan-shaped JSON from accountRead(), so AccountService normalises
 *     them with the same code it uses for Dhan.
 *
 * The account starts with a seeded balance and a few completed orders from
 * the previous session (marked DEMO-SEED). State is saved to a JSON file so a
 * restart keeps it.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { IST_OFFSET_MS, MARKET_OPEN_MIN, MINUTE_MS, isMarketOpen, istParts, istTime, previousTradingDay } from '@nct/core'
import { makeError } from '../dhan/errors'
import type { AccountPath } from '../dhan/client'
import type { Broker, BrokerAck, BrokerIntent, BrokerOrder, WouldSend } from '../orders/types'
import { DEMO_URL } from '../config'
import { hash32, rng, toTick } from './marketData'
import type { SimulatedMarketData } from './marketData'

export type SimStatus = 'PENDING' | 'OPEN' | 'PART_TRADED' | 'TRADED' | 'CANCELLED' | 'REJECTED'
const WORKING: readonly SimStatus[] = ['PENDING', 'OPEN', 'PART_TRADED']

export type SimOrder = {
  orderId: string
  correlationId: string
  side: 'BUY' | 'SELL'
  symbol: string
  securityId: number
  quantity: number
  price: number
  orderType: string
  productType: string
  status: SimStatus
  filledQty: number
  /** Average fill price of filledQty, or null. */
  averagePrice: number | null
  placedAt: number
  /** When the exchange saw it (placedAt + latency). */
  ackAt: number
  updatedAt: number
  reason: string | null
  /** The next tranche can fill from this time (partial fills). */
  fillFrom?: number
  /** Seeded history rows from before the replay. */
  seed?: boolean
}

export type SimTrade = { tradeId: string; orderId: string; side: 'BUY' | 'SELL'; symbol: string; securityId: number; quantity: number; price: number; at: number; seed?: boolean }

type State = { version: 1; seq: number; startBalance: number; balanceAdjust: number; orders: SimOrder[]; trades: SimTrade[] }

export const DEMO_BALANCE = 50_000
/** Intraday (MIS) margin: a fraction of the order value is blocked. */
export const INTRADAY_MARGIN = 0.2
/** The exchange's price band around the previous close. */
export const PRICE_BAND = 0.1
/** Market time between partial-fill tranches. */
export const TRANCHE_MS = 3_000

export type SimulatedBrokerOptions = {
  market: SimulatedMarketData
  now: () => number
  /** JSON file for the state; omitted in tests (memory only). */
  file?: string
  seed?: string
  startBalance?: number
  /** Seed the previous session's completed orders (default true). */
  seedHistory?: boolean
}

export class SimulatedBroker implements Broker {
  readonly name = 'simulated'
  readonly target = 'demo' as const
  private readonly o: SimulatedBrokerOptions
  private state: State

  constructor(o: SimulatedBrokerOptions) {
    this.o = o
    this.state = this.load() ?? this.fresh()
  }

  /* ── persistence ── */

  private load(): State | null {
    if (!this.o.file) return null
    try {
      const s = JSON.parse(readFileSync(this.o.file, 'utf8')) as State
      return s?.version === 1 && Array.isArray(s.orders) ? s : null
    } catch {
      return null
    }
  }

  private save(): void {
    if (!this.o.file) return
    mkdirSync(path.dirname(this.o.file), { recursive: true })
    const tmp = `${this.o.file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(this.state))
    renameSync(tmp, this.o.file)
  }

  private fresh(): State {
    const s: State = { version: 1, seq: 0, startBalance: this.o.startBalance ?? DEMO_BALANCE, balanceAdjust: 0, orders: [], trades: [] }
    this.state = s
    if (this.o.seedHistory !== false) this.seedHistory()
    return s
  }

  /**
   * The previous session's activity, priced from that session's simulated
   * bars: a round trip in ICICI BANK (bought, then sold higher), a WIPRO
   * entry cancelled unfilled, and a TCS order the RMS rejected for funds.
   */
  private seedHistory(): void {
    const day = previousTradingDay(this.o.now())
    const at = (min: number) => istTime(day, MARKET_OPEN_MIN + min)
    const px = (symbol: string, min: number) => this.o.market.getBars(symbol, '1m', 1, at(min) + MINUTE_MS)[0]?.c ?? this.o.market.instrument(symbol).price
    const icici = this.o.market.instrument('ICICI BANK')
    const buy = px('ICICI BANK', 50)
    const sell = toTick(Math.max(px('ICICI BANK', 140), buy + 1.5))
    const seedOrder = (o: Omit<SimOrder, 'orderId' | 'orderType' | 'productType' | 'ackAt' | 'updatedAt' | 'seed'>) => {
      const id = this.nextId()
      const order: SimOrder = { ...o, orderId: id, orderType: 'LIMIT', productType: 'INTRADAY', ackAt: o.placedAt + 300, updatedAt: o.placedAt + 900, seed: true }
      this.state.orders.push(order)
      if (o.filledQty && o.averagePrice !== null) {
        this.state.trades.push({ tradeId: `T${id}`, orderId: id, side: o.side, symbol: o.symbol, securityId: o.securityId, quantity: o.filledQty, price: o.averagePrice, at: o.placedAt + 900, seed: true })
      }
    }
    seedOrder({ correlationId: 'DEMO-SEED-1', side: 'BUY', symbol: 'ICICI BANK', securityId: icici.securityId, quantity: 1, price: buy, status: 'TRADED', filledQty: 1, averagePrice: buy, placedAt: at(50), reason: null })
    seedOrder({ correlationId: 'DEMO-SEED-2', side: 'SELL', symbol: 'ICICI BANK', securityId: icici.securityId, quantity: 1, price: sell, status: 'TRADED', filledQty: 1, averagePrice: sell, placedAt: at(140), reason: null })
    const w = this.o.market.instrument('WIPRO')
    seedOrder({ correlationId: 'DEMO-SEED-3', side: 'BUY', symbol: 'WIPRO', securityId: w.securityId, quantity: 1, price: toTick(px('WIPRO', 200) * 0.99), status: 'CANCELLED', filledQty: 0, averagePrice: null, placedAt: at(200), reason: 'Cancelled: not filled within 60 s' })
    const t = this.o.market.instrument('TCS')
    seedOrder({ correlationId: 'DEMO-SEED-4', side: 'BUY', symbol: 'TCS', securityId: t.securityId, quantity: 15, price: px('TCS', 260), status: 'REJECTED', filledQty: 0, averagePrice: null, placedAt: at(260), reason: 'RMS: Margin exceeds. Insufficient funds for this order (simulated).' })
  }

  /** Wipes everything and starts again from the seeded account. */
  reset(): void {
    this.state = this.fresh()
    this.save()
  }

  /** Demo control: changes the available balance by setting it to `available` (for the funds-rejection scenario). */
  setAvailableBalance(available: number): void {
    const now = this.o.now()
    this.state.balanceAdjust += available - this.funds(now).availabelBalance
    this.save()
  }

  /* ── Broker interface ── */

  private nextId(): string {
    this.state.seq++
    return `SIM${String(this.state.seq).padStart(6, '0')}`
  }

  private payload(i: BrokerIntent) {
    return {
      correlationId: i.correlationId, transactionType: i.side, exchangeSegment: 'NSE_EQ', productType: i.product, orderType: i.orderType,
      validity: i.validity, securityId: String(i.securityId), quantity: i.quantity, price: i.price, symbol: i.symbol,
    }
  }

  describePlace(i: BrokerIntent): WouldSend {
    return { method: 'POST', url: `${DEMO_URL} /orders`, headers: {}, body: this.payload(i) }
  }

  describeCancel(orderId: string): WouldSend {
    return { method: 'DELETE', url: `${DEMO_URL} /orders/${orderId}`, headers: {} }
  }

  async placeOrder(i: BrokerIntent): Promise<BrokerAck> {
    const now = this.o.now()
    const orderId = this.nextId()
    const r = rng(hash32(`${this.o.seed ?? ''}|${orderId}|latency`))
    const order: SimOrder = {
      orderId, correlationId: i.correlationId, side: i.side, symbol: i.symbol, securityId: i.securityId, quantity: i.quantity, price: i.price,
      orderType: i.orderType, productType: i.product, status: 'PENDING', filledQty: 0, averagePrice: null,
      placedAt: now, ackAt: now + 150 + Math.floor(r() * 450), updatedAt: now, reason: null,
    }
    this.state.orders.push(order)
    this.save()
    return { orderId, status: 'PENDING' }
  }

  async cancelOrder(orderId: string): Promise<BrokerAck> {
    const o = this.find(orderId)
    const now = this.o.now()
    this.advance(o, now)
    if (WORKING.includes(o.status)) {
      o.status = 'CANCELLED'
      o.reason = o.filledQty ? `Cancelled after ${o.filledQty} of ${o.quantity} filled` : 'Cancelled by request'
      o.updatedAt = now
    }
    this.save()
    return { orderId, status: o.status }
  }

  async getOrder(orderId: string): Promise<BrokerOrder> {
    const o = this.find(orderId)
    if (this.advance(o, this.o.now())) this.save()
    return { orderId, status: o.status, filledQty: o.filledQty, averagePrice: o.averagePrice, message: o.reason }
  }

  private find(orderId: string): SimOrder {
    const o = this.state.orders.find(x => x.orderId === orderId)
    if (!o) throw makeError('bad_request', `Unknown order ${orderId} at the simulated broker.`, { endpoint: 'orders' })
    return o
  }

  /* ── the exchange, lazily ── */

  /** Brings an order up to `now`. Returns whether it changed. */
  private advance(o: SimOrder, now: number): boolean {
    if (!WORKING.includes(o.status) || now < o.ackAt) return false
    const before = JSON.stringify(o)
    if (o.status === 'PENDING') {
      const why = this.rejection(o, o.ackAt)
      if (why) {
        Object.assign(o, { status: 'REJECTED', reason: why, updatedAt: o.ackAt })
        return true
      }
      Object.assign(o, { status: 'OPEN', updatedAt: o.ackAt })
    }
    // Fill tranches: the first when the price first touches the limit, later ones TRANCHE_MS apart while it stays marketable.
    const tranche = Math.max(1, Math.ceil(o.quantity / 2))
    let from = Math.max(o.ackAt, o.fillFrom ?? 0)
    while (o.filledQty < o.quantity) {
      const hit = this.firstTouch(o, from, now)
      if (hit === null) break
      const qty = Math.min(tranche, o.quantity - o.filledQty)
      const avg = o.averagePrice === null ? hit.price : (o.averagePrice * o.filledQty + hit.price * qty) / (o.filledQty + qty)
      o.filledQty += qty
      o.averagePrice = Math.round(avg * 100) / 100
      o.status = o.filledQty >= o.quantity ? 'TRADED' : 'PART_TRADED'
      o.updatedAt = hit.at
      this.state.trades.push({ tradeId: `T${o.orderId}-${o.filledQty}`, orderId: o.orderId, side: o.side, symbol: o.symbol, securityId: o.securityId, quantity: qty, price: hit.price, at: hit.at })
      from = hit.at + TRANCHE_MS
      o.fillFrom = from
    }
    return JSON.stringify(o) !== before
  }

  /** Why the exchange or RMS refuses `o` when it arrives, or null. */
  private rejection(o: SimOrder, at: number): string | null {
    if (o.orderType !== 'LIMIT') return `Only LIMIT orders are accepted (got ${o.orderType}).`
    if (!this.o.market.has(o.symbol)) return `Unknown instrument ${o.symbol}.`
    if (!isMarketOpen(at)) return 'Market is closed (09:15–15:30 IST).'
    const prev = this.o.market.previousClose(o.symbol, at)
    if (prev !== null) {
      const lo = toTick(prev * (1 - PRICE_BAND))
      const hi = toTick(prev * (1 + PRICE_BAND))
      if (o.price < lo || o.price > hi) return `Price ₹${o.price} is outside the exchange price band ₹${lo}–₹${hi} (±${PRICE_BAND * 100}% of the previous close ₹${prev}).`
    }
    if (o.side === 'BUY') {
      const need = o.quantity * o.price * INTRADAY_MARGIN
      // This order is already in the book: take its own block back out before comparing.
      const available = this.funds(at, o.orderId).availabelBalance
      if (need > available) return `RMS: Margin exceeds. Required ₹${need.toFixed(2)}, available ₹${available.toFixed(2)} (insufficient funds).`
    }
    return null
  }

  /** The first moment in [from, to] the price is at or through `o`'s limit, and the fill price then. */
  private firstTouch(o: SimOrder, from: number, to: number): { at: number; price: number } | null {
    if (to < from) return null
    const m = this.o.market
    const marketable = (p: number) => (o.side === 'BUY' ? p <= o.price : p >= o.price)
    const q0 = m.getQuote(o.symbol, from)
    if (q0 !== null && marketable(q0)) return { at: from, price: q0 }
    // Walk the minutes; inside a minute, quarter-second steps of the price path.
    for (let t = Math.floor(from / MINUTE_MS) * MINUTE_MS; t <= to; t += MINUTE_MS) {
      const range = m.rangeBetween(o.symbol, Math.max(from, t), Math.min(to, t + MINUTE_MS - 1))
      if (!range) continue
      if (!(o.side === 'BUY' ? range.low <= o.price : range.high >= o.price)) continue
      for (let u = Math.max(from, t); u <= Math.min(to, t + MINUTE_MS - 1); u += 250) {
        const q = m.getQuote(o.symbol, u)
        if (q !== null && marketable(q)) return { at: u, price: o.price }
      }
      // Touched between samples: fill at the limit at the end of the minute's slice.
      return { at: Math.min(to, t + MINUTE_MS - 1), price: o.price }
    }
    return null
  }

  private advanceAll(now: number): void {
    let changed = false
    for (const o of this.state.orders) changed = this.advance(o, now) || changed
    if (changed) this.save()
  }

  /* ── account (Dhan-shaped JSON, for AccountService) ── */

  private funds(now: number, excludeOrderId?: string) {
    // Realised P&L and blocked margin from today's activity (seed rows are history: not today).
    const day = istParts(now).dateKey
    const today = (t: number) => istParts(t).dateKey === day
    const pos = this.positionRows(now).filter(p => p.today)
    const realized = pos.reduce((s, p) => s + p.realizedProfit, 0)
    const blockedPositions = pos.reduce((s, p) => s + Math.abs(p.netQty) * (p.netQty > 0 ? p.buyAvg : p.sellAvg) * INTRADAY_MARGIN, 0)
    const blockedOrders = this.state.orders
      .filter(o => o.orderId !== excludeOrderId && WORKING.includes(o.status) && o.side === 'BUY' && today(o.placedAt))
      .reduce((s, o) => s + (o.quantity - o.filledQty) * o.price * INTRADAY_MARGIN, 0)
    const sod = this.state.startBalance + this.state.balanceAdjust
    const utilized = round2(blockedPositions + blockedOrders)
    return {
      availabelBalance: round2(sod + realized - utilized), sodLimit: round2(sod), collateralAmount: 0, receiveableAmount: 0,
      utilizedAmount: utilized, blockedPayoutAmount: 0, withdrawableBalance: round2(Math.max(0, sod + realized - utilized)),
    }
  }

  private positionRows(now: number) {
    const day = istParts(now).dateKey
    const by = new Map<string, { symbol: string; securityId: number; buyQty: number; buyVal: number; sellQty: number; sellVal: number; today: boolean }>()
    for (const t of this.state.trades) {
      const key = `${t.symbol}|${istParts(t.at).dateKey}`
      let p = by.get(key)
      if (!p) by.set(key, (p = { symbol: t.symbol, securityId: t.securityId, buyQty: 0, buyVal: 0, sellQty: 0, sellVal: 0, today: istParts(t.at).dateKey === day }))
      if (t.side === 'BUY') {
        p.buyQty += t.quantity
        p.buyVal += t.quantity * t.price
      } else {
        p.sellQty += t.quantity
        p.sellVal += t.quantity * t.price
      }
    }
    return [...by.values()].map(p => {
      const netQty = p.buyQty - p.sellQty
      const buyAvg = p.buyQty ? round2(p.buyVal / p.buyQty) : 0
      const sellAvg = p.sellQty ? round2(p.sellVal / p.sellQty) : 0
      const matched = Math.min(p.buyQty, p.sellQty)
      const realizedProfit = round2(matched * (sellAvg - buyAvg))
      // Open quantity is marked to the simulated price now (the last close when the market is shut).
      const ltp = this.o.market.getQuote(p.symbol, now) ?? this.o.market.getBars(p.symbol, '1m', 1, now)[0]?.c ?? null
      const unrealizedProfit = netQty && ltp !== null ? round2(netQty > 0 ? netQty * (ltp - buyAvg) : -netQty * (sellAvg - ltp)) : 0
      return {
        tradingSymbol: p.symbol.replace(/\s+/g, ''), securityId: String(p.securityId), positionType: netQty > 0 ? 'LONG' : netQty < 0 ? 'SHORT' : 'CLOSED',
        productType: 'INTRADAY', netQty, buyAvg, sellAvg, buyQty: p.buyQty, sellQty: p.sellQty, realizedProfit, unrealizedProfit, today: p.today,
      }
    })
  }

  /** The broker's own state as Dhan's read-only account endpoints answer it. Never sends anything. */
  async accountRead(p: AccountPath): Promise<unknown> {
    const now = this.o.now()
    this.advanceAll(now)
    switch (p) {
      case '/fundlimit': return this.funds(now)
      case '/orders': return [...this.state.orders].reverse().map(o => ({
        orderId: o.orderId, correlationId: o.correlationId, orderStatus: o.status, transactionType: o.side, tradingSymbol: o.symbol.replace(/\s+/g, ''),
        quantity: o.quantity, filledQty: o.filledQty, price: o.price, averageTradedPrice: o.averagePrice ?? 0, orderType: o.orderType,
        productType: o.productType, createTime: timeText(o.placedAt), updateTime: timeText(o.updatedAt), omsErrorDescription: o.reason ?? '',
      }))
      case '/trades': return [...this.state.trades].reverse().map(t => ({
        orderId: t.orderId, exchangeTradeId: t.tradeId, transactionType: t.side, tradingSymbol: t.symbol.replace(/\s+/g, ''),
        tradedQuantity: t.quantity, tradedPrice: t.price, exchangeTime: timeText(t.at),
      }))
      case '/positions': return this.positionRows(now).map(({ today: _today, ...r }) => r)
    }
  }

  /** Test and showcase helper: every order, newest last. */
  get orders(): readonly SimOrder[] {
    return this.state.orders
  }

  get trades(): readonly SimTrade[] {
    return this.state.trades
  }
}

const round2 = (x: number) => Math.round(x * 100) / 100

/** "YYYY-MM-DD HH:MM:SS" in IST, as Dhan's order book shows times. */
function timeText(t: number): string {
  return new Date(t + IST_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ')
}

/**
 * The user's Dhan account, read-only: available funds, today's orders and
 * trades, and positions. Each answer is normalised to the fields the app
 * shows (the client id is never kept), cached for CACHE_MS, and shared by
 * concurrent requests. Nothing here can place, modify or cancel an order.
 *
 * Response shapes follow Dhan's v2 docs (docs.dhanhq.co, export of
 * 25 Nov 2026), read defensively: a missing field becomes null, never a crash.
 *   GET /v2/fundlimit  object: availabelBalance (sic), sodLimit, collateralAmount,
 *                      receiveableAmount (sic), utilizedAmount, blockedPayoutAmount, withdrawableBalance
 *   GET /v2/orders     array: orderId, correlationId, orderStatus, transactionType, tradingSymbol,
 *                      quantity, filledQty, price, averageTradedPrice, orderType, productType,
 *                      createTime, updateTime, omsErrorDescription, ...
 *   GET /v2/trades     array: orderId, exchangeTradeId, transactionType, tradingSymbol, tradedQuantity,
 *                      tradedPrice, exchangeTime / updateTime / createTime, ...
 *   GET /v2/positions  array: tradingSymbol, positionType, productType, netQty, buyAvg, sellAvg,
 *                      realizedProfit, unrealizedProfit, ...
 */
import type { AccountPath } from '../dhan/client'

export type AccountKind = 'funds' | 'orders' | 'trades' | 'positions'
export const ACCOUNT_KINDS: readonly AccountKind[] = ['funds', 'orders', 'trades', 'positions']
export const ACCOUNT_PATH: Record<AccountKind, AccountPath> = {
  funds: '/fundlimit', orders: '/orders', trades: '/trades', positions: '/positions',
}
/** Answers are reused for this long (the UI refreshes every 10 s). */
export const CACHE_MS = 8_000

export type Funds = {
  availableBalance: number | null
  sodLimit: number | null
  utilizedAmount: number | null
  withdrawableBalance: number | null
  collateralAmount: number | null
}
export type AccountOrder = {
  orderId: string | null
  correlationId: string | null
  status: string | null
  side: string | null
  symbol: string | null
  quantity: number | null
  filledQty: number | null
  price: number | null
  averagePrice: number | null
  orderType: string | null
  productType: string | null
  time: string | null
  /** Dhan's reason for a rejection, when given. */
  reason: string | null
}
export type AccountTrade = {
  orderId: string | null
  tradeId: string | null
  side: string | null
  symbol: string | null
  quantity: number | null
  price: number | null
  time: string | null
}
export type AccountPosition = {
  symbol: string | null
  positionType: string | null
  productType: string | null
  netQty: number | null
  buyAvg: number | null
  sellAvg: number | null
  realizedProfit: number | null
  unrealizedProfit: number | null
  open: boolean
}
export type AccountData = { funds: Funds; orders: AccountOrder[]; trades: AccountTrade[]; positions: AccountPosition[] }

export type AccountAnswer<K extends AccountKind> = {
  kind: K
  /** Where the data came from, for the UI. */
  source: string
  fetchedAt: number
  cached: boolean
  data: AccountData[K]
}

type Row = Record<string, unknown>
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null)
const rows = (body: unknown): Row[] => {
  // Arrays per the docs; some Dhan answers wrap lists in { data: [...] }.
  const list = Array.isArray(body) ? body : Array.isArray((body as { data?: unknown })?.data) ? (body as { data: unknown[] }).data : null
  if (!list) throw new Error('Dhan answered without a list.')
  return list.filter((r): r is Row => typeof r === 'object' && r !== null)
}

export function normFunds(body: unknown): Funds {
  const b = (body && typeof body === 'object' ? (body as Row) : {}) as Row
  const d = (b.data && typeof b.data === 'object' ? b.data : b) as Row
  return {
    // The docs spell it "availabelBalance"; the corrected spelling is accepted too.
    availableBalance: num(d.availabelBalance ?? d.availableBalance),
    sodLimit: num(d.sodLimit),
    utilizedAmount: num(d.utilizedAmount),
    withdrawableBalance: num(d.withdrawableBalance),
    collateralAmount: num(d.collateralAmount),
  }
}

export const normOrders = (body: unknown): AccountOrder[] => rows(body).map(r => ({
  orderId: str(r.orderId), correlationId: str(r.correlationId), status: str(r.orderStatus), side: str(r.transactionType),
  symbol: str(r.tradingSymbol), quantity: num(r.quantity), filledQty: num(r.filledQty), price: num(r.price),
  averagePrice: num(r.averageTradedPrice), orderType: str(r.orderType), productType: str(r.productType),
  time: str(r.updateTime) ?? str(r.createTime), reason: str(r.omsErrorDescription),
}))

export const normTrades = (body: unknown): AccountTrade[] => rows(body).map(r => ({
  orderId: str(r.orderId), tradeId: str(r.exchangeTradeId), side: str(r.transactionType), symbol: str(r.tradingSymbol) ?? str(r.customSymbol),
  quantity: num(r.tradedQuantity), price: num(r.tradedPrice), time: str(r.exchangeTime) ?? str(r.updateTime) ?? str(r.createTime),
}))

export const normPositions = (body: unknown): AccountPosition[] => rows(body).map(r => {
  const netQty = num(r.netQty)
  return {
    symbol: str(r.tradingSymbol), positionType: str(r.positionType), productType: str(r.productType), netQty,
    buyAvg: num(r.buyAvg), sellAvg: num(r.sellAvg), realizedProfit: num(r.realizedProfit), unrealizedProfit: num(r.unrealizedProfit),
    open: netQty !== null && netQty !== 0,
  }
})

const NORM: { [K in AccountKind]: (b: unknown) => AccountData[K] } = {
  funds: normFunds, orders: normOrders, trades: normTrades, positions: normPositions,
}

export class AccountService {
  private readonly cache = new Map<AccountKind, { at: number; data: unknown }>()
  private readonly inflight = new Map<AccountKind, Promise<{ at: number; data: unknown }>>()
  private readonly o: {
    read: (path: AccountPath) => Promise<unknown>
    /** Removes the token and client id from anything returned. */
    redact: (s: string) => string
    now?: () => number
    cacheMs?: number
    /** Where the data comes from, for the UI (default: the Dhan endpoint). */
    source?: (kind: AccountKind) => string
  }

  constructor(o: AccountService['o']) {
    this.o = o
  }

  async get<K extends AccountKind>(kind: K): Promise<AccountAnswer<K>> {
    const now = (this.o.now ?? Date.now)()
    const ttl = this.o.cacheMs ?? CACHE_MS
    const source = this.o.source ? this.o.source(kind) : `Dhan GET /v2${ACCOUNT_PATH[kind]}`
    const hit = this.cache.get(kind)
    if (hit && now - hit.at < ttl) return { kind, source, fetchedAt: hit.at, cached: true, data: hit.data as AccountData[K] }
    let p = this.inflight.get(kind)
    if (!p) {
      p = this.o.read(ACCOUNT_PATH[kind]).then(body => {
        // Normalise, then redact the serialised result as a second guard (the client id is never a kept field).
        const data = JSON.parse(this.o.redact(JSON.stringify(NORM[kind](body)))) as unknown
        const entry = { at: (this.o.now ?? Date.now)(), data }
        this.cache.set(kind, entry)
        return entry
      })
      this.inflight.set(kind, p)
      void p.catch(() => undefined).finally(() => this.inflight.delete(kind))
    }
    const entry = await p
    return { kind, source, fetchedAt: entry.at, cached: false, data: entry.data as AccountData[K] }
  }
}

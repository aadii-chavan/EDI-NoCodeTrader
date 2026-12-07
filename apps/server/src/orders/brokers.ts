/**
 * Brokers. MockBroker is for tests. DhanBroker talks to Dhan's order
 * endpoints at the base URL chosen by DHAN_ENV, with that environment's
 * credentials (the same code serves the sandbox and live). Neither applies any guard: that is OrderManager's job,
 * and OrderManager is the only code that holds a broker.
 *
 * Dhan endpoints (docs.dhanhq.co, checked 7 Dec 2026):
 *   POST   /orders             api/v2/orders/place-order
 *   DELETE /orders/{order-id}  api/v2/orders/cancel-order
 *   GET    /orders/{order-id}  api/v2/orders/get-order-by-id
 * All three are sandbox-enabled. Placing and cancelling need a whitelisted static IP.
 */
import { BASE_URL } from '../config'
import type { DhanEnv } from '../config'
import type { DhanClient } from '../dhan/client'
import { makeError } from '../dhan/errors'
import type { Broker, BrokerAck, BrokerIntent, BrokerOrder, WouldSend } from './types'

/** Order ids go into a URL path: digits, letters and dashes only. */
const ORDER_ID = /^[A-Za-z0-9-]{1,40}$/
const checkId = (id: string) => {
  if (!ORDER_ID.test(id)) throw makeError('bad_request', 'Invalid broker order id.', { endpoint: 'orders' })
  return id
}

const REDACTED_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json', 'access-token': '***', 'client-id': '***' }

export class DhanBroker implements Broker {
  readonly name = 'dhan'
  readonly target: DhanEnv
  private readonly client: Pick<DhanClient, 'orderRequest' | 'urlFor' | 'env'>
  private readonly clientId: string

  /**
   * `client` and `clientId` must come from the same environment (config.ts
   * picks both from DHAN_ENV). As a check, the client's base URL must be that
   * environment's documented one, so a sandbox broker can't post to live or
   * the reverse.
   */
  constructor(client: Pick<DhanClient, 'orderRequest' | 'urlFor' | 'env'>, clientId: string) {
    if (client.urlFor('') !== BASE_URL[client.env]) {
      throw new Error(`DhanBroker: a ${client.env} client must use ${BASE_URL[client.env]}.`)
    }
    this.client = client
    this.clientId = clientId
    this.target = client.env
  }

  /** The Place Order body, field for field as documented. */
  payload(i: BrokerIntent, clientId: string) {
    return {
      dhanClientId: clientId,
      correlationId: i.correlationId,
      transactionType: i.side,
      exchangeSegment: 'NSE_EQ',
      productType: i.product,
      orderType: i.orderType,
      validity: i.validity,
      securityId: String(i.securityId),
      quantity: i.quantity,
      disclosedQuantity: 0,
      price: i.price,
      triggerPrice: 0,
      afterMarketOrder: false,
    }
  }

  describePlace(i: BrokerIntent): WouldSend {
    return { method: 'POST', url: this.client.urlFor('/orders'), headers: { ...REDACTED_HEADERS }, body: this.payload(i, '***') }
  }

  describeCancel(orderId: string): WouldSend {
    return { method: 'DELETE', url: this.client.urlFor(`/orders/${encodeURIComponent(orderId)}`), headers: { ...REDACTED_HEADERS } }
  }

  async placeOrder(i: BrokerIntent): Promise<BrokerAck> {
    // Never retried: a POST that timed out may still have been placed.
    return ack(await this.client.orderRequest('POST', '/orders', this.payload(i, this.clientId), []), 'POST /orders')
  }

  async cancelOrder(orderId: string): Promise<BrokerAck> {
    // A rate-limited cancel was refused before it was processed, so it is safe to retry.
    return ack(await this.client.orderRequest('DELETE', `/orders/${checkId(orderId)}`, undefined, ['rate_limit']), 'DELETE /orders')
  }

  async getOrder(orderId: string): Promise<BrokerOrder> {
    const raw = await this.client.orderRequest('GET', `/orders/${checkId(orderId)}`, undefined, ['rate_limit', 'server', 'network', 'timeout'])
    // The docs show a single object; some Dhan endpoints wrap results in an array, so accept both.
    const o = (Array.isArray(raw) ? raw[0] : raw) as Record<string, unknown> | undefined
    const base = ack(o, 'GET /orders')
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
    const message = typeof o?.omsErrorDescription === 'string' && o.omsErrorDescription ? o.omsErrorDescription : null
    return { ...base, filledQty: num(o?.filledQty), averagePrice: num(o?.averageTradedPrice), message }
  }
}

function ack(raw: unknown, endpoint: string): BrokerAck {
  const o = raw as { orderId?: unknown; orderStatus?: unknown } | null | undefined
  const orderId = typeof o?.orderId === 'string' || typeof o?.orderId === 'number' ? String(o.orderId) : ''
  if (!orderId) throw makeError('unknown', `Dhan ${endpoint}: the response has no orderId.`, { endpoint })
  return { orderId, status: typeof o?.orderStatus === 'string' ? o.orderStatus : 'UNKNOWN' }
}

/** An in-memory broker for tests: records every call, never touches the network. */
export class MockBroker implements Broker {
  readonly name = 'mock'
  readonly target = 'mock' as const
  readonly calls: { op: 'place' | 'cancel' | 'get'; arg: unknown }[] = []
  private readonly orders = new Map<string, BrokerOrder>()
  private seq = 0
  /** Set to make the next call throw (then cleared). */
  failNext: Error | null = null

  private maybeFail() {
    const e = this.failNext
    this.failNext = null
    if (e) throw e
  }

  describePlace(i: BrokerIntent): WouldSend {
    return { method: 'POST', url: 'mock://orders', headers: {}, body: { ...i } }
  }

  describeCancel(orderId: string): WouldSend {
    return { method: 'DELETE', url: `mock://orders/${orderId}`, headers: {} }
  }

  async placeOrder(i: BrokerIntent): Promise<BrokerAck> {
    this.calls.push({ op: 'place', arg: structuredClone(i) })
    this.maybeFail()
    const orderId = `M${++this.seq}`
    this.orders.set(orderId, { orderId, status: 'PENDING', filledQty: 0, averagePrice: null, message: null })
    return { orderId, status: 'PENDING' }
  }

  async cancelOrder(orderId: string): Promise<BrokerAck> {
    this.calls.push({ op: 'cancel', arg: orderId })
    this.maybeFail()
    const o = this.orders.get(orderId)
    if (!o) throw makeError('bad_request', `Unknown order ${orderId}`, { endpoint: 'mock' })
    if (o.status === 'PENDING') o.status = 'CANCELLED'
    return { orderId, status: o.status }
  }

  async getOrder(orderId: string): Promise<BrokerOrder> {
    this.calls.push({ op: 'get', arg: orderId })
    this.maybeFail()
    const o = this.orders.get(orderId)
    if (!o) throw makeError('bad_request', `Unknown order ${orderId}`, { endpoint: 'mock' })
    return { ...o }
  }

  /** Test helper: the exchange fills an order. */
  fill(orderId: string, price: number) {
    const o = this.orders.get(orderId)
    if (o) Object.assign(o, { status: 'TRADED', filledQty: 1, averagePrice: price })
  }
}

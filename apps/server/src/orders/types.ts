/**
 * Order types. Only OrderManager holds a Broker; nothing else may call one
 * (a test checks the source for this).
 */

/** The phrase a request must carry, as `confirm`, before a real order can be sent. */
export const CONFIRM_PHRASE = 'PLACE_REAL_ORDER'

/** Dhan: correlationId max 30 chars from a-zA-Z0-9-_ (Place Order docs). */
export const CORRELATION_ID = /^[A-Za-z0-9_-]{1,30}$/

export type Side = 'BUY' | 'SELL'

/** What the caller asks for. Only LIMIT / INTRADAY / DAY orders exist in this build. */
export type OrderIntent = {
  side: Side
  /** A core instrument symbol (e.g. "WIPRO", "HDFC BANK"). */
  symbol: string
  quantity: number
  orderType: 'LIMIT'
  /** Limit price in rupees. */
  price: number
  product: 'INTRADAY'
  validity: 'DAY'
  /** The caller's id for this order: the same id is never sent twice. */
  correlationId: string
}

/** An intent with its Dhan security ID, as a broker needs it. */
export type BrokerIntent = OrderIntent & { securityId: number }

export type BrokerAck = { orderId: string; status: string }

export type BrokerOrder = BrokerAck & {
  filledQty: number | null
  averagePrice: number | null
  /** Rejection or error text from the broker, if any. */
  message: string | null
}

/** A request as it would go over the wire, with every secret replaced by ***. */
export type WouldSend = { method: 'POST' | 'DELETE' | 'GET'; url: string; headers: Record<string, string>; body?: unknown }

export interface Broker {
  readonly name: string
  /**
   * Where this broker sends: the Dhan environment its client was built for,
   * 'demo' (SimulatedBroker: in-process, DEMO_MODE only) or 'mock' (tests).
   */
  readonly target: 'live' | 'sandbox' | 'demo' | 'mock'
  placeOrder(intent: BrokerIntent): Promise<BrokerAck>
  cancelOrder(orderId: string): Promise<BrokerAck>
  getOrder(orderId: string): Promise<BrokerOrder>
  /** The exact request placeOrder would send, secrets redacted. Sends nothing. */
  describePlace(intent: BrokerIntent): WouldSend
  /** The exact request cancelOrder would send, secrets redacted. Sends nothing. */
  describeCancel(orderId: string): WouldSend
}

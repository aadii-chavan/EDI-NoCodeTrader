import { describe, expect, it } from 'vitest'
import { istTime } from '@nct/core'
import { normFunds, normOrders, normPositions, normTrades } from '../account/service'
import type { BrokerIntent } from '../orders/types'
import { parseDemoDate } from './clock'
import { DEMO_BALANCE, SimulatedBroker } from './broker'
import { SimulatedMarketData, toTick } from './marketData'

const DAY = parseDemoDate('2026-12-01')
const setup = (at = istTime(DAY, 10 * 60)) => {
  let now = at
  const market = new SimulatedMarketData({ startDay: DAY })
  const broker = new SimulatedBroker({ market, now: () => now, seed: 't' })
  return { market, broker, at: (t: number) => void (now = t), step: (ms: number) => void (now += ms), now: () => now }
}
const intent = (o: Partial<BrokerIntent> & { price: number }): BrokerIntent => ({
  side: 'BUY', symbol: 'WIPRO', quantity: 1, orderType: 'LIMIT', product: 'INTRADAY', validity: 'DAY', correlationId: `c${Math.random().toString(36).slice(2, 8)}`, securityId: 3787, ...o,
})

describe('SimulatedBroker', () => {
  it('is a demo-target broker that describes, but has no network URL', () => {
    const { broker } = setup()
    expect(broker.target).toBe('demo')
    expect(broker.describePlace(intent({ price: 200 })).url).toMatch(/^sim:\/\//)
  })

  it('walks PENDING -> OPEN -> TRADED with a few hundred ms of latency, filling at the market when marketable', async () => {
    const s = setup()
    const q = s.market.getQuote('WIPRO', s.now())!
    const ack = await s.broker.placeOrder(intent({ price: toTick(q * 1.001) }))
    expect(ack.status).toBe('PENDING')
    expect((await s.broker.getOrder(ack.orderId)).status).toBe('PENDING')
    s.step(100)
    expect((await s.broker.getOrder(ack.orderId)).status).toBe('PENDING')
    s.step(600)
    const o = await s.broker.getOrder(ack.orderId)
    expect(o.status).toBe('TRADED')
    expect(o.filledQty).toBe(1)
    expect(o.averagePrice).toBeLessThanOrEqual(toTick(q * 1.001))
    expect(s.broker.trades.at(-1)).toMatchObject({ orderId: ack.orderId, quantity: 1 })
  })

  it('keeps a limit below the market OPEN until the price comes down to it, then fills at the limit', async () => {
    const s = setup()
    const t0 = s.now()
    // A limit at the lowest price of the next 30 minutes: not marketable now, touched later.
    const low = s.market.rangeBetween('WIPRO', t0 + 1000, t0 + 30 * 60_000)!.low
    const ack = await s.broker.placeOrder(intent({ price: low }))
    s.step(1000)
    expect((await s.broker.getOrder(ack.orderId)).status).toBe('OPEN')
    s.step(30 * 60_000)
    expect(await s.broker.getOrder(ack.orderId)).toMatchObject({ status: 'TRADED', averagePrice: low })
  })

  it('fills a larger order in tranches: PART_TRADED, then TRADED', async () => {
    const s = setup()
    const q = s.market.getQuote('WIPRO', s.now())!
    const ack = await s.broker.placeOrder(intent({ price: toTick(q * 1.05), quantity: 4 }))
    s.step(700)
    expect(await s.broker.getOrder(ack.orderId)).toMatchObject({ status: 'PART_TRADED', filledQty: 2 })
    s.step(5000)
    expect(await s.broker.getOrder(ack.orderId)).toMatchObject({ status: 'TRADED', filledQty: 4 })
  })

  it('cancels a working order, and a cancel never undoes a fill', async () => {
    const s = setup()
    const q = s.market.getQuote('WIPRO', s.now())!
    const away = await s.broker.placeOrder(intent({ price: toTick(q * 0.95) }))
    s.step(60_000)
    expect((await s.broker.getOrder(away.orderId)).status).toBe('OPEN')
    expect((await s.broker.cancelOrder(away.orderId)).status).toBe('CANCELLED')
    expect((await s.broker.getOrder(away.orderId)).filledQty).toBe(0)

    const near = await s.broker.placeOrder(intent({ price: toTick(s.market.getQuote('WIPRO', s.now())! * 1.002) }))
    s.step(1000)
    expect((await s.broker.cancelOrder(near.orderId)).status).toBe('TRADED')
  })

  it('rejects a price outside the 10% band around the previous close', async () => {
    const s = setup()
    const prev = s.market.previousClose('WIPRO', s.now())!
    const ack = await s.broker.placeOrder(intent({ price: toTick(prev * 1.12) }))
    s.step(700)
    const o = await s.broker.getOrder(ack.orderId)
    expect(o.status).toBe('REJECTED')
    expect(o.message).toMatch(/outside the exchange price band/)
  })

  it('rejects for insufficient funds, and accepts again once funds are back', async () => {
    const s = setup()
    const q = s.market.getQuote('INFY', s.now())!
    s.broker.setAvailableBalance(100)
    const ack = await s.broker.placeOrder(intent({ symbol: 'INFY', securityId: 1594, price: toTick(q) }))
    s.step(700)
    const o = await s.broker.getOrder(ack.orderId)
    expect(o.status).toBe('REJECTED')
    expect(o.message).toMatch(/insufficient funds/)
    s.broker.setAvailableBalance(DEMO_BALANCE)
    const ok = await s.broker.placeOrder(intent({ symbol: 'INFY', securityId: 1594, price: toTick(s.market.getQuote('INFY', s.now())! * 1.002) }))
    s.step(700)
    expect((await s.broker.getOrder(ok.orderId)).status).toBe('TRADED')
  })

  it('rejects orders when the market is closed, and non-LIMIT orders', async () => {
    const s = setup(istTime(DAY, 16 * 60))
    const a = await s.broker.placeOrder(intent({ price: 200 }))
    const b = await s.broker.placeOrder({ ...intent({ price: 200 }), orderType: 'MARKET' as 'LIMIT' })
    s.step(700)
    expect((await s.broker.getOrder(a.orderId)).message).toMatch(/Market is closed/)
    expect((await s.broker.getOrder(b.orderId)).message).toMatch(/Only LIMIT/)
  })

  it('serves funds, order book, trade book and positions in Dhan shape, with live P&L', async () => {
    const s = setup()
    // The seeded account: a balance and the previous session's orders.
    const funds0 = normFunds(await s.broker.accountRead('/fundlimit'))
    expect(funds0.availableBalance).toBe(DEMO_BALANCE)
    const seeded = normOrders(await s.broker.accountRead('/orders'))
    expect(seeded.map(o => o.status)).toEqual(['REJECTED', 'CANCELLED', 'TRADED', 'TRADED'])
    expect(seeded.every(o => o.correlationId?.startsWith('DEMO-SEED'))).toBe(true)
    // Not the real trade of 8 Dec 2026.
    expect(seeded.map(o => o.averagePrice)).not.toContain(201.85)

    const buy = await s.broker.placeOrder(intent({ price: toTick(s.market.getQuote('WIPRO', s.now())! * 1.002) }))
    s.step(1000)
    const pos1 = normPositions(await s.broker.accountRead('/positions')).find(p => p.symbol === 'WIPRO' && p.open)!
    expect(pos1.netQty).toBe(1)
    const p1 = pos1.unrealizedProfit
    s.step(17 * 60_000)
    const pos2 = normPositions(await s.broker.accountRead('/positions')).find(p => p.symbol === 'WIPRO' && p.open)!
    expect(pos2.unrealizedProfit).not.toBe(p1) // marked to the moving price
    const funds1 = normFunds(await s.broker.accountRead('/fundlimit'))
    expect(funds1.utilizedAmount).toBeGreaterThan(0)

    await s.broker.placeOrder(intent({ side: 'SELL', price: toTick(s.market.getQuote('WIPRO', s.now())! * 0.998) }))
    s.step(1000)
    const closed = normPositions(await s.broker.accountRead('/positions')).find(p => p.symbol === 'WIPRO' && !p.open && p.buyAvg !== null && p.realizedProfit !== 0)
    expect(closed?.netQty).toBe(0)
    const trades = normTrades(await s.broker.accountRead('/trades'))
    expect(trades.filter(t => t.orderId === buy.orderId)).toHaveLength(1)
  })

  it('keeps its state in a file across restarts, and reset() starts the seeded account again', async () => {
    const { mkdtemp } = await import('node:fs/promises')
    const os = await import('node:os')
    const path = await import('node:path')
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nct-broker-'))
    const file = path.join(dir, 'broker.json')
    const market = new SimulatedMarketData({ startDay: DAY })
    let now = istTime(DAY, 10 * 60)
    const a = new SimulatedBroker({ market, now: () => now, file })
    const ack = await a.placeOrder(intent({ price: toTick(market.getQuote('WIPRO', now)! * 1.002) }))
    now += 1000
    const b = new SimulatedBroker({ market, now: () => now, file })
    expect((await b.getOrder(ack.orderId)).status).toBe('TRADED')
    b.reset()
    expect(b.orders.every(o => o.seed)).toBe(true)
    await expect(b.getOrder(ack.orderId)).rejects.toThrow(/Unknown order/)
  })
})

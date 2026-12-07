/**
 * End-to-end check of the order path, through OrderManager (the same guards
 * as the API):
 *   npm run order:test -w apps/server                       dry run
 *   npm run order:test -w apps/server -- --symbol WIPRO --confirm PLACE_REAL_ORDER
 *
 * Fetches the last price, places a BUY LIMIT for 1 share about 4% below it
 * (on the tick grid, inside the 10% guard and normal circuit bands), prints
 * the result, waits 3 seconds, cancels it and prints the final status.
 *
 * An order is sent only if DRY_RUN=false, --confirm PLACE_REAL_ORDER is
 * given, the kill switch is off, and every guard passes (09:15–15:15 IST on a
 * trading day, value ≤ ₹2,000, ...). It goes to DHAN_ENV: the sandbox (sandbox
 * URL and credentials) or live. The cancel step ignores the kill switch. Otherwise nothing
 * is sent: the request it would send is printed with secrets redacted. On a
 * closed market the guards reject the order, so it is safe to run at any time.
 */
import { parseArgs } from 'node:util'
import { INSTRUMENTS, findInstrument, normSymbol } from '@nct/core'
import { modeLabel, orderTarget, redact, secretsOf } from '../src/config'
import { lastPrice, DhanMarket } from '../src/market'
import { floorToTick } from '../src/orders/guards'
import { CONFIRM_PHRASE } from '../src/orders/types'
import { createOrderManager } from '../src/orders/wiring'
import { runMain, setup } from '../src/dhan/setup'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

runMain(async () => {
  const { values } = parseArgs({ options: { symbol: { type: 'string' }, confirm: { type: 'string' } }, strict: true })
  const raw = values.symbol ?? 'WIPRO'
  const ins = findInstrument(raw) ?? INSTRUMENTS.find(i => i.symbol.replace(/\s+/g, '') === normSymbol(raw).replace(/\s+/g, ''))
  if (!ins) throw new Error(`Unknown symbol "${raw}". Listed: ${INSTRUMENTS.map(i => i.symbol).join(', ')}`)

  const s = await setup([ins.symbol])
  const scrub = (t: string) => redact(t, secretsOf(s.config))
  const market = new DhanMarket({ client: s.client, store: s.store, instruments: () => s.resolve(), log: s.log, feed: { intradayDays: 2, dailyDays: 15 } })
  const orders = createOrderManager({ config: s.config, dhan: s, market, log: s.log, redact: scrub })
  const show = (label: string, v: unknown) => console.log(`\n${label}:\n${scrub(JSON.stringify(v, null, 2))}`)

  const t = orderTarget(s.config)
  console.log(`\nMode: ${modeLabel(s.config)}; orders target ${t.target.toUpperCase()} ${t.url}; real sends ${t.realSends}; confirm ${values.confirm === CONFIRM_PHRASE ? 'given' : 'not given'}`)
  const last = await lastPrice(market, ins.symbol, Date.now())
  if (last === null) {
    console.log(`No last price for ${ins.symbol}; nothing to do.`)
    return
  }
  const tick = s.instruments[0].tick ?? 0.05
  const price = floorToTick(last * 0.96, tick)
  console.log(`Last price ${ins.symbol}: ₹${last}; limit 4% below on the ₹${tick} tick: ₹${price}`)

  const correlationId = `nct-test-${Date.now().toString(36)}`
  const placed = await orders.place({
    side: 'BUY', symbol: ins.symbol, quantity: 1, orderType: 'LIMIT', price, product: 'INTRADAY', validity: 'DAY',
    correlationId, confirm: values.confirm,
  })
  show('Place result', placed)
  if (placed.kind !== 'done') return

  console.log('\nWaiting 3 seconds...')
  await sleep(3000)
  show('Cancel result', await orders.cancel(correlationId, values.confirm ?? null))
  const final = await orders.get(correlationId)
  console.log(`\nFinal: ${correlationId} outcome ${final?.outcome}, status ${final?.status}${final?.brokerOrderId ? `, broker order ${final.brokerOrderId}` : ''}`)
})

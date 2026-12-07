/**
 * Checks real Dhan data for one symbol:
 *   npm run check:data -w apps/server -- TCS
 * Resolves the symbol, fetches the last completed session's 1-minute candles
 * and recent daily candles, and prints what it found: bar counts, first and
 * last bar in IST (the first should be 09:15), sanity checks, and the LTP when
 * the market is open (live only). Market data only.
 */
import {
  DAY_MS, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, findInstrument, istDayStart, istTime, isMarketOpen, isTradingDay,
  previousTradingDay, sessionBars,
} from '@nct/core'
import type { Bar } from '@nct/core'
import { checkBars } from '../src/dhan/candles'
import { DhanError } from '../src/dhan/errors'
import { runMain, setup } from '../src/dhan/setup'

const ist = (t: number) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
const fmt = (b: Bar) => `${ist(b.t)}  O ${b.o}  H ${b.h}  L ${b.l}  C ${b.c}  V ${b.v}`

runMain(async () => {
  const arg = process.argv.slice(2).join(' ').trim() || 'TCS'
  const symbol = findInstrument(arg)?.symbol ?? arg.toUpperCase()
  const { client, store, resolved } = await setup([symbol])
  const ins = { symbol, securityId: resolved.get(symbol)!.securityId }
  const now = Date.now()
  const last = isTradingDay(now) && now >= istTime(now, MARKET_CLOSE_MIN) ? istDayStart(now) : previousTradingDay(now)

  const days = await store.minuteDays(ins, last, last, now)
  const mins = days.get(last) ?? []
  console.log(`\n1-minute candles, session ${new Date(last + 6 * 3600_000).toISOString().slice(0, 10)}: ${mins.length} bars (a full session has 375)`)
  if (mins.length) {
    console.log(`  first ${fmt(mins[0])}`)
    console.log(`  last  ${fmt(mins.at(-1)!)}`)
    const first = mins[0].t === istTime(last, MARKET_OPEN_MIN)
    console.log(`  first bar at 09:15 IST: ${first ? 'yes' : 'NO'}; last bar at 15:29 IST: ${mins.at(-1)!.t === istTime(last, MARKET_CLOSE_MIN - 1) ? 'yes' : 'no'}`)
    const issues = checkBars(mins, 1)
    console.log(`  sanity: ${issues.length ? issues.join('; ') : 'ok'}`)
    const fives = sessionBars(mins, last, 5, now)
    console.log(`  5m bars built: ${fives.length}; 1h bars built: ${sessionBars(mins, last, 60, now).length}`)
  } else {
    console.log('  no candles: a holiday the core calendar does not know, or no data for this session')
  }

  const daily = await store.daily(ins, last - 20 * DAY_MS, last, now)
  console.log(`\nDaily candles, last 20 calendar days: ${daily.length}`)
  for (const b of daily.slice(-5)) console.log(`  ${fmt(b)}`)
  if (mins.length && daily.length && istDayStart(daily.at(-1)!.t) === last) {
    const d = daily.at(-1)!
    const hi = Math.max(...mins.map(b => b.h))
    const lo = Math.min(...mins.map(b => b.l))
    console.log(`  daily vs 1m for ${ist(d.t).split(',')[0]}: high ${d.h} vs ${hi}, low ${d.l} vs ${lo}, close ${d.c} vs ${mins.at(-1)!.c}`)
  }
  console.log(`  sanity: ${checkBars(daily).join('; ') || 'ok'}`)

  console.log('\nLTP:')
  if (!isMarketOpen(now)) console.log('  market closed: skipped')
  else {
    try {
      const p = await client.ltp('NSE_EQ', [ins.securityId])
      console.log(`  ${symbol} ${p.get(ins.securityId) ?? 'no price returned'}`)
    } catch (e) {
      if (e instanceof DhanError) console.log(`  ${e.kind}: ${e.message}`)
      else throw e
    }
  }
})

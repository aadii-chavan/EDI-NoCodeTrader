import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { INSTRUMENTS, buildReport, createPaperRun, errorsOf, istTime, specHash, stepPaperRun, validateSpec } from '@nct/core'
import { lastCompletedSessions } from '../paperRun'
import { parseDemoDate } from './clock'
import { DemoRuntime } from './runtime'
import { DEMO_STRATEGIES } from './strategies'
import { BACKTEST_SESSIONS, downsample } from './strategyStats'

const DAY = parseDemoDate('2026-12-01')
let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'nct-stats-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})
const make = () => DemoRuntime.create({ settings: { seed: 'nct-demo-1', date: '2026-12-01', speed: 60, dir }, log: () => {}, clockMode: 'manual', env: {} })

describe('demo sample strategies', () => {
  it('nine samples, unique ids (demo-…), plain names, all valid for core and on stocks core lists', () => {
    expect(DEMO_STRATEGIES).toHaveLength(9)
    expect(new Set(DEMO_STRATEGIES.map(s => s.id)).size).toBe(9)
    for (const s of DEMO_STRATEGIES) {
      expect(s.id).toMatch(/^demo-/)
      expect(s.name).not.toMatch(/demo|simulated/i)
      expect(errorsOf(validateSpec(s.spec, INSTRUMENTS)), s.id).toEqual([])
    }
  })
})

describe('strategy card figures (GET /demo/strategy-stats)', () => {
  it('the backtest is core\'s paper engine over the last 10 simulated sessions, the same on every call', async () => {
    const rt = await make()
    rt.clock.jumpTo(istTime(DAY, 11 * 60 + 30))
    const a = rt.strategyStats()
    expect(a.sessions).toBe(BACKTEST_SESSIONS)
    expect(a.strategies.map(s => s.id)).toEqual(DEMO_STRATEGIES.map(s => s.id))
    const st = DEMO_STRATEGIES[3]
    const w = lastCompletedSessions(rt.clock.now(), BACKTEST_SESSIONS)
    const r = buildReport(stepPaperRun(createPaperRun(specHash(st.spec), w.start, { targetTradingDays: BACKTEST_SESSIONS }), st.spec, rt.market, w.end).run)
    expect(a.strategies[3].backtest).toMatchObject({ trades: r.trades, netPnl: r.netPnl, winRate: r.winRate })
    // A mix, as real strategies give: some win, some lose.
    expect(a.strategies.some(s => s.backtest.netPnl > 0)).toBe(true)
    expect(a.strategies.some(s => s.backtest.netPnl < 0)).toBe(true)
    // Another runtime on the same seed gives the same figures.
    const rt2 = await DemoRuntime.create({ settings: { seed: 'nct-demo-1', date: '2026-12-01', speed: 60, dir: `${dir}-2` }, log: () => {}, clockMode: 'manual', env: {} })
    rt2.clock.jumpTo(istTime(DAY, 11 * 60 + 30))
    expect(rt2.strategyStats().strategies.map(s => s.backtest)).toEqual(a.strategies.map(s => s.backtest))
    rt.stop()
    rt2.stop()
    await rm(`${dir}-2`, { recursive: true, force: true })
  })

  it('today follows the replay clock: the sparkline grows through the session and the last price is the simulated quote', async () => {
    const rt = await make()
    rt.clock.jumpTo(istTime(DAY, 9 * 60 + 40))
    const early = rt.strategyStats().strategies[0].today
    rt.clock.jumpTo(istTime(DAY, 14 * 60))
    const late = rt.strategyStats().strategies[0].today
    expect(early.open && late.open).toBe(true)
    expect(early.spark.length).toBeLessThan(late.spark.length)
    expect(late.spark.length).toBeLessThanOrEqual(60)
    expect(late.last).toBe(rt.market.getQuote(DEMO_STRATEGIES[0].spec.action.symbol, rt.clock.now()))
    expect(late.prevClose).toBeGreaterThan(0)
    rt.stop()
  })

  it('before the open it shows the previous session, with that session\'s change (not 0%)', async () => {
    const rt = await make()
    const t = rt.strategyStats().strategies[3].today // 09:14 on the first day
    expect(t.open).toBe(false)
    expect(t.spark.length).toBe(60)
    expect(t.changePct).not.toBe(0)
    rt.stop()
  })

  it('downsample keeps the first and last points', () => {
    const xs = Array.from({ length: 375 }, (_, i) => i)
    const d = downsample(xs, 60)
    expect(d).toHaveLength(60)
    expect(d[0]).toBe(0)
    expect(d.at(-1)).toBe(374)
    expect(downsample([1, 2, 3], 60)).toEqual([1, 2, 3])
  })
})

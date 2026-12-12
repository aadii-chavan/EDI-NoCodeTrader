import { describe, expect, it } from 'vitest'
import type { DemoStatsAnswer, DemoStrategyStats } from './api'
import { demoCard, demoSummary, sparkPoints } from './demoStats'

const stat = (o: Partial<DemoStrategyStats['backtest']> = {}, t: Partial<DemoStrategyStats['today']> = {}): DemoStrategyStats => ({
  id: 'demo-x', symbol: 'WIPRO',
  backtest: { sessions: 10, from: 0, to: 1, trades: 20, winRate: 0.35, netPnl: -14105.36, maxDrawdown: 15210.4, signals: 22, ...o },
  today: { dateKey: '2026-12-01', open: true, last: 196.95, prevClose: 196.75, changePct: 0.1, spark: [196.5, 197, 196.95], at: 0, ...t },
})

describe('demo strategy cards', () => {
  it('shows the backtest, labelled as simulated, and today\'s price', () => {
    const c = demoCard(stat())
    expect(c.pnl).toBe('−₹14,105')
    expect(c.down).toBe(true)
    expect(c.pnlLabel).toBe('Backtest · last 10 sessions')
    expect(c.detail).toBe('20 trades · 35% wins · max drawdown ₹15,210')
    expect(c.quote).toBe('₹196.95')
    expect(c.change).toBe('+0.10% today')
    expect(c.changeUp).toBe(true)
    expect(c.live).toBe(true)
    expect(c.sparkLabel).toBe('WIPRO today')
    // Plain labels: never a live or real claim, and no demo/simulated wording.
    for (const x of [c.pnlLabel, c.sparkLabel, c.detail, c.change]) expect(x).not.toMatch(/live|real|demo|simulated/i)
    expect(c.spark.split(' ')).toHaveLength(3)
  })

  it('a strategy with no signal says so; a closed market is not live', () => {
    const c = demoCard(stat({ trades: 0, winRate: 0, netPnl: 0, maxDrawdown: 0 }, { open: false, changePct: -0.42 }))
    expect(c.detail).toBe('No signal in 10 sessions')
    expect(c.pnl).toBe('₹0')
    expect(c.up || c.down).toBe(false)
    expect(c.live).toBe(false)
    expect(c.change).toBe('−0.42% today')
  })

  it('sparkPoints fits the closes into 120 × 40', () => {
    expect(sparkPoints([1])).toBe('')
    expect(sparkPoints([1, 2])).toBe('0.0,36.0 120.0,4.0')
  })

  it('the summary adds the backtests up, with plain labels', () => {
    const a: DemoStatsAnswer = { at: 0, sessions: 10, strategies: [stat(), stat({ trades: 9, winRate: 5 / 9, netPnl: 7287.64 }), stat({ trades: 0, winRate: 0, netPnl: 0 })] }
    const s = demoSummary(a)
    expect(s.map(x => x.value)).toEqual(['−₹6,818', '29', '41%', '1 of 3'])
    expect(s.every(x => !/live|real|demo|simulated/i.test(x.label))).toBe(true)
  })
})

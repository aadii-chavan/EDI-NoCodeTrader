import { describe, expect, it } from 'vitest'
import { priceBar, stageSteps } from './liveHero'
import type { LiveRun } from '../server/api'

const run = (status: LiveRun['status'], over: Partial<LiveRun> = {}) => ({
  status, entryMode: 'condition' as const, position: { qty: 0, entryPrice: null, entryAt: null }, entry: null, exits: [], ...over,
}) as Pick<LiveRun, 'status' | 'entryMode' | 'position' | 'entry' | 'exits'>
const states = (r: ReturnType<typeof run>) => stageSteps(r).map(s => s.state)
const entry = { orderId: 'o1' } as unknown as LiveRun['entry']

describe('stageSteps', () => {
  it('walks Armed, Entry, Holding, Exit, Closed', () => {
    expect(states(run('armed'))).toEqual(['current', 'todo', 'todo', 'todo', 'todo'])
    expect(states(run('entering', { entry }))).toEqual(['done', 'current', 'todo', 'todo', 'todo'])
    expect(states(run('holding', { entry }))).toEqual(['done', 'done', 'current', 'todo', 'todo'])
    expect(states(run('exiting', { entry }))).toEqual(['done', 'done', 'done', 'current', 'todo'])
    expect(states(run('closed', { entry }))).toEqual(['done', 'done', 'done', 'done', 'done'])
  })
  it('immediate runs skip Armed', () => {
    expect(states(run('holding', { entryMode: 'immediate', entry }))).toEqual(['skipped', 'done', 'current', 'todo', 'todo'])
    expect(states(run('holding', { entryMode: undefined, entry }))[0]).toBe('skipped')
  })
  it('marks where a run ended early or needs attention', () => {
    expect(states(run('no_signal'))).toEqual(['ended', 'todo', 'todo', 'todo', 'todo'])
    expect(states(run('stopped'))).toEqual(['ended', 'todo', 'todo', 'todo', 'todo'])
    expect(states(run('entry_not_filled', { entry }))).toEqual(['done', 'ended', 'todo', 'todo', 'todo'])
    expect(states(run('needs_attention', { entry, position: { qty: 1, entryPrice: 100, entryAt: 1 } }))).toEqual(['done', 'done', 'attention', 'todo', 'todo'])
  })
})

describe('priceBar', () => {
  const r = (stopPrice: number | null, targetPrice: number | null, lastPrice: number | null, entryPrice: number | null = 100) =>
    ({ stopPrice, targetPrice, lastPrice, position: { qty: 1, entryPrice, entryAt: 1 } })
  it('places the price and the fill between stop and target', () => {
    expect(priceBar(r(95, 110, 101))).toEqual({ stop: 95, target: 110, price: 101, pricePos: 0.4, entryPos: 1 / 3, beyond: null })
  })
  it('clamps beyond either end and says which', () => {
    expect(priceBar(r(95, 110, 90))).toMatchObject({ pricePos: 0, beyond: 'stop' })
    expect(priceBar(r(95, 110, 111))).toMatchObject({ pricePos: 1, beyond: 'target' })
  })
  it('needs a stop, a target and a price', () => {
    expect(priceBar(r(null, 110, 100))).toBeNull()
    expect(priceBar(r(95, null, 100))).toBeNull()
    expect(priceBar(r(95, 110, null))).toBeNull()
    expect(priceBar(r(95, 110, 100, null))).toMatchObject({ entryPos: null })
  })
})

import { describe, expect, it } from 'vitest'
import type { ApiFailure, LiveRun, RunInfo } from './api'
import {
  demoFollow, liveStoppable,
  LIVE_IDLE, MAX_POLL_FAILURES, RUN_IDLE, livePoll, livePollsAgain, needsAttention, runPoll, runPollText, runPollsAgain,
} from './poll'
import type { LivePoll, RunPoll } from './poll'

const ok = <T,>(data: T) => ({ ok: true as const, status: 200, data })
const fail = (status: number, kind: ApiFailure['kind'] = 'http', body: Record<string, unknown> | null = null): ApiFailure =>
  ({ ok: false, kind, status, error: 'e', message: `failed ${status}`, body })
const info = (status: RunInfo['status'], over: Partial<RunInfo> = {}): RunInfo => ({
  id: 'r1', status, createdAt: 1, startedAt: null, finishedAt: null, specHash: 'h', error: null, summary: null, ...over,
})
const summary = { runStatus: 'complete', window: { start: 1, end: 2, sessions: [] }, report: {} as never, lastClose: null, trades: 0, events: 0 }

describe('paper run on real data polling', () => {
  it('starts, polls through queued and running, and completes', () => {
    let s: RunPoll = runPoll(RUN_IDLE, { type: 'start' })
    expect(s.phase).toBe('starting')
    expect(runPoll(s, { type: 'start' })).toBe(s) // a double click doesn't restart
    s = runPoll(s, { type: 'started', result: ok({ id: 'r1' }) })
    expect(s).toMatchObject({ phase: 'polling', id: 'r1' })
    expect(runPollsAgain(s)).toBe(true)
    s = runPoll(s, { type: 'polled', result: ok(info('queued')) })
    expect(runPollText(s)).toMatch(/Queued/)
    s = runPoll(s, { type: 'polled', result: ok(info('running')) })
    expect(runPollText(s)).toMatch(/real market data/)
    s = runPoll(s, { type: 'polled', result: ok(info('complete', { summary })) })
    expect(s).toMatchObject({ phase: 'complete', id: 'r1' })
    expect(runPollsAgain(s)).toBe(false)
  })

  it('a refused start, a failed run, and a 404 end it', () => {
    const starting = runPoll(RUN_IDLE, { type: 'start' })
    expect(runPoll(starting, { type: 'started', result: fail(400) })).toEqual({ phase: 'failed', id: null, message: 'failed 400' })
    const polling = runPoll(starting, { type: 'started', result: ok({ id: 'r1' }) })
    expect(runPoll(polling, { type: 'polled', result: ok(info('failed', { error: 'no data' })) })).toEqual({ phase: 'failed', id: 'r1', message: 'no data' })
    expect(runPoll(polling, { type: 'polled', result: fail(404) }).phase).toBe('failed')
  })

  it('keeps polling through short outages, then gives up', () => {
    let s = runPoll(runPoll(RUN_IDLE, { type: 'start' }), { type: 'started', result: ok({ id: 'r1' }) })
    for (let i = 1; i < MAX_POLL_FAILURES; i++) {
      s = runPoll(s, { type: 'polled', result: fail(502, 'offline') })
      expect(s).toMatchObject({ phase: 'polling', failures: i })
    }
    expect(runPollText(s)).toMatch(/Retrying/)
    expect(runPoll(s, { type: 'polled', result: ok(info('running')) })).toMatchObject({ phase: 'polling', failures: 0, note: null })
    s = runPoll(s, { type: 'polled', result: fail(502, 'offline') })
    expect(s).toMatchObject({ phase: 'failed', message: expect.stringMatching(/Lost touch/) })
  })

  it('ignores stray results', () => {
    expect(runPoll(RUN_IDLE, { type: 'polled', result: ok(info('complete', { summary })) })).toBe(RUN_IDLE)
    expect(runPoll(RUN_IDLE, { type: 'started', result: ok({ id: 'x' }) })).toBe(RUN_IDLE)
  })
})

const live = (status: LiveRun['status'], over: Partial<LiveRun> = {}): LiveRun => ({
  id: 'lr1', createdAt: 1, updatedAt: 1, symbol: 'WIPRO', target: 'live', mode: 'DRY', label: 'LIVE DATA', status, message: null,
  position: { qty: 0, entryPrice: null, entryAt: null }, targetPrice: null, stopPrice: null, lastPrice: null, lastPriceAt: null,
  entry: null, exits: [], exitReason: null, exitPrice: null, stopRequested: false, history: [], ...over,
})

describe('live run polling', () => {
  it('starts, polls every stage, and stops polling when it ends', () => {
    let s: LivePoll = livePoll(LIVE_IDLE, { type: 'request', busy: 'start' })
    expect(s.busy).toBe('start')
    expect(livePoll(s, { type: 'request', busy: 'stop' })).toBe(s) // one action at a time
    s = livePoll(s, { type: 'started', result: ok({ id: 'lr1' }) })
    expect(s).toEqual({ ...LIVE_IDLE, id: 'lr1' })
    expect(livePollsAgain(s)).toBe(true)
    for (const st of ['entering', 'holding', 'exiting'] as const) {
      s = livePoll(s, { type: 'polled', result: ok(live(st)) })
      expect(livePollsAgain(s)).toBe(true)
    }
    s = livePoll(s, { type: 'polled', result: ok(live('closed', { exitReason: 'target' })) })
    expect(s.run?.exitReason).toBe('target')
    expect(livePollsAgain(s)).toBe(false)
  })

  it('a 409 follows the blocking run so its banner can be acknowledged', () => {
    const s = livePoll(livePoll(LIVE_IDLE, { type: 'request', busy: 'start' }), {
      type: 'started', result: fail(409, 'http', { error: 'live_run_needs_attention', id: 'lr0' }),
    })
    expect(s).toMatchObject({ id: 'lr0', busy: null, error: 'failed 409' })
    expect(livePollsAgain(s)).toBe(true)
    const loaded = livePoll(s, { type: 'polled', result: ok(live('needs_attention', { id: 'lr0', message: 'Close it in the Dhan app.' })) })
    expect(needsAttention(loaded)).toBe(true)
    expect(livePollsAgain(loaded)).toBe(false)
  })

  it('stop and acknowledge update the run; errors are shown and polling survives outages', () => {
    let s: LivePoll = { ...LIVE_IDLE, id: 'lr1', run: live('needs_attention') }
    s = livePoll(s, { type: 'request', busy: 'ack' })
    s = livePoll(s, { type: 'acted', result: ok(live('acknowledged')) })
    expect(s).toMatchObject({ busy: null, run: { status: 'acknowledged' } })
    expect(needsAttention(s)).toBe(false)

    let h: LivePoll = { ...LIVE_IDLE, id: 'lr1', run: live('holding') }
    h = livePoll(h, { type: 'polled', result: fail(502, 'offline') })
    expect(h).toMatchObject({ failures: 1, error: expect.stringMatching(/Could not refresh/), run: { status: 'holding' } })
    expect(livePollsAgain(h)).toBe(true)
    h = livePoll(livePoll(h, { type: 'request', busy: 'stop' }), { type: 'acted', result: fail(409) })
    expect(h).toMatchObject({ busy: null, error: 'failed 409' })
    expect(livePoll(h, { type: 'polled', result: ok(live('holding', { id: 'other' })) })).toBe(h)
    expect(livePoll(h, { type: 'polled', result: fail(404) })).toMatchObject({ id: null, run: null })
  })
})

describe('liveStoppable', () => {
  it('offers Stop while armed, entering or holding only', () => {
    expect((['armed', 'entering', 'holding', 'exiting', 'closed', 'no_signal', 'needs_attention'] as const).filter(liveStoppable)).toEqual(['armed', 'entering', 'holding'])
  })
})

describe('demoFollow (DEMO_MODE: the Live Monitor follows the newest server run)', () => {
  it('follows a newer run, keeps the current one otherwise', () => {
    const runs = [{ id: 'lr2', createdAt: 200 }, { id: 'lr1', createdAt: 100 }]
    expect(demoFollow(runs, { id: null, createdAt: null })).toBe('lr2')
    expect(demoFollow(runs, { id: 'lr1', createdAt: 100 })).toBe('lr2')
    expect(demoFollow(runs, { id: 'lr2', createdAt: 200 })).toBeNull()
    expect(demoFollow(runs, { id: 'lr3', createdAt: 300 })).toBeNull()
    expect(demoFollow([], { id: null, createdAt: null })).toBeNull()
  })
})

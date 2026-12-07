import { describe, expect, it } from 'vitest'
import { INSTRUMENTS } from '../data/instruments'
import { FixtureFeed } from '../engine/feed'
import { MAX_RUN_EVENTS, capEvents, createPaperRun } from '../engine/paper'
import type { PaperEvent, PaperRun } from '../engine/types'
import {
  CSV_COLUMNS, EMPTY_LEDGER, GENESIS, UNCHAINED, appendToLedger, collectDrafts, ledgerCsv, verifyChain,
} from './ledger'
import { loadLedger, saveLedger } from './ledgerStore'
import type { LedgerState } from './ledger'
import { transition } from './lifecycle'
import { createStrategy } from './strategy'
import type { Strategy } from './strategy'
import { ledgerBackupKey, ledgerKey, strategiesKey } from './strategyStore'
import { completedPaperRun } from './userData'

const mem = () => {
  const m = new Map<string, string>()
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  }
}
const feed = new FixtureFeed(INSTRUMENTS)
const T = Date.parse('2026-09-14T04:30:00Z') // 10:00 IST Monday
const ctx = (now: number) => ({ now, instruments: INSTRUMENTS, newAlgoId: () => 'NCT-7777-AB', feed })

let n = 0
const ev = (run: PaperRun, kind: PaperEvent['kind'], title: string, extra: Partial<PaperEvent> = {}): PaperRun => {
  const at = T + n++ * 60_000
  const e: PaperEvent = { id: `${at}-${run.seq}`, at, kind, title, detail: 'Detail.', ...extra }
  return { ...run, seq: run.seq + 1, events: run.events.concat(e) }
}
const withPaper = (st: Strategy, run: PaperRun): Strategy => ({ ...st, status: 'paper_running', paper: run })

/** Drafts from prev → next, appended. */
async function step(led: LedgerState, prev: Strategy[] | null, next: Strategy[]) {
  const { drafts, cursors } = collectDrafts(prev, next, led.cursors)
  return appendToLedger(led, drafts, cursors)
}

describe('ledger: decisions only, coalesced', () => {
  it('logs signals, fills and exits but not scans, and coalesces repeated rejections', async () => {
    const st = createStrategy({ id: 'A', now: T })
    let run = createPaperRun('h', T)
    run = ev(run, 'scan', 'Checked')
    run = ev(run, 'signal', 'Entry signal on RELIANCE')
    run = ev(run, 'reject', 'Rejected — risk ceiling', { reason: 'risk_ceiling' })
    run = ev(run, 'scan', 'Checked')
    run = ev(run, 'signal', 'Entry signal on RELIANCE')
    run = ev(run, 'reject', 'Rejected — risk ceiling', { reason: 'risk_ceiling' })
    run = ev(run, 'signal', 'Entry signal on RELIANCE')
    run = ev(run, 'reject', 'Rejected — risk ceiling', { reason: 'risk_ceiling' })
    run = ev(run, 'signal', 'Entry signal on RELIANCE')
    run = ev(run, 'fill', 'Simulated BUY filled — 5 × RELIANCE', { qty: 5, price: 2500 })
    run = ev(run, 'exit', 'Take-profit hit', { reason: 'take-profit', qty: 5, price: 2550 })
    run = ev(run, 'signal', 'Entry signal on RELIANCE')
    run = ev(run, 'reject', 'Rejected — risk ceiling', { reason: 'risk_ceiling' })
    const led = await step(EMPTY_LEDGER, null, [withPaper(st, run)])
    expect(led.entries.map(e => e.type)).toEqual(['signal', 'rejection', 'signal', 'fill', 'exit', 'signal', 'rejection'])
    expect(led.entries[3]).toMatchObject({ qty: 5, price: 2500, mode: 'paper', strategyId: 'A', seq: 4 })
    // Nothing new: nothing appended.
    const again = await step(led, [withPaper(st, run)], [withPaper(st, run)])
    expect(again.entries).toHaveLength(7)
  })
})

describe('ledger: the hash chain', () => {
  const build = async () => {
    const st = createStrategy({ id: 'A', now: T })
    let run = createPaperRun('h', T)
    run = ev(run, 'signal', 'Entry signal')
    run = ev(run, 'fill', 'Filled', { qty: 3, price: 100 })
    run = ev(run, 'exit', 'Stop-loss hit', { reason: 'stop-loss', qty: 3, price: 99 })
    return step(EMPTY_LEDGER, null, [withPaper(st, run)])
  }

  it('chains each entry to the last and verifies', async () => {
    const led = await build()
    expect(led.entries[0].prevHash).toBe(GENESIS)
    expect(led.entries[1].prevHash).toBe(led.entries[0].hash)
    expect(led.entries[0].hash).toMatch(/^[0-9a-f]{64}$/)
    expect(await verifyChain(led.entries)).toEqual({ state: 'verified' })
  })

  it('detects an edited, removed or reordered entry and names the first broken seq', async () => {
    const { entries } = await build()
    expect(await verifyChain(entries.map(e => (e.seq === 2 ? { ...e, qty: 300 } : e)))).toEqual({ state: 'broken', at: 2 })
    expect(await verifyChain([entries[0], entries[2]])).toEqual({ state: 'broken', at: 2 })
    expect(await verifyChain([entries[1], entries[0], entries[2]])).toEqual({ state: 'broken', at: 1 })
    // Re-hashing an edited entry still breaks the next link.
    const forged = await appendToLedger({ entries: [entries[0]], cursors: {} }, [{ ...entries[1], reason: 'Forged.' }], {})
    expect(await verifyChain([...forged.entries, entries[2]])).toEqual({ state: 'broken', at: 3 })
  })

  it('marks entries unchained without crypto.subtle, and says so', async () => {
    const led = await appendToLedger(EMPTY_LEDGER, [{
      ts: T, mode: 'paper', strategyId: 'A', strategyName: 'A', type: 'signal', symbol: 'X', qty: null, price: null, reason: 'r',
    }], {}, null)
    expect(led.entries[0].hash).toBe(UNCHAINED)
    expect(await verifyChain(led.entries)).toEqual({ state: 'unchained' })
  })
})

describe('ledger: storage and lifecycle', () => {
  it('survives stop, edit, re-activation and restart, apart from the strategy objects', async () => {
    const storage = mem()
    const s0 = createStrategy({ id: 'S', now: T })
    const done: Strategy = { ...s0, status: 'paper_complete', paper: completedPaperRun(s0.spec, T - 86_400_000, feed) }
    let led = await step(EMPTY_LEDGER, null, [done])
    const fromPaper = led.entries.length
    expect(fromPaper).toBeGreaterThan(0)
    const live = transition(done, { type: 'activate' }, ctx(T)).strategy
    led = await step(led, [done], [live])
    expect(led.entries.at(-1)).toMatchObject({ type: 'activation', mode: 'live' })
    const paused = transition(live, { type: 'pause' }, ctx(T + 60_000)).strategy
    led = await step(led, [live], [paused])
    const resumed0 = transition(paused, { type: 'resume' }, ctx(T + 120_000)).strategy
    led = await step(led, [paused], [resumed0])
    const edited = transition(resumed0, { type: 'edit' }, ctx(T + 180_000)).strategy
    led = await step(led, [resumed0], [edited])
    expect(led.entries.slice(fromPaper).map(e => e.type)).toEqual(['activation', 'pause', 'resume', 'edit'])
    expect(saveLedger('s@x.com', led, storage)).toBe(true)
    // Deleting the strategy (or all strategies) leaves the ledger alone.
    storage.setItem(strategiesKey('s@x.com'), JSON.stringify({ version: 1, strategies: [] }))
    const back = loadLedger('S@X.com ', storage)
    expect(back.entries).toEqual(led.entries)
    expect(await verifyChain(back.entries)).toEqual({ state: 'verified' })
    // Restart: the stored cursors stop the same decisions being logged twice.
    const resumed = await step(back, null, [edited])
    expect(resumed.entries).toHaveLength(led.entries.length)
  })

  it('backs up an unreadable ledger and starts a new chain', () => {
    const storage = mem()
    storage.setItem(ledgerKey('a@x.com'), '{oops')
    const led = loadLedger('a@x.com', storage)
    expect(led).toMatchObject({ entries: [], recovered: true })
    expect(storage.getItem(ledgerBackupKey('a@x.com'))).toBe('{oops')
  })

  it('reports a refused write', () => {
    const full = { ...mem(), setItem: () => { throw new Error('quota') } }
    expect(saveLedger('a@x.com', EMPTY_LEDGER, full)).toBe(false)
  })
})

describe('ledger CSV', () => {
  it('has mode, seq and hash columns and escapes text', async () => {
    const led = await appendToLedger(EMPTY_LEDGER, [{
      ts: Date.UTC(2026, 8, 14, 4, 30), mode: 'live', strategyId: 'A', strategyName: 'My "best", one', type: 'fill',
      symbol: 'TCS', qty: 7, price: 3500.5, reason: 'Filled. Line one',
    }], {})
    const [head, row] = ledgerCsv(led.entries).trim().split('\n')
    expect(head.split(',')).toEqual([...CSV_COLUMNS])
    expect(head).toContain('mode')
    expect(head).toContain('seq')
    expect(head).toContain('hash')
    expect(row.startsWith('1,2026-09-14T04:30:00.000Z,live,A,"My ""best"", one",TCS,fill,7,3500.5,Filled. Line one,SIM-1,')).toBe(true)
    expect(row.endsWith(led.entries[0].hash)).toBe(true)
  })
})

describe('run event cap', () => {
  it('keeps at most MAX_RUN_EVENTS, dropping the oldest scans first', () => {
    let run = createPaperRun('h', T)
    run = ev(run, 'fill', 'first fill')
    for (let i = 0; i < MAX_RUN_EVENTS + 10; i++) run = ev(run, 'scan', `scan ${i}`)
    capEvents(run)
    expect(run.events).toHaveLength(MAX_RUN_EVENTS)
    expect(run.events[0].title).toBe('first fill')
    expect(run.events[1].title).toBe('scan 11')
  })
})

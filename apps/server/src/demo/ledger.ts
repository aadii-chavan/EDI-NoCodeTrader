/**
 * The demo server's audit ledger: core's append-only, SHA-256 hash-chained
 * ledger (appendToLedger / verifyChain, unchanged), kept on the server and
 * fed by what live runs and the order path actually do. Nothing here is
 * pre-written: an entry exists only because a run on the replay clock
 * reached that point.
 *
 * Entries come from structural changes between two saves of a live run
 * (a new run, a signal, an entry fill, an exit fill, an end state, a
 * needs_attention, an acknowledgement), and from an order placed directly
 * through POST /orders that the guards rejected. Every entry is marked as
 * the demo's: the strategy name starts "DEMO" and the reason says the
 * broker is simulated.
 *
 * The chain is written to <demo dir>/ledger.json after every append.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { appendToLedger, specHash, verifyChain } from '@nct/core'
import type { ChainStatus, LedgerDraft, LedgerEntry, LedgerType } from '@nct/core'
import type { LiveRunStore } from '../live/service'
import type { LiveRun } from '../live/types'
import type { OrderRecord, OrderStore } from '../orders/store'
import { DEMO_STRATEGIES } from './strategies'

export const DEMO_TAG = '[DEMO · simulated broker]'

export class ServerLedger {
  private entries: LedgerEntry[]
  private queue: Promise<unknown> = Promise.resolve()
  private readonly file: string | null

  constructor(file?: string) {
    this.file = file ?? null
    this.entries = this.load()
  }

  private load(): LedgerEntry[] {
    if (!this.file) return []
    try {
      const v = JSON.parse(readFileSync(this.file, 'utf8')) as { entries?: LedgerEntry[] }
      return Array.isArray(v.entries) ? v.entries : []
    } catch {
      return []
    }
  }

  private save(): void {
    if (!this.file) return
    mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = `${this.file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, entries: this.entries }))
    renameSync(tmp, this.file)
  }

  /** Appends in order (hashing is async, so appends are queued). */
  append(drafts: LedgerDraft[]): Promise<void> {
    if (!drafts.length) return this.queue.then(() => undefined)
    const next = this.queue.then(async () => {
      const state = await appendToLedger({ entries: this.entries, cursors: {} }, drafts, {})
      this.entries = state.entries
      this.save()
    })
    this.queue = next.catch(() => undefined)
    return next
  }

  /** Every entry, oldest first, and the chain re-verified from the genesis hash. */
  async view(): Promise<{ entries: LedgerEntry[]; status: ChainStatus }> {
    await this.queue
    return { entries: this.entries.slice(), status: await verifyChain(this.entries) }
  }

  get size(): number {
    return this.entries.length
  }
}

/** The sample strategy a run's spec came from, by spec hash, for a readable name. */
const NAMES = new Map(DEMO_STRATEGIES.map(s => [specHash(s.spec), s.name]))
const nameOf = (run: LiveRun) => NAMES.get(run.specHash) ?? `DEMO · ${run.symbol} ${run.entryMode === 'immediate' ? 'enter-now run' : 'live run'}`
const inr = (p: number | null | undefined) => (p === null || p === undefined ? '—' : `₹${Math.round(p * 100) / 100}`)

/**
 * The ledger entries for one save of a live run, given the previous save
 * (null for a new run). Pure. Reasons are "<what happened>. <why>".
 */
export function runDrafts(prev: LiveRun | null, next: LiveRun): LedgerDraft[] {
  const out: LedgerDraft[] = []
  const base = {
    ts: next.updatedAt, mode: next.mode === 'REAL' ? 'live' as const : 'paper' as const,
    strategyId: `demo-run:${next.id}`, strategyName: nameOf(next), symbol: next.symbol,
  }
  const add = (type: LedgerType, reason: string, qty: number | null = null, price: number | null = null) =>
    out.push({ ...base, type, qty, price, reason: `${reason} ${DEMO_TAG}` })
  const where = `${next.mode === 'REAL' ? 'orders to the simulated broker' : 'dry run, fills simulated by the runner'}`

  if (!prev) {
    add('activation', `Live run ${next.id} started (${next.label}, ${where}). ${next.entryMode === 'immediate' ? 'Immediate entry: buys 1 share now.' : 'Armed: buys 1 share when the strategy\'s conditions match on completed bars.'}`)
  }
  const was = prev?.status ?? null
  if (was === 'armed' && next.status === 'entering') {
    const last = next.checks?.at(-1)
    add('signal', `Conditions matched on the ${last?.conditions[0]?.timeframe ?? ''} bar. ${last ? last.conditions.map(c => c.text).join(' ') : 'Entry follows.'}`.replace(' on the  bar', ''))
  }
  if (prev && prev.entry?.fillPrice == null && next.entry?.fillPrice != null) {
    add('fill', `Bought 1 ${next.symbol} at ${inr(next.entry.fillPrice)}. Entry BUY LIMIT ${inr(next.entry.limit)} (${next.entry.correlationId}) filled; target ${inr(next.targetPrice)}, stop ${inr(next.stopPrice)}.`, 1, next.entry.fillPrice)
  }
  if (prev && prev.exitPrice === null && next.exitPrice !== null) {
    const entry = next.position.entryPrice ?? next.exitPrice
    const pnl = Math.round((next.exitPrice - entry) * 100) / 100
    const reason = next.exitReason ?? 'exit'
    add(reason === 'manual_stop' ? 'manual_exit' : 'exit',
      `Sold 1 ${next.symbol} at ${inr(next.exitPrice)} (${reason === 'manual_stop' ? 'manual stop' : reason}). Bought at ${inr(entry)}: ${pnl >= 0 ? '+' : '−'}₹${Math.abs(pnl)} before costs.`, 1, next.exitPrice)
  }
  if (was !== next.status) {
    const msg = next.message ?? ''
    switch (next.status) {
      case 'entry_rejected': add('rejection', `Entry rejected. ${msg}`); break
      case 'entry_not_filled': add('rejection', `Entry not filled. ${msg}`); break
      case 'no_signal': add('pause', `Run ended without a signal. ${msg}`); break
      case 'stopped': add('pause', `Run stopped before any position. ${msg}`); break
      case 'needs_attention': add('pause', `Run halted: needs attention. ${msg}`); break
      case 'acknowledged': add('resume', `Needs-attention acknowledged. ${next.history.at(-1)?.event ?? ''}`); break
      default: break
    }
  }
  return out
}

/** A LiveRunStore that also writes each save's ledger entries. */
export class LedgeredLiveRunStore implements LiveRunStore {
  private readonly inner: LiveRunStore
  private readonly ledger: ServerLedger

  constructor(inner: LiveRunStore, ledger: ServerLedger) {
    this.inner = inner
    this.ledger = ledger
  }

  get(id: string) {
    return this.inner.get(id)
  }

  list() {
    return this.inner.list()
  }

  async put(run: LiveRun): Promise<void> {
    const prev = await this.inner.get(run.id)
    await this.inner.put(run)
    await this.ledger.append(runDrafts(prev, run))
  }
}

/** Orders a live run makes are logged through the run; these are the others (POST /orders). */
const RUN_ORDER = /^lr[0-9a-z]+-(e|x)\d+$/

/** An OrderStore that logs a guard rejection of a directly placed order. */
export class LedgeredOrderStore implements OrderStore {
  private readonly inner: OrderStore
  private readonly ledger: ServerLedger

  constructor(inner: OrderStore, ledger: ServerLedger) {
    this.inner = inner
    this.ledger = ledger
  }

  get(id: string) {
    return this.inner.get(id)
  }

  async put(r: OrderRecord): Promise<void> {
    const prev = await this.inner.get(r.id)
    await this.inner.put(r)
    if (prev || r.outcome !== 'rejected' || RUN_ORDER.test(r.id)) return
    await this.ledger.append([{
      ts: r.updatedAt, mode: 'live', strategyId: `demo-order:${r.id}`, strategyName: 'DEMO · manual order', type: 'rejection',
      symbol: r.intent.symbol, qty: r.intent.quantity, price: r.intent.price,
      reason: `Order ${r.id} (${r.intent.side} ${r.intent.quantity} @ ₹${r.intent.price}) blocked by the guards, nothing sent. ${r.reasons.map(x => `${x.guard}: ${x.message}`).join(' ')} ${DEMO_TAG}`,
    }])
  }
}

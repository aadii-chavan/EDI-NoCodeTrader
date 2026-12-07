/**
 * The audit ledger: an append-only, hash-chained record of decisions, one
 * per user (nct.ledger:<email>), kept apart from strategy objects. Stopping,
 * editing, re-activating or removing a strategy never touches it.
 *
 * Each entry's hash is SHA-256 over the canonical JSON of the entry (which
 * includes the previous entry's hash), so changing, inserting or removing an
 * entry breaks the chain from that point and verifyChain reports where.
 * Truncating the newest entries can't be detected without a server copy:
 * this is tamper-evident storage in one browser, not permanent retention.
 *
 * Only decisions are logged (signals, rejections, fills, exits, gaps, paper
 * start/stop/complete, activations, pauses), never scans. A rejection that
 * repeats the previous one (same reason, no fill or exit or new session in
 * between) is coalesced away together with its signal.
 *
 * Hashing uses crypto.subtle (async), so appends happen in the app layer.
 * Without crypto.subtle, entries are stored with hash "unchained".
 */
import { canonical } from './conditions'
import type { PaperEvent, PaperRun } from '../engine/types'
import { displayName } from './strategy'
import type { Strategy } from './strategy'
import { ledgerBackupKey, ledgerKey, storageOf } from './strategyStore'
import type { StorageLike } from './strategyStore'

export type LedgerType =
  | 'signal' | 'rejection' | 'fill' | 'exit' | 'manual_exit' | 'gap_exit' | 'gap'
  | 'paper_start' | 'paper_stop' | 'paper_complete' | 'activation' | 'pause' | 'resume' | 'edit'

export type LedgerEntry = {
  seq: number
  ts: number
  mode: 'paper' | 'live'
  strategyId: string
  strategyName: string
  type: LedgerType
  symbol: string
  qty: number | null
  price: number | null
  /** "<what happened>. <why>" in plain English. */
  reason: string
  prevHash: string
  /** SHA-256 hex, or "unchained" when crypto.subtle was unavailable. */
  hash: string
}

export type LedgerDraft = Omit<LedgerEntry, 'seq' | 'prevHash' | 'hash'>

/** Per run (strategy id | mode | start time): the next event seq to read, and the last logged rejection. */
export type RunCursor = { next: number; lastReject: string | null }
export type LedgerState = {
  entries: LedgerEntry[]
  cursors: Record<string, RunCursor>
  /** The stored ledger couldn't be read; it was copied to the backup key and a new chain started. */
  recovered?: boolean
}

export const GENESIS = '0'.repeat(64)
export const UNCHAINED = 'unchained'
export const LEDGER_VERSION = 1
export const EMPTY_LEDGER: LedgerState = { entries: [], cursors: {} }

export const EXECUTED_TYPES: ReadonlySet<LedgerType> = new Set(['fill', 'exit', 'manual_exit', 'gap_exit'])

export const runKey = (st: Strategy, run: PaperRun) => `${st.id}|${run.mode}|${run.startedAt}`
const eventSeq = (e: PaperEvent) => Number(e.id.slice(e.id.lastIndexOf('-') + 1))

/* ── turning strategy changes into drafts (pure) ── */

function runDrafts(st: Strategy, run: PaperRun, c: RunCursor): { drafts: LedgerDraft[]; cursor: RunCursor } {
  const drafts: LedgerDraft[] = []
  let lastReject = c.lastReject
  let signal: LedgerDraft | null = null
  const flush = () => {
    if (signal) drafts.push(signal)
    signal = null
  }
  for (const e of run.events) {
    if (eventSeq(e) < c.next) continue
    const base = {
      ts: e.at, mode: run.mode, strategyId: st.id, strategyName: displayName(st), symbol: st.spec.action.symbol,
      qty: e.qty ?? null, price: e.price ?? null, reason: `${e.title}. ${e.detail}`,
    }
    switch (e.kind) {
      case 'signal':
        flush()
        signal = { ...base, type: 'signal' }
        break
      case 'reject': {
        const code = e.reason ?? 'rejected'
        if (code === lastReject) {
          // Same rejection as last time, nothing changed in between: coalesce it (and its signal).
          signal = null
          break
        }
        flush()
        drafts.push({ ...base, type: 'rejection' })
        lastReject = code
        break
      }
      case 'fill':
        flush()
        drafts.push({ ...base, type: 'fill' })
        lastReject = null
        break
      case 'exit':
        flush()
        drafts.push({ ...base, type: e.reason === 'manual_exit' ? 'manual_exit' : e.reason === 'gap_exit' ? 'gap_exit' : 'exit' })
        lastReject = null
        break
      case 'gap':
        flush()
        drafts.push({ ...base, type: 'gap' })
        break
      case 'complete':
        flush()
        drafts.push({ ...base, type: 'paper_complete' })
        break
      case 'session':
        // A new session logs its first rejection again.
        lastReject = null
        break
      default:
        // scan, validation, sizing, compliance: not decisions
        break
    }
  }
  flush()
  return { drafts, cursor: { next: Math.max(c.next, run.seq), lastReject } }
}

/** A lifecycle entry for a status change, or null. */
function lifecycleDraft(before: Strategy | undefined, st: Strategy): LedgerDraft | null {
  if (!before || before.status === st.status) return null
  const base = {
    ts: st.updatedAt, strategyId: st.id, strategyName: displayName(st), symbol: st.spec.action.symbol, qty: null, price: null,
  }
  const from = before.status
  const to = st.status
  if (from === 'draft' && to === 'paper_running') return { ...base, mode: 'paper', type: 'paper_start', reason: 'Paper run started. Simulated fills, no orders sent.' }
  if (from === 'paper_running' && to === 'draft') return { ...base, mode: 'paper', type: 'paper_stop', reason: 'Paper run stopped by the user. Its decisions stay in this ledger.' }
  if (to === 'live' && from === 'paused') return { ...base, mode: 'live', type: 'resume', reason: 'Strategy resumed. It continues flat from now; the paused period is not caught up.' }
  if (to === 'live' && st.liveSource === 'direct') {
    return { ...base, mode: 'live', type: 'activation', reason: `Strategy went live directly, paper run skipped. Algo-ID ${st.algoId ?? '—'} issued; real orders.` }
  }
  if (to === 'live') return { ...base, mode: 'live', type: 'activation', reason: `Strategy activated. Algo-ID ${st.algoId ?? '—'} issued.` }
  if (from === 'live' && to === 'paused') return { ...base, mode: 'live', type: 'pause', reason: 'Strategy paused. Any open position was closed first.' }
  if ((from === 'live' || from === 'paused') && to === 'draft') return { ...base, mode: 'live', type: 'edit', reason: 'Strategy returned to draft for editing. The live run ended; any open position was closed first.' }
  return null
}

const LEADING: ReadonlySet<LedgerType> = new Set(['activation', 'resume', 'paper_start'])

/**
 * The ledger drafts for a change from `prev` to `next` strategies: lifecycle
 * entries from status changes (none when `prev` is null, i.e. on load) and
 * decision events past each run's cursor. Pure; returns the advanced cursors.
 */
export function collectDrafts(
  prev: Strategy[] | null, next: Strategy[], cursors: Record<string, RunCursor>,
): { drafts: LedgerDraft[]; cursors: Record<string, RunCursor> } {
  const out: LedgerDraft[] = []
  const cur = { ...cursors }
  const prevById = new Map((prev ?? []).map(s => [s.id, s]))
  for (const st of next) {
    const life = prev ? lifecycleDraft(prevById.get(st.id), st) : null
    if (life && LEADING.has(life.type)) out.push(life)
    for (const run of [st.paper, st.live]) {
      if (!run) continue
      const key = runKey(st, run)
      const { drafts, cursor } = runDrafts(st, run, cur[key] ?? { next: 0, lastReject: null })
      out.push(...drafts)
      cur[key] = cursor
    }
    if (life && !LEADING.has(life.type)) out.push(life)
  }
  return { drafts: out, cursors: cur }
}

/* ── hashing (async: crypto.subtle) ── */

type Subtle = Pick<SubtleCrypto, 'digest'>
export const subtleOf = (): Subtle | null => globalThis.crypto?.subtle ?? null

async function sha256Hex(text: string, subtle: Subtle): Promise<string> {
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

const hashBody = (e: Omit<LedgerEntry, 'hash'>) => JSON.stringify(canonical(e))

/** Appends drafts in order, chaining each to the last entry. */
export async function appendToLedger(
  state: LedgerState, drafts: LedgerDraft[], cursors: Record<string, RunCursor>, subtle: Subtle | null = subtleOf(),
): Promise<LedgerState> {
  const entries = state.entries.slice()
  for (const d of drafts) {
    const last = entries.at(-1)
    const e: Omit<LedgerEntry, 'hash'> = {
      seq: (last?.seq ?? 0) + 1, ts: d.ts, mode: d.mode, strategyId: d.strategyId, strategyName: d.strategyName,
      type: d.type, symbol: d.symbol, qty: d.qty, price: d.price, reason: d.reason, prevHash: last ? last.hash : GENESIS,
    }
    entries.push({ ...e, hash: subtle ? await sha256Hex(hashBody(e), subtle) : UNCHAINED })
  }
  return { ...state, entries, cursors }
}

export type ChainStatus =
  | { state: 'verified' }
  | { state: 'broken'; at: number }
  | { state: 'unchained' }

/** Re-computes every hash and link. Reports the first entry that doesn't match. */
export async function verifyChain(entries: LedgerEntry[], subtle: Subtle | null = subtleOf()): Promise<ChainStatus> {
  if (entries.some(e => e?.hash === UNCHAINED)) return { state: 'unchained' }
  if (entries.length && !subtle) return { state: 'unchained' }
  let prev = GENESIS
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    const expectSeq = i + 1
    if (!e || typeof e !== 'object' || e.seq !== expectSeq || e.prevHash !== prev) return { state: 'broken', at: expectSeq }
    const { hash, ...rest } = e
    if (await sha256Hex(hashBody(rest), subtle as Subtle) !== hash) return { state: 'broken', at: expectSeq }
    prev = hash
  }
  return { state: 'verified' }
}

/* ── storage ── */

/**
 * One user's ledger. Entries are returned exactly as stored (verifyChain
 * judges them); an unreadable ledger is copied to the backup key and a new
 * chain starts, flagged `recovered`.
 */
export function loadLedger(email: string, storage?: StorageLike): LedgerState {
  const st = storageOf(storage)
  if (!st) return EMPTY_LEDGER
  try {
    const raw = st.getItem(ledgerKey(email))
    if (raw === null) return EMPTY_LEDGER
    try {
      const parsed = JSON.parse(raw) as { version?: unknown; entries?: unknown; cursors?: unknown }
      if (parsed && Array.isArray(parsed.entries) && parsed.entries.every(e => typeof e === 'object' && e !== null)
        && typeof parsed.cursors === 'object' && parsed.cursors !== null) {
        return { entries: parsed.entries as LedgerEntry[], cursors: parsed.cursors as Record<string, RunCursor> }
      }
    } catch {
      // fall through to the backup
    }
    st.setItem(ledgerBackupKey(email), raw)
    return { ...EMPTY_LEDGER, recovered: true }
  } catch {
    return EMPTY_LEDGER
  }
}

/** False when storage refused the write. */
export function saveLedger(email: string, state: LedgerState, storage?: StorageLike): boolean {
  try {
    const st = storageOf(storage)
    if (!st) return false
    st.setItem(ledgerKey(email), JSON.stringify({ version: LEDGER_VERSION, entries: state.entries, cursors: state.cursors }))
    return true
  } catch {
    return false
  }
}

/* ── export ── */

const csvCell = (v: string | number | null) => {
  if (v === null) return ''
  const s = String(v)
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

export const orderRef = (e: Pick<LedgerEntry, 'type' | 'mode' | 'seq'>) =>
  EXECUTED_TYPES.has(e.type) ? `${e.mode === 'paper' ? 'PAPER' : 'SIM'}-${e.seq}` : ''

export const CSV_COLUMNS = [
  'seq', 'timestamp_utc', 'mode', 'strategy_id', 'strategy', 'symbol', 'type', 'qty', 'price', 'reason',
  'order_ref_simulated', 'prev_hash', 'hash',
] as const

/** CSV of ledger entries (mode, seq and hashes included, so the chain can be checked outside the app). */
export function ledgerCsv(entries: LedgerEntry[]): string {
  const rows = entries.map(e => [
    e.seq, new Date(e.ts).toISOString(), e.mode, e.strategyId, e.strategyName, e.symbol, e.type,
    e.qty, e.price, e.reason, orderRef(e), e.prevHash, e.hash,
  ].map(csvCell).join(','))
  return [CSV_COLUMNS.join(','), ...rows].join('\n') + '\n'
}

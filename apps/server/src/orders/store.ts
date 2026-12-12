/**
 * Order records, one JSON file per correlationId under <cacheDir>/orders
 * (atomic writes, see JsonDir). File names are lower-cased, so ids that differ
 * only in case count as the same id: conservative on case-insensitive disks.
 */
import path from 'node:path'
import { JsonDir } from '../jsonDir'
import { CORRELATION_ID } from './types'
import type { GuardFailure } from './guards'
import type { OrderIntent, WouldSend } from './types'

/**
 *   rejected:     a guard (or the kill switch) refused it; nothing was sent
 *   dry_run:      it passed the guards, but the real-send conditions weren't met; nothing was sent
 *   sending:      a real request is in flight (or the process died during it)
 *   sent:         the broker accepted it (brokerOrderId is set)
 *   send_failed:  the broker refused it outright (auth, bad request, rate limit): not placed
 *   send_unknown: no clear answer (timeout, network, 5xx): it may have been placed; check the
 *                 Dhan order book for the correlationId before doing anything else
 */
export type OrderOutcome = 'rejected' | 'dry_run' | 'sending' | 'sent' | 'send_failed' | 'send_unknown'

export type OrderRecord = {
  /** The correlationId. */
  id: string
  intent: OrderIntent
  /** Where a send went or would go (DHAN_ENV): 'sandbox' or 'live'; null if rejected before that was decided. */
  target: 'live' | 'sandbox' | 'demo' | null
  securityId: number | null
  outcome: OrderOutcome
  /** Broker status (PENDING, TRADED, CANCELLED, ...), or REJECTED_BY_GUARD / DRY_RUN / DRY_RUN_CANCELLED / SENDING. */
  status: string
  brokerOrderId: string | null
  /** What the broker reports as filled (quantity and average price), once it reports anything. */
  fill: { qty: number; price: number | null } | null
  reasons: GuardFailure[]
  lastPrice: number | null
  /** The request that was (or would have been) sent, secrets redacted. */
  wouldSend: WouldSend | null
  error: string | null
  createdAt: number
  updatedAt: number
  history: { at: number; event: string }[]
}

export interface OrderStore {
  get(id: string): Promise<OrderRecord | null>
  put(record: OrderRecord): Promise<void>
}

export class JsonFileOrderStore implements OrderStore {
  private readonly files: JsonDir<OrderRecord>
  constructor(cacheDir: string) {
    this.files = new JsonDir(path.join(cacheDir, 'orders'), CORRELATION_ID, k => k.toLowerCase())
  }
  get dir() {
    return this.files.dir
  }
  get(id: string) {
    return this.files.get(id)
  }
  put(record: OrderRecord) {
    return this.files.put(record.id, record)
  }
}

export class MemoryOrderStore implements OrderStore {
  private readonly m = new Map<string, OrderRecord>()
  async get(id: string) {
    const r = this.m.get(id.toLowerCase())
    return r ? structuredClone(r) : null
  }
  async put(record: OrderRecord) {
    this.m.set(record.id.toLowerCase(), structuredClone(record))
  }
}

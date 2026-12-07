/**
 * Where API paper runs are kept. RunStore is the interface; JsonFileRunStore
 * keeps one JSON file per run under <cacheDir>/runs (see JsonDir: atomic
 * writes). No database.
 */
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { PaperReport, StrategySpec } from '@nct/core'
import { JsonDir } from '../jsonDir'
import type { LastClose, RunWindow } from '../paperRun'

export type RunStatus = 'queued' | 'running' | 'complete' | 'failed'

export type RunRecord = {
  id: string
  status: RunStatus
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
  specHash: string
  spec: StrategySpec
  /** Set once the run has finished. */
  result: {
    /** The engine's run status ('complete' once every session in the window was stepped). */
    runStatus: string
    window: RunWindow
    report: PaperReport
    lastClose: LastClose | null
    trades: number
    events: number
  } | null
  /** Why it failed (redacted), when status is 'failed'. */
  error: string | null
}

export interface RunStore {
  get(id: string): Promise<RunRecord | null>
  /** Creates or replaces the record. */
  put(record: RunRecord): Promise<void>
  list(): Promise<RunRecord[]>
}

/** Run ids are UUIDs: anything else is rejected before it can touch the file system. */
export const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const newRunId = (): string => randomUUID()

export class JsonFileRunStore implements RunStore {
  private readonly files: JsonDir<RunRecord>
  constructor(cacheDir: string) {
    this.files = new JsonDir(path.join(cacheDir, 'runs'), RUN_ID)
  }

  get dir(): string {
    return this.files.dir
  }

  get(id: string): Promise<RunRecord | null> {
    return this.files.get(id)
  }

  async put(record: RunRecord): Promise<void> {
    if (!RUN_ID.test(record.id)) throw new Error('Invalid run id.')
    await this.files.put(record.id, record)
  }

  async list(): Promise<RunRecord[]> {
    return (await this.files.list()).sort((a, b) => a.createdAt - b.createdAt)
  }
}

/** In memory, for tests. */
export class MemoryRunStore implements RunStore {
  private readonly runs = new Map<string, RunRecord>()
  async get(id: string) {
    const r = this.runs.get(id)
    return r ? structuredClone(r) : null
  }
  async put(record: RunRecord) {
    this.runs.set(record.id, structuredClone(record))
  }
  async list() {
    return [...this.runs.values()].map(r => structuredClone(r)).sort((a, b) => a.createdAt - b.createdAt)
  }
}

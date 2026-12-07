/**
 * Where API paper runs are kept. RunStore is the interface; JsonFileRunStore
 * keeps one JSON file per run under <cacheDir>/runs, written atomically
 * (write a temp file, then rename over the old one), so a crash never leaves
 * a half-written record. No database.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { PaperReport, StrategySpec } from '@nct/core'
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
  readonly dir: string
  constructor(cacheDir: string) {
    this.dir = path.join(cacheDir, 'runs')
  }

  private file(id: string): string {
    if (!RUN_ID.test(id)) throw new Error('Invalid run id.')
    return path.join(this.dir, `${id}.json`)
  }

  async get(id: string): Promise<RunRecord | null> {
    if (!RUN_ID.test(id)) return null
    try {
      return JSON.parse(await readFile(this.file(id), 'utf8')) as RunRecord
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
  }

  async put(record: RunRecord): Promise<void> {
    const target = this.file(record.id)
    await mkdir(this.dir, { recursive: true })
    const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`
    try {
      await writeFile(tmp, JSON.stringify(record))
      await rename(tmp, target)
    } catch (e) {
      await rm(tmp, { force: true })
      throw e
    }
  }

  async list(): Promise<RunRecord[]> {
    let names: string[]
    try {
      names = await readdir(this.dir)
    } catch {
      return []
    }
    const out: RunRecord[] = []
    for (const n of names) {
      const id = n.endsWith('.json') ? n.slice(0, -5) : ''
      const r = RUN_ID.test(id) ? await this.get(id) : null
      if (r) out.push(r)
    }
    return out.sort((a, b) => a.createdAt - b.createdAt)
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

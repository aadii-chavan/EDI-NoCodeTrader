/**
 * A folder of JSON records, one file per key, written atomically (a temp
 * file, then rename over the old one), so a crash never leaves a
 * half-written record. Keys are checked against `keyPattern` before they touch
 * the file system, so a key can never name a path outside the folder.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

export class JsonDir<T> {
  readonly dir: string
  private readonly keyPattern: RegExp
  /** Maps a key to its file stem (e.g. lower-case it on case-insensitive file systems). */
  private readonly stem: (key: string) => string

  constructor(dir: string, keyPattern: RegExp, stem: (key: string) => string = k => k) {
    this.dir = dir
    this.keyPattern = keyPattern
    this.stem = stem
  }

  validKey(key: string): boolean {
    return this.keyPattern.test(key)
  }

  private file(key: string): string {
    if (!this.validKey(key)) throw new Error('Invalid record key.')
    return path.join(this.dir, `${this.stem(key)}.json`)
  }

  async get(key: string): Promise<T | null> {
    if (!this.validKey(key)) return null
    try {
      return JSON.parse(await readFile(this.file(key), 'utf8')) as T
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
  }

  async put(key: string, value: T): Promise<void> {
    const target = this.file(key)
    await mkdir(this.dir, { recursive: true })
    const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`
    try {
      await writeFile(tmp, JSON.stringify(value))
      await rename(tmp, target)
    } catch (e) {
      await rm(tmp, { force: true })
      throw e
    }
  }

  async list(): Promise<T[]> {
    let names: string[]
    try {
      names = await readdir(this.dir)
    } catch {
      return []
    }
    const out: T[] = []
    for (const n of names) {
      const key = n.endsWith('.json') ? n.slice(0, -5) : ''
      const v = this.validKey(key) ? await this.get(key) : null
      if (v) out.push(v)
    }
    return out
  }
}

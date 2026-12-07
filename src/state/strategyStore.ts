/**
 * Strategy persistence behind a small repository interface, so localStorage
 * can be swapped for a backend later. Storage is injected (defaults to
 * window.localStorage) and every access is guarded: private mode or a full
 * quota degrades to "nothing saved", never a crash.
 */
import type { Strategy } from './strategy'

export interface StrategyRepo {
  list(): Strategy[]
  get(id: string): Strategy | null
  create(s: Strategy): Strategy
  update(s: Strategy): Strategy
  remove(id: string): void
  /** Replaces the whole collection (used to persist app state in one write). */
  replaceAll(list: Strategy[]): void
}

export const STRATEGIES_KEY = 'nct.strategies'
export const STORE_VERSION = 1

type Stored = { version: number; strategies: Strategy[] }

/** In-memory repo: tests, and the zero-data (?empty=1) variant. */
export function memoryStrategyRepo(initial: Strategy[] = []): StrategyRepo {
  let items = initial.slice()
  return {
    list: () => items.slice(),
    get: id => items.find(s => s.id === id) ?? null,
    create: s => {
      items = items.filter(x => x.id !== s.id).concat(s)
      return s
    },
    update: s => {
      items = items.map(x => (x.id === s.id ? s : x))
      return s
    },
    remove: id => {
      items = items.filter(x => x.id !== id)
    },
    replaceAll: list => {
      items = list.slice()
    },
  }
}

/** Minimal Storage surface, so tests can pass a fake. */
type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

export function localStrategyRepo(storage?: StorageLike, key = STRATEGIES_KEY): StrategyRepo {
  const store = (): StorageLike | null => {
    try {
      return storage ?? globalThis.localStorage ?? null
    } catch {
      return null
    }
  }

  const read = (): Strategy[] => {
    try {
      const raw = store()?.getItem(key)
      if (!raw) return []
      const parsed = JSON.parse(raw) as Partial<Stored>
      // Unknown or future versions are ignored rather than half-read.
      if (parsed.version !== STORE_VERSION || !Array.isArray(parsed.strategies)) return []
      return parsed.strategies
    } catch {
      return []
    }
  }

  const write = (strategies: Strategy[]) => {
    try {
      store()?.setItem(key, JSON.stringify({ version: STORE_VERSION, strategies } satisfies Stored))
    } catch {
      // Non-fatal: quota or privacy mode. The app keeps working from memory.
    }
  }

  return {
    list: read,
    get: id => read().find(s => s.id === id) ?? null,
    create: s => {
      write(read().filter(x => x.id !== s.id).concat(s))
      return s
    },
    update: s => {
      write(read().map(x => (x.id === s.id ? s : x)))
      return s
    },
    remove: id => write(read().filter(x => x.id !== id)),
    replaceAll: write,
  }
}

/** True when the store has never been written (first visit), so samples can be seeded. */
export function hasStoredStrategies(storage?: StorageLike, key = STRATEGIES_KEY): boolean {
  try {
    return (storage ?? globalThis.localStorage)?.getItem(key) != null
  } catch {
    return false
  }
}

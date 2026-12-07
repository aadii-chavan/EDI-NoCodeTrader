/**
 * Explicit "Save draft". Pure and tested.
 *
 * The Builder edits the strategy in memory (so validation and the lifecycle
 * see the current rules), but a draft reaches storage only when saved:
 * `unsaved` maps a draft's id to its last saved version, or null when it has
 * never been saved. Storage gets that saved version (nothing for a
 * never-saved draft). Lists (Strategies, Live Monitor) show only saved
 * strategies. Lifecycle actions (starting a simulated run, ...) save the
 * strategy as it is, as before; so does anything that isn't a draft.
 */
import { renameStrategy } from '@nct/core'
import type { Strategy } from '@nct/core'

export type Unsaved = Readonly<Record<string, Strategy | null>>

/** A new draft, not saved yet. */
export const markNew = (u: Unsaved, id: string): Unsaved => ({ ...u, [id]: null })

/** An edit to `before` (the strategy as it was): remembers the saved version the first time. */
export const noteEdit = (u: Unsaved, before: Strategy): Unsaved => (before.id in u ? u : { ...u, [before.id]: before })

/** Saved now (Save draft, or a lifecycle action): its current state is what storage gets. */
export function markSaved(u: Unsaved, id: string): Unsaved {
  if (!(id in u)) return u
  const next = { ...u }
  delete next[id]
  return next
}

/** A rename from a strategy card applies to the saved version too (cards list saved strategies only). */
export function renameSaved(u: Unsaved, id: string, name: string, now: number): Unsaved {
  const saved = u[id]
  return saved ? { ...u, [id]: renameStrategy(saved, name, now) } : u
}

const pending = (u: Unsaved, s: Strategy) => s.status === 'draft' && s.id in u

/** What storage gets: saved versions only; a never-saved draft is left out. */
export function persistable(strategies: readonly Strategy[], u: Unsaved): Strategy[] {
  const out: Strategy[] = []
  for (const s of strategies) {
    if (!pending(u, s)) out.push(s)
    else if (u[s.id]) out.push(u[s.id]!)
  }
  return out
}

/** Whether a strategy shows on the Strategies and Live Monitor lists: anything ever saved. */
export const isListed = (s: Strategy, u: Unsaved) => !(pending(u, s) && u[s.id] === null)

export type SaveState = 'new' | 'unsaved' | 'saved'
export function saveStateOf(s: Strategy | null, u: Unsaved): SaveState {
  if (!s || !pending(u, s)) return 'saved'
  return u[s.id] === null ? 'new' : 'unsaved'
}

export const SAVE_TEXT: Record<SaveState, string> = {
  new: 'Not saved yet: it appears on Strategies and the Live Monitor once saved.',
  unsaved: 'Unsaved changes.',
  saved: 'Saved',
}

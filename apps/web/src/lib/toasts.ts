/**
 * Brief confirmations for actions (Saved, Run started, Stop sent). A tiny
 * store outside React so hooks and buttons can call toast() directly; the
 * queue logic is pure and tested. Errors are shown inline, not as toasts.
 */
export type Toast = { id: number; text: string; until: number }

export const TOAST_MS = 3_500
export const MAX_TOASTS = 3

/** Adds a toast; the same text again restarts its timer instead of stacking. At most MAX_TOASTS, newest last. */
export function pushToast(list: Toast[], text: string, now: number, id: number): Toast[] {
  const rest = list.filter(t => t.text !== text)
  return [...rest, { id, text, until: now + TOAST_MS }].slice(-MAX_TOASTS)
}
export const expireToasts = (list: Toast[], now: number) => list.filter(t => t.until > now)

let toasts: Toast[] = []
let nextId = 1
const listeners = new Set<(t: Toast[]) => void>()
const emit = () => listeners.forEach(l => l(toasts))

export function toast(text: string, now = Date.now()): void {
  toasts = pushToast(toasts, text, now, nextId++)
  emit()
  setTimeout(() => {
    toasts = expireToasts(toasts, Date.now())
    emit()
  }, TOAST_MS + 50)
}
export function dismissToast(id: number): void {
  toasts = toasts.filter(t => t.id !== id)
  emit()
}
export function subscribeToasts(fn: (t: Toast[]) => void): () => void {
  listeners.add(fn)
  fn(toasts)
  return () => listeners.delete(fn)
}

/**
 * Runs `run` now and then every `intervalMs`, but only while the page is
 * visible: hidden, it stops; visible again, it runs at once and resumes.
 * A run that is still going is never started twice. Pure enough to test
 * with a fake document and timers.
 */
export type PollDoc = {
  visibilityState: string
  addEventListener: (type: 'visibilitychange', fn: () => void) => void
  removeEventListener: (type: 'visibilitychange', fn: () => void) => void
}
export type PollTimers = {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (h: unknown) => void
}

export function startVisiblePoller(
  run: () => Promise<void> | void, intervalMs: number,
  doc: PollDoc = document, timers: PollTimers = { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: h => clearTimeout(h as number) },
): () => void {
  let timer: unknown = null
  let busy = false
  let stopped = false
  const visible = () => doc.visibilityState === 'visible'
  const schedule = () => {
    if (stopped || !visible() || timer !== null) return
    timer = timers.setTimeout(() => { timer = null; void tick() }, intervalMs)
  }
  const tick = async () => {
    if (stopped || !visible() || busy) return
    busy = true
    try {
      await run()
    } finally {
      busy = false
      schedule()
    }
  }
  const onVisibility = () => {
    if (!visible()) {
      if (timer !== null) timers.clearTimeout(timer)
      timer = null
    } else if (timer === null) void tick()
  }
  doc.addEventListener('visibilitychange', onVisibility)
  void tick()
  return () => {
    stopped = true
    if (timer !== null) timers.clearTimeout(timer)
    doc.removeEventListener('visibilitychange', onVisibility)
  }
}

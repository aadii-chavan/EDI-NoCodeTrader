import { describe, expect, it } from 'vitest'
import { MAX_TOASTS, TOAST_MS, expireToasts, pushToast } from './toasts'

describe('toast queue', () => {
  it('adds, restarts a repeated text instead of stacking, keeps the newest few, expires', () => {
    let l = pushToast([], 'Saved', 0, 1)
    l = pushToast(l, 'Run started', 100, 2)
    l = pushToast(l, 'Saved', 200, 3)
    expect(l.map(t => [t.text, t.until])).toEqual([['Run started', 100 + TOAST_MS], ['Saved', 200 + TOAST_MS]])
    for (let i = 0; i < 5; i++) l = pushToast(l, `t${i}`, 300, 10 + i)
    expect(l).toHaveLength(MAX_TOASTS)
    expect(l.at(-1)!.text).toBe('t4')
    expect(expireToasts(l, 300 + TOAST_MS)).toEqual([])
    expect(expireToasts(l, 300 + TOAST_MS - 1)).toHaveLength(MAX_TOASTS)
  })
})

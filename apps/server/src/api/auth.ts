import { createHash, timingSafeEqual } from 'node:crypto'

/**
 * Constant-time token check. Both sides are hashed first, so the comparison
 * takes the same time whatever the length or content of the given token.
 */
export function tokenMatches(given: string | undefined | null, expected: string): boolean {
  const a = createHash('sha256').update(given ?? '').digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b) && typeof given === 'string' && given.length > 0
}

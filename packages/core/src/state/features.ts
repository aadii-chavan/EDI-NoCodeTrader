/**
 * Feature switches for work that needs the backend.
 *
 * REAL_TRADING: going live with real orders straight from a draft (skipping
 * the paper run). The lifecycle rule, checks and button already exist; flip
 * this once the backend places orders through the broker. Until then the
 * "Go live now" button is shown disabled and says why.
 */
export const REAL_TRADING = false

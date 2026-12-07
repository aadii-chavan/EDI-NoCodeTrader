/**
 * Pre-trade compliance checks. Live runs check the session (broker, static
 * IP, 2FA) and the Algo-ID. Paper runs never depend on broker state: those
 * checks are recorded as "simulated" and the Algo-ID as "n/a (paper)",
 * because no order reaches a broker or an exchange.
 */

export type ComplianceContext = {
  mode: 'paper' | 'live'
  brokerActive: boolean
  ipWhitelisted: boolean
  twoFactorValid: boolean
  algoId: string | null
}

export type CheckStatus = 'pass' | 'fail' | 'simulated' | 'n/a (paper)'
export type ComplianceCheck = { name: string; status: CheckStatus; detail: string }

/** The demo session's fixture state (no real broker yet). */
export const SESSION_FIXTURE: Omit<ComplianceContext, 'mode' | 'algoId'> = {
  brokerActive: true,
  ipWhitelisted: true,
  twoFactorValid: true,
}

export function preTradeChecks(ctx: ComplianceContext): { ok: boolean; checks: ComplianceCheck[] } {
  if (ctx.mode === 'paper') {
    const sim = (name: string): ComplianceCheck => ({ name, status: 'simulated', detail: `${name} not checked: paper runs send no orders.` })
    return {
      ok: true,
      checks: [
        sim('Broker account'), sim('Static IP'), sim('2FA session'),
        { name: 'Algo-ID', status: 'n/a (paper)', detail: 'Algo-ID not required for simulated orders.' },
      ],
    }
  }
  const check = (name: string, pass: boolean, ok: string, bad: string): ComplianceCheck =>
    ({ name, status: pass ? 'pass' : 'fail', detail: pass ? ok : bad })
  const checks: ComplianceCheck[] = [
    check('Broker account', ctx.brokerActive, 'Broker account active.', 'Broker account is not active.'),
    check('Static IP', ctx.ipWhitelisted, 'Static IP matched the whitelist.', 'Request IP is not on the whitelist.'),
    check('2FA session', ctx.twoFactorValid, '2FA session valid.', '2FA session has expired.'),
    check('Algo-ID', ctx.algoId !== null, `Algo-ID ${ctx.algoId} attached.`, 'No Algo-ID assigned.'),
  ]
  return { ok: checks.every(c => c.status !== 'fail'), checks }
}

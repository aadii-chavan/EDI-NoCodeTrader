/**
 * "Your Dhan account": available funds, today's orders (with status, so a
 * cancelled or rejected order is visible), today's trades and open
 * positions, read-only from the server's /account routes. Each section
 * shows its source and "updated at" time; refreshes every 10 s while the
 * page is visible.
 */
import type { CSSProperties, ReactNode } from 'react'
import { numIN } from '@nct/core'
import { C, F } from '../lib/theme'
import { inr, istClock } from '../lib/uiFormat'
import { Eyebrow } from './ui'
import { ACCOUNT_EMPTY, ACCOUNT_TITLE, orderTone, ordersNewestFirst, sourceLine, statusLabel } from '../server/account'
import type { Slot, Tone } from '../server/account'
import type { AccountKind } from '../server/api'
import { useAccount } from '../server/useAccount'
import type { ServerLink } from '../server/useServer'

const note: CSSProperties = { font: `500 12.5px/1.55 ${F.body}`, color: C.muted }
const rupees = (n: number | null) => inr(n)
const num = (n: number | null) => (n === null ? '—' : numIN(n, 0, 2))
const TONE: Record<Tone, { bg: string; color: string }> = {
  good: { bg: 'rgba(108,156,22,.14)', color: C.greenInk },
  bad: { bg: 'rgba(168,52,31,.12)', color: C.neg },
  warn: { bg: C.amberBg, color: C.amberDeep },
  neutral: { bg: 'rgba(20,20,15,.06)', color: C.soft },
}

export function AccountPanel({ server }: { server: ServerLink }) {
  const { slots, refresh } = useAccount(server)
  if (server.status.state !== 'online') {
    return <div style={note}>{server.status.state === 'offline' ? 'The server is offline, so the broker account can\'t be shown.' : 'Checking the server…'}</div>
  }
  const open = slots.positions.answer?.data.filter(p => p.open) ?? []
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 18 }}>
      <Block kind="funds" slot={slots.funds} onRetry={refresh} empty={false}>
        {a => (
          <div>
            <div className="nct-figure" style={{ font: `700 30px/1.1 ${F.display}`, letterSpacing: '-.02em' }}>{rupees(a.data.availableBalance)}</div>
            <div style={{ ...note, marginTop: 6 }}>
              Used today {rupees(a.data.utilizedAmount)} · Withdrawable {rupees(a.data.withdrawableBalance)}
            </div>
          </div>
        )}
      </Block>
      <Block kind="positions" slot={slots.positions} onRetry={refresh} empty={open.length === 0}>
        {() => (
          <Rows head={['Stock', 'Qty', 'Avg', 'P&L']}>
            {open.map((p, i) => (
              <tr key={`${p.symbol}-${p.productType}-${i}`}>
                <Td>{p.symbol ?? '—'} <span style={{ color: C.faint }}>{p.productType ?? ''}</span></Td>
                <Td mono>{num(p.netQty)}</Td>
                <Td mono>{rupees((p.netQty ?? 0) >= 0 ? p.buyAvg : p.sellAvg)}</Td>
                <Td mono style={{ color: (p.unrealizedProfit ?? 0) < 0 ? C.neg : C.pos }}>{p.unrealizedProfit !== null && p.unrealizedProfit > 0 ? '+' : ''}{inr(p.unrealizedProfit)}</Td>
              </tr>
            ))}
          </Rows>
        )}
      </Block>
      <Block kind="orders" slot={slots.orders} onRetry={refresh} empty={(slots.orders.answer?.data.length ?? 0) === 0}>
        {a => (
          <Rows head={['Time', 'Order', 'Price', 'Status']}>
            {ordersNewestFirst(a.data).map((o, i) => (
              <tr key={o.orderId ?? i}>
                <Td mono>{o.time?.slice(11, 19) ?? '—'}</Td>
                <Td>{o.side ?? ''} {num(o.quantity)} {o.symbol ?? '—'} <span style={{ color: C.faint }}>{o.orderType ?? ''}</span></Td>
                <Td mono>{rupees(o.averagePrice || o.price)}</Td>
                <Td>
                  <StatusPill tone={orderTone(o.status)}>{statusLabel(o.status)}</StatusPill>
                  {o.reason && <div style={{ ...note, fontSize: 11.5, marginTop: 4 }}>{o.reason}</div>}
                </Td>
              </tr>
            ))}
          </Rows>
        )}
      </Block>
      <Block kind="trades" slot={slots.trades} onRetry={refresh} empty={(slots.trades.answer?.data.length ?? 0) === 0}>
        {a => (
          <Rows head={['Time', 'Trade', 'Price']}>
            {a.data.map((t, i) => (
              <tr key={t.tradeId ?? i}>
                <Td mono>{t.time?.slice(11, 19) ?? '—'}</Td>
                <Td>{t.side ?? ''} {num(t.quantity)} {t.symbol ?? '—'}</Td>
                <Td mono>{rupees(t.price)}</Td>
              </tr>
            ))}
          </Rows>
        )}
      </Block>
    </div>
  )
}

export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span style={{ display: 'inline-block', padding: '4px 9px', borderRadius: 999, background: TONE[tone].bg, color: TONE[tone].color, font: `700 10.5px/1.2 ${F.body}`, letterSpacing: '.04em' }}>
      {children}
    </span>
  )
}

function Block<K extends AccountKind>({ kind, slot, onRetry, empty, children }: {
  kind: K; slot: Slot<K>; onRetry: () => void; empty: boolean
  children: (a: NonNullable<Slot<K>['answer']>) => ReactNode
}) {
  return (
    <div style={{ padding: '16px 18px', borderRadius: 16, background: C.surfaceAlt, minWidth: 0 }} aria-busy={slot.loading}>
      <Eyebrow style={{ color: C.muted }}>{ACCOUNT_TITLE[kind]}</Eyebrow>
      <div style={{ marginTop: 12, minHeight: 56 }}>
        {slot.answer ? (empty ? <div style={note}>{ACCOUNT_EMPTY[kind]}</div> : children(slot.answer)) : slot.loading ? <Skeleton kind={kind} /> : null}
        {slot.error && (
          <div role="alert" style={{ ...note, color: C.neg, marginTop: slot.answer ? 8 : 0, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <span>{slot.answer ? 'Refresh failed: ' : ''}{slot.error}</span>
            <button type="button" onClick={onRetry} className="nct-btn-quiet">Retry</button>
          </div>
        )}
      </div>
      {slot.answer && <div style={{ ...note, fontSize: 11, color: C.faint, marginTop: 10 }}>{sourceLine(slot.answer, istClock)}</div>}
    </div>
  )
}

function Rows({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', font: `500 12.5px/1.45 ${F.body}` }}>
        <thead>
          <tr>{head.map(h => <th key={h} scope="col" style={{ textAlign: 'left', padding: '0 8px 6px 0', color: C.faint, fontWeight: 600, fontSize: 11 }}>{h}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

function Td({ children, mono, style }: { children: ReactNode; mono?: boolean; style?: CSSProperties }) {
  return <td className={mono ? 'nct-figure' : undefined} style={{ padding: '7px 8px 7px 0', borderTop: `1px solid ${C.line2}`, verticalAlign: 'top', ...style }}>{children}</td>
}

/** Placeholder of the final shape, so nothing jumps when data arrives. */
function Skeleton({ kind }: { kind: AccountKind }) {
  if (kind === 'funds') {
    return (
      <div aria-label="Loading" role="progressbar">
        <span className="nct-skeleton" style={{ width: 170, height: 30 }} />
        <div style={{ marginTop: 8 }}><span className="nct-skeleton" style={{ width: 240, height: 13 }} /></div>
      </div>
    )
  }
  return (
    <div aria-label="Loading" role="progressbar" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
      {[0, 1, 2].map(i => <span key={i} className="nct-skeleton" style={{ width: `${92 - i * 14}%`, height: 14 }} />)}
    </div>
  )
}

import { C, F } from '../lib/theme'
import { HoverBtn } from '../components/Hoverable'
import { BackLink, Eyebrow, LinkBtn } from '../components/ui'
import { connectionRows, modeBadge } from '../server/mode'
import type { ServerLink } from '../server/useServer'
import type { App } from '../state/useApp'

/**
 * Step 2 of sign-up (and "Connect" from Settings): the NoCodeTrader server
 * link, read-only. Nothing here changes the server; it shows whether it is
 * reachable, its mode, where orders go and whether real sends are on.
 * Continue works either way: without a server the app runs on its built-in
 * simulated data, as before.
 */
export function ServerConnect({ app, server }: { app: App; server: ServerLink }) {
  const s = server.status
  const rows = connectionRows(s)
  const online = s.state === 'online'
  return (
    <div style={{ maxWidth: 940, margin: '0 auto', padding: '30px 0' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 22, minHeight: 32 }}>
        {app.brokerLinked ? (
          <BackLink onClick={app.cancelBrokerFlow}>Back to settings</BackLink>
        ) : (
          <span style={{ font: `500 12px/1.5 ${F.body}`, color: C.muted }}>Signed in as {app.state.profileEmail}</span>
        )}
        {!app.brokerLinked && <LinkBtn onClick={app.logout}>Log out</LinkBtn>}
      </div>

      <div
        style={{
          background: C.surface, border: '1px solid rgba(20,20,15,.08)', borderRadius: 28, padding: 40,
          boxShadow: '0 1px 2px rgba(20,20,15,.04),0 30px 60px -46px rgba(20,20,15,.45)',
        }}
      >
        <Eyebrow>{app.brokerLinked ? 'Server connection' : 'Step 2 of 2 · server connection'} · read only</Eyebrow>
        <h1 style={{ margin: '14px 0 0', font: `700 52px/1 ${F.display}`, letterSpacing: '-.045em' }}>
          {online ? 'Connected to' : 'No connection to'}
          <br />
          the server
        </h1>
        <p style={{ margin: '18px 0 30px', maxWidth: 600, font: `500 14px/1.7 ${F.body}`, color: C.muted }}>
          {online
            ? 'Market data, paper runs on real data and live runs go through the NoCodeTrader server on this laptop. Its mode and order target are set on the server, not here.'
            : 'Without the server the app works exactly as before, on its built-in simulated data. Start the server and the web dev server with the same NCT_API_TOKEN to connect.'}
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 22 }}>
          {rows.map(r => (
            <div key={r.label}>
              <div style={{ font: `600 10px/1 ${F.body}`, letterSpacing: '.13em', textTransform: 'uppercase', color: C.faint, marginBottom: 9 }}>
                {r.label}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 6, height: 6, borderRadius: '50%', flex: 'none',
                    background: r.ok === true ? C.green : r.ok === false ? C.neg : C.faint,
                  }}
                />
                <span style={{ font: `600 13px/1.4 ${F.mono}`, overflowWrap: 'anywhere' }}>{r.value}</span>
              </div>
            </div>
          ))}
        </div>

        <div style={{ marginTop: 32, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 18 }}>
          <HoverBtn
            onClick={app.linkServer}
            hover={{ background: '#2c2c22' }}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 12, padding: '19px 32px', borderRadius: 999,
              border: 'none', background: C.ink, color: C.inkInv, cursor: 'pointer',
              font: `700 12px/1 ${F.body}`, letterSpacing: '.14em', textTransform: 'uppercase',
            }}
          >
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: C.lime }} />
            {online ? `Continue · ${modeBadge(s).text}` : 'Continue with simulated data'}
          </HoverBtn>
          <LinkBtn onClick={server.refresh}>Check again</LinkBtn>
        </div>
      </div>
    </div>
  )
}

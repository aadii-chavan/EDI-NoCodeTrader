import { useState } from 'react'
import type { ReactNode } from 'react'
import { C, F } from '../lib/theme'
import { canPick, pickerView } from '../server/stockPicker'
import { useStockSearch } from '../server/useStockSearch'
import type { ServerLink } from '../server/useServer'

/**
 * The stock picker under a condition's stock field: every NSE stock from the
 * server's search; unsupported ones shown disabled with the reason. No prices.
 * (The field closes the list 150 ms after blur, so a click lands first.)
 */
export function StockPicker({ server, query, onPick }: { server: ServerLink; query: string; onPick: (symbol: string) => void }) {
  const online = server.status.state === 'online'
  const result = useStockSearch(server, query, true)
  const v = pickerView(query, online, result)
  return (
    <div
      role="listbox"
      aria-label="Stocks"
      style={{
        marginTop: 14, border: `1px solid ${C.line3}`, borderRadius: 16, background: '#fff', overflow: 'hidden',
        boxShadow: '0 14px 34px -22px rgba(20,20,15,.45)', animation: 'fadein .16s ease',
      }}
    >
      <div
        style={{
          padding: '10px 16px', font: `700 9px/1 ${F.body}`, letterSpacing: '.16em',
          textTransform: 'uppercase', color: C.faint, background: C.surfaceAlt,
        }}
      >
        {v.header}
      </div>
      <div style={{ maxHeight: 320, overflowY: 'auto' }}>
        {v.options.map(o => (
          <Option key={o.key} disabled={o.disabled} title={o.reason ?? undefined} onPick={() => canPick(o) && onPick(o.symbol)}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
              <span
                style={{
                  display: 'inline-flex', padding: '4px 9px', borderRadius: 7, flex: 'none',
                  border: '1px solid rgba(20,20,15,.2)', font: `600 11px/1 ${F.mono}`,
                }}
              >
                {o.symbol}
              </span>
              <span style={{ font: `500 13px/1.2 ${F.body}`, color: C.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {o.name}{o.nse ? ` · NSE ${o.nse}` : ''}
              </span>
            </div>
            {o.disabled && (
              <span style={{ font: `700 9px/1 ${F.body}`, letterSpacing: '.12em', textTransform: 'uppercase', color: C.faint, flex: 'none' }}>
                Not supported yet
              </span>
            )}
          </Option>
        ))}
      </div>
      {(v.note || v.disabledReason) && (
        <div style={{ padding: '12px 16px', borderTop: `1px solid ${C.line2}`, font: `500 12px/1.5 ${F.body}`, color: C.faint }}>
          {v.disabledReason && <div>{v.disabledReason}</div>}
          {v.note && <div>{v.note}</div>}
        </div>
      )}
    </div>
  )
}

function Option({ disabled, title, onPick, children }: { disabled: boolean; title?: string; onPick: () => void; children: ReactNode }) {
  const [hover, setHover] = useState(false)
  return (
    <div
      role="option"
      aria-selected={false}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      title={title}
      onClick={onPick}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onPick()
        }
      }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '11px 16px',
        cursor: disabled ? 'not-allowed' : 'pointer', borderTop: `1px solid ${C.line2}`, opacity: disabled ? 0.5 : 1,
        background: hover && !disabled ? '#f4f2ec' : 'transparent',
      }}
    >
      {children}
    </div>
  )
}

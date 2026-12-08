import { useEffect, useState } from 'react'
import { dismissToast, subscribeToasts } from '../lib/toasts'
import type { Toast } from '../lib/toasts'
import { C, F, SHADOW } from '../lib/theme'

/** Bottom-right stack of brief confirmations; announced politely to screen readers. */
export function ToastHost() {
  const [list, setList] = useState<Toast[]>([])
  useEffect(() => subscribeToasts(setList), [])
  return (
    <div aria-live="polite" role="status" style={{ position: 'fixed', right: 16, bottom: 16, zIndex: 60, display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end', pointerEvents: 'none' }}>
      {list.map(t => (
        <div
          key={t.id}
          style={{
            pointerEvents: 'auto', display: 'flex', alignItems: 'center', gap: 12, padding: '11px 12px 11px 16px', borderRadius: 14,
            background: C.ink, color: C.inkInv, boxShadow: SHADOW.raised, font: `600 13px/1.3 ${F.body}`, animation: 'fadein .18s ease-out',
          }}
        >
          <span aria-hidden style={{ width: 7, height: 7, borderRadius: '50%', background: C.lime }} />
          {t.text}
          <button type="button" onClick={() => dismissToast(t.id)} aria-label={`Dismiss: ${t.text}`} style={{ border: 'none', background: 'transparent', color: C.inkInv, opacity: 0.7, cursor: 'pointer', font: `700 14px/1 ${F.body}`, padding: '2px 4px' }}>×</button>
        </div>
      ))}
    </div>
  )
}

import { ToastHost } from './components/ToastHost'
import { Chrome } from './components/Chrome'
import { ModeBadge } from './components/ModeBadge'
import { Banner } from './components/ui'
import { C } from './lib/theme'
import { Audit } from './screens/Audit'
import { Auth } from './screens/Auth'
import { Builder } from './screens/Builder'
import { BrokerDone, BrokerOauth } from './screens/BrokerFlow'
import { ServerConnect } from './screens/ServerConnect'
import { Monitor } from './screens/Monitor'
import { Settings } from './screens/Settings'
import { Strategies } from './screens/Strategies'
import { useApp } from './state/useApp'
import type { AppProps } from './state/types'
import { useServer } from './server/useServer'
import { useRefPrices } from './server/useRefPrices'
import { useLiveRun } from './server/useLiveRun'

export default function App(props: Partial<AppProps> = {}) {
  const app = useApp(props)
  const server = useServer()
  useRefPrices(server)
  // The one live-run tracker (one poller), shared by the Builder and the Live Monitor.
  // A live run the server accepted opens the Live Monitor, at the top, where the run is shown.
  const live = useLiveRun(server, {
    onStarted: () => {
      app.goMonitor()
      window.scrollTo({ top: 0, behavior: 'smooth' })
    },
  })

  return (
    <div style={{ minHeight: '100vh', background: C.bg, padding: '22px 26px 90px' }}>
      {app.showChrome && <Chrome app={app} server={server} />}
      {app.showChrome && app.storageError && (
        <div style={{ maxWidth: 1180, margin: '0 auto 18px' }}>
          <Banner>{app.storageError}</Banner>
        </div>
      )}

      {app.isStrategies && <Strategies app={app} />}
      {app.isBuilder && <Builder app={app} server={server} live={live} />}
      {app.isMonitor && <Monitor app={app} server={server} live={live} />}
      {app.isAudit && <Audit app={app} />}
      {app.isSettings && <Settings app={app} server={server} />}

      {app.isAuth && <Auth app={app} />}
      {app.isBrokerSelect && <ServerConnect app={app} server={server} />}
      {app.isOauth && <BrokerOauth app={app} />}
      {app.isBrokerDone && <BrokerDone app={app} />}

      {/* On every screen, signed in or not. */}
      <ModeBadge status={server.status} />
      <ToastHost />
    </div>
  )
}

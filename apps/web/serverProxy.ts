/**
 * Dev-server proxy to the NoCodeTrader API (apps/server).
 *
 * The browser calls /api/*; Vite forwards it to http://127.0.0.1:8787/* and
 * adds the x-api-token header from NCT_API_TOKEN in the environment of the
 * process running `npm run dev`. The variable is deliberately NOT prefixed
 * VITE_, so Vite never puts it in the browser bundle: the token exists only
 * in this Node process.
 *
 * When the server is down the proxy answers 502 {"error":"server_offline"},
 * and the app keeps working on its built-in simulated data.
 */
import type { ProxyOptions } from 'vite'

export const API_PREFIX = '/api'
export const DEFAULT_API_TARGET = 'http://127.0.0.1:8787'

export function serverProxy(env: Record<string, string | undefined>): Record<string, ProxyOptions> {
  const token = env.NCT_API_TOKEN?.trim() ?? ''
  const target = env.NCT_API_URL?.trim() || DEFAULT_API_TARGET
  return {
    [API_PREFIX]: {
      target,
      changeOrigin: true,
      rewrite: p => p.slice(API_PREFIX.length) || '/',
      configure: proxy => {
        proxy.on('proxyReq', req => {
          // Whatever the browser sent, only the laptop's token is forwarded.
          req.removeHeader('x-api-token')
          req.removeHeader('cookie')
          if (token) req.setHeader('x-api-token', token)
        })
        proxy.on('error', (_err, _req, res) => {
          // A refused connection is "server offline"; never echo the error (it can hold the URL).
          if ('writeHead' in res && !res.headersSent) {
            res.writeHead(502, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ error: 'server_offline' }))
          }
        })
      },
    },
  }
}

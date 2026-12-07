import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { serverProxy } from './serverProxy.ts'

// https://vite.dev/config/
// /api/* goes to the API server with the token from NCT_API_TOKEN (see serverProxy.ts).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: serverProxy(process.env) },
  preview: { proxy: serverProxy(process.env) },
})

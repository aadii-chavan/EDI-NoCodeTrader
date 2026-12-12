/**
 * npm run demo:kill -- on|off|status
 *
 * The demo's kill switch: the file KILL in the demo folder, which the demo
 * server's OrderManager and live runner read on every check, exactly as the
 * product reads /etc/nct/KILL. Works whether or not the server is running.
 * (In the product, NCT_KILL=1 or /etc/nct/KILL; neither is touched here.)
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { demoDir, demoEnv, say } from './demoKit'

const arg = process.argv[2] ?? 'status'
if (!['on', 'off', 'status'].includes(arg)) {
  console.error('Usage: npm run demo:kill -- on|off|status')
  process.exit(2)
}
const dir = demoDir(demoEnv())
const file = path.join(dir, 'KILL')
if (arg === 'on') {
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, `kill switch set by npm run demo:kill at ${new Date().toISOString()}\n`)
} else if (arg === 'off') rmSync(file, { force: true })
say(`Kill switch: ${existsSync(file) ? 'ON' : 'off'} (${file})`)

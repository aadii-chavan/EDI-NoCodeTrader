/**
 * Live-run checks for the droplet (used by scripts/droplet/*.sh), reading
 * the live run store directly; the server need not be running.
 *
 *   node --import tsx scripts/live-runs.ts --gate start [--server-running]
 *   node --import tsx scripts/live-runs.ts --gate stop
 *       exit 0 when allowed; 20 when a run needs attention (start);
 *       21 when a run is in progress. Prints why.
 *   node --import tsx scripts/live-runs.ts --ack <id> [--note "text"]
 *       acknowledges a needs_attention run after checking the Dhan app.
 *
 * Needs the same environment as the server (DHAN_CACHE_DIR, if set). Sends nothing.
 */
import { parseArgs } from 'node:util'
import { loadConfig } from '../src/config'
import { liveGate } from '../src/live/gate'
import { JsonFileLiveRunStore, LiveRunService } from '../src/live/service'

const { values } = parseArgs({
  options: {
    gate: { type: 'string' }, 'server-running': { type: 'boolean', default: false },
    ack: { type: 'string' }, note: { type: 'string' },
  },
  strict: true,
})

const config = loadConfig()
const store = new JsonFileLiveRunStore(config.cacheDir)

async function main(): Promise<number> {
  if (values.ack) {
    // ack only reads and writes the store; the runner deps are never used.
    const unused = async () => { throw new Error('not used') }
    const service = new LiveRunService({
      store, config,
      deps: { orders: null as never, lastPrice: unused, tick: unused, now: Date.now, log: m => console.log(m) },
    })
    const r = await service.ack(values.ack, values.note ?? 'Acknowledged on the droplet after checking the Dhan app.')
    if (r.kind === 'not_found') return (console.log(`No live run ${values.ack}.`), 1)
    if (r.kind === 'invalid_state') return (console.log(`Live run ${values.ack} is ${r.run.status}; only a run that needs attention can be acknowledged.`), 1)
    console.log(`Live run ${values.ack} acknowledged.`)
    return 0
  }
  if (values.gate === 'start' || values.gate === 'stop') {
    const gate = liveGate(await store.list(), values.gate, values['server-running'] ?? false)
    for (const l of gate.lines) console.log(l)
    return gate.ok ? 0 : gate.code
  }
  console.log('Usage: live-runs.ts --gate start|stop [--server-running] | --ack <id> [--note text]')
  return 2
}

main().then(code => process.exit(code), e => {
  console.error(`live-runs: ${(e as Error)?.message ?? e}`)
  process.exit(1)
})

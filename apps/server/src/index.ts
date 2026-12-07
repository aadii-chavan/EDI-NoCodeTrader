/**
 * Server entry point (skeleton). There is no HTTP server yet: this only shows
 * that the shared core loads and runs in Node.
 */
import { INSTRUMENTS, defaultSpec, specHash } from '@nct/core'

const spec = defaultSpec()
console.log(`@nct/core loaded in Node ${process.version}: ${INSTRUMENTS.length} instruments, default spec hash ${specHash(spec)}`)

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DROPLET, RSYNC_EXCLUDES, dotenvValue, dropletFrom, makeRedactor, modeLines, newToken, parseDemoArgs,
  remoteScript, rsyncArgs, sshArgs, tunnelArgs, viteEnv, viteUrl,
} from './plan'

describe('config', () => {
  it('reads only NCT_DROPLET from the .env text', () => {
    const text = [
      '# comment', 'DHAN_ACCESS_TOKEN=secret-value', 'export NCT_DROPLET="deploy@203.0.113.7"  ',
      "OTHER='x'", 'NCT_DROPLETX=nope',
    ].join('\n')
    expect(dropletFrom(text, {})).toEqual({ ok: true, droplet: 'deploy@203.0.113.7' })
    expect(dotenvValue('NCT_DROPLET=a@b # note\n', 'NCT_DROPLET')).toBe('a@b')
    expect(dotenvValue("NCT_DROPLET='a@b'\r\nNCT_DROPLET=c@d\n", 'NCT_DROPLET')).toBe('c@d') // last wins
    expect(dotenvValue('NCT_DROPLET=\n', 'NCT_DROPLET')).toBe('')
  })

  it('the environment wins over the file', () => {
    expect(dropletFrom('NCT_DROPLET=a@file', { NCT_DROPLET: ' b@env ' })).toEqual({ ok: true, droplet: 'b@env' })
  })

  it('fails clearly when missing, and refuses anything that is not user@host', () => {
    for (const [file, env] of [[null, {}], ['', {}], ['NCT_DROPLET=', {}], ['X=1', { NCT_DROPLET: '  ' }]] as const) {
      const r = dropletFrom(file, env)
      expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/NCT_DROPLET is not set.*root \.env/) })
    }
    for (const bad of ['-oProxyCommand=evil', 'a b@c', 'user@host;rm -rf ~', 'user@', '@host', 'u@h:22', 'u@h/x', '$(x)@h']) {
      expect(dropletFrom(`NCT_DROPLET=${bad}`, {}).ok, bad).toBe(false)
    }
    for (const good of ['root@203.0.113.7', 'deploy@nct-droplet.example.com', 'my_user@host', 'droplet-alias']) {
      expect(DROPLET.test(good), good).toBe(true)
    }
  })
})

describe('arguments', () => {
  it('accepts --deploy and --help, rejects anything else', () => {
    expect(parseDemoArgs([])).toEqual({ ok: true, args: { deploy: false, help: false } })
    expect(parseDemoArgs(['--', '--deploy'])).toEqual({ ok: true, args: { deploy: true, help: false } })
    expect(parseDemoArgs(['-h'])).toMatchObject({ ok: true, args: { help: true } })
    expect(parseDemoArgs(['--deploy', '--live'])).toMatchObject({ ok: false, message: expect.stringMatching(/Unknown argument "--live"/) })
    expect(parseDemoArgs(['deploy'])).toMatchObject({ ok: false })
  })
})

describe('token and redaction', () => {
  it('makes a fresh 43-character base64url token from 32 random bytes', () => {
    const a = newToken()
    const b = newToken()
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(b).not.toBe(a)
    expect(newToken(n => Buffer.alloc(n, 0xff))).toBe('_'.repeat(42) + '8')
    let asked = 0
    newToken(n => ((asked = n), Buffer.alloc(n)))
    expect(asked).toBe(32)
  })

  it('redacts the droplet address, its host and the token', () => {
    const r = makeRedactor('deploy@203.0.113.7', 'TOKEN123')
    expect(r('ssh: connect to host 203.0.113.7 port 22; deploy@203.0.113.7; x-api-token TOKEN123'))
      .toBe('ssh: connect to host <droplet> port 22; <droplet>; x-api-token <token>')
    expect(makeRedactor('alias', 'Zx9_tokentokentoken')('Could not resolve hostname alias')).toBe('Could not resolve hostname <droplet>')
  })
})

describe('commands', () => {
  const droplet = 'deploy@203.0.113.7'

  it('ssh never prompts; commands and the tunnel carry no secret', () => {
    const a = sshArgs(droplet, remoteScript('demo-start.sh'))
    expect(a).toEqual(['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', droplet, 'bash ~/nocodetrader/apps/server/scripts/droplet/demo-start.sh'])
    expect(tunnelArgs(droplet)).toEqual(expect.arrayContaining(['-N', 'ExitOnForwardFailure=yes', '-L', '127.0.0.1:8787:127.0.0.1:8787', droplet]))
  })

  it('rsync excludes secrets and caches and never deletes', () => {
    const a = rsyncArgs(droplet, '/repo/')
    expect(a).not.toContain('--delete')
    expect(a.some(x => x.startsWith('--delete'))).toBe(false)
    for (const x of ['node_modules', '.env', '.env.*', '.cache', '.git']) expect(RSYNC_EXCLUDES).toContain(x)
    expect(a.slice(-2)).toEqual(['/repo/', `${droplet}:nocodetrader/`])
    expect(a[a.indexOf('-e') + 1]).toMatch(/^ssh -o BatchMode=yes/)
  })

  it('gives the web dev server only the token and a minimal environment', () => {
    const env = viteEnv({ PATH: '/bin', HOME: '/h', DHAN_ACCESS_TOKEN: 's', NCT_DROPLET: 'x@y', VITE_X: 'v' }, 'tok')
    expect(env).toEqual({ PATH: '/bin', HOME: '/h', NCT_API_TOKEN: 'tok', NCT_API_URL: 'http://127.0.0.1:8787' })
    expect(Object.keys(env).some(k => k.startsWith('VITE_'))).toBe(false)
  })
})

describe('mode banner', () => {
  it('prints env, dryRun, label and target; shouts when LIVE', () => {
    const dry = modeLines({ env: 'live', dryRun: true, label: 'LIVE DATA', orders: { target: 'live' } }).join('\n')
    expect(dry).toMatch(/MODE: LIVE DATA\s+env=live\s+dryRun=true\s+orders -> LIVE/)
    expect(dry).not.toMatch(/WARNING/)
    const live = modeLines({ env: 'live', dryRun: false, label: 'LIVE', orders: { target: 'live' } }).join('\n')
    expect(live).toMatch(/WARNING: REAL ORDERS ARE ENABLED/)
    expect(modeLines({ env: 'sandbox', dryRun: true, label: 'SIMULATED' }).join('\n')).toMatch(/orders -> SANDBOX/)
  })

  it('finds the URL in Vite output', () => {
    expect(viteUrl('  \u001b[32m➜\u001b[39m  \u001b[1mLocal\u001b[22m:   \u001b[36mhttp://localhost:\u001b[1m5174\u001b[22m/\u001b[39m')).toBe('http://localhost:5174/')
    expect(viteUrl('  ➜  Network: use --host to expose')).toBeNull()
  })
})

describe('droplet scripts', () => {
  const dir = path.join(import.meta.dirname, '..', '..', 'scripts', 'droplet')
  const read = (f: string) => readFileSync(path.join(dir, f), 'utf8')
  const all = ['demo-start.sh', 'demo-stop.sh', 'server-pid.sh'].map(read).join('\n')
  const code = all.split('\n').filter(l => !l.trim().startsWith('#')).join('\n')

  it('stop only the recorded server process: no pkill, killall or pattern kills', () => {
    expect(code).not.toMatch(/\b(pkill|killall|fuser)\b/)
    expect(code).not.toMatch(/kill\s+[^"$]*%/)
    expect(code).toMatch(/kill "\$pid"/)
  })

  it('never edit /etc/nct/env or set DRY_RUN / DHAN_ENV; the token comes from stdin', () => {
    expect(code).not.toMatch(/>\s*\/etc\/nct/)
    expect(code).not.toMatch(/\b(sed|tee|cp|mv)\b[^\n]*\/etc\/nct/)
    expect(code).not.toMatch(/\b(DRY_RUN|DHAN_ENV)\s*=/)
    expect(read('demo-start.sh')).toMatch(/IFS= read -r NCT_API_TOKEN/)
    expect(read('demo-start.sh')).toMatch(/NODE_OPTIONS=--max-old-space-size=900/)
    expect(read('demo-start.sh')).toMatch(/> "\$LOG"/)
  })

  it('npm run demo is the offline local demo (no ssh); the droplet flow is the legacy demo:droplet; none loads the root .env', () => {
    const pkg = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', '..', '..', '..', 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts.demo).toBe('node --import tsx apps/server/scripts/demo-local.ts')
    expect(pkg.scripts['demo:local']).toBe(pkg.scripts.demo)
    // The clean recording mode is the same script with --clean (DEMO_CLEAN_UI=true); demo:local itself is unchanged.
    expect(pkg.scripts['demo:local:clean']).toBe(`${pkg.scripts['demo:local']} --clean`)
    expect(pkg.scripts['demo:droplet']).toBe('node --import tsx apps/server/scripts/demo.ts')
    for (const k of ['demo', 'demo:local', 'demo:local:clean', 'demo:showcase', 'demo:kill', 'demo:droplet']) expect(pkg.scripts[k]).not.toMatch(/env-file/)
    // The local demo scripts never reach for ssh, rsync or a tunnel.
    for (const f of ['demo-local.ts', 'demo-showcase.ts', 'demo-kill.ts', 'demoKit.ts']) {
      const src = readFileSync(path.join(import.meta.dirname, '..', '..', 'scripts', f), 'utf8')
      expect(src, f).not.toMatch(/['"](ssh|rsync)['"]|tunnelArgs|sshArgs|NCT_DROPLET/)
    }
  })
})

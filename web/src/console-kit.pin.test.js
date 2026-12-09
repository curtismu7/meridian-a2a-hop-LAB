import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterAll, describe, expect, it } from 'vitest'

const COMMIT = '8241392c8c0f0657167cf495f2872c9dbca4a7e9'
const META = path.resolve(process.cwd(), '..', '..', 'AI-DEMO-Standalone')
const WORK = path.resolve(process.cwd(), '..')
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
let archive
function canonical(name) {
  const relative = `shared/agent-run/${name}`
  if (existsSync(path.join(META, '.git'))) {
    const result = spawnSync('git', ['-C', META, 'show', `${COMMIT}:${relative}`], { encoding: null, maxBuffer: 10 * 1024 * 1024 })
    if (result.status !== 0) throw new Error(`Cannot read the pinned canonical ${name}`)
    return result.stdout
  }
  archive ||= mkdtempSync(path.join(tmpdir(), 'meridian-console-kit-'))
  const result = spawnSync('curl', ['--fail', '--silent', '--show-error', '--connect-timeout', '5', '--max-time', '10', `https://raw.githubusercontent.com/curtismu7/AI-DEMO-Standalone/${COMMIT}/${relative}`], { encoding: null, maxBuffer: 10 * 1024 * 1024, timeout: 15000 })
  if (result.status !== 0) throw new Error(`Cannot fetch the pinned canonical ${name}`)
  return result.stdout
}
afterAll(() => { if (archive) rmSync(archive, { recursive: true, force: true }) })

describe('Console shared-kit vendor pin', () => {
  it('keeps every pinned agent-run file byte-identical to its local manifest', () => {
    for (const line of readFileSync(path.join(WORK, 'web/src/agent-run/agent-run.sha256'), 'utf8').split('\n')) {
      const match = /^([0-9a-f]{64})  (.+)$/.exec(line)
      if (match) expect(sha(path.join(WORK, 'web/src/agent-run', match[2])), match[2]).toBe(match[1])
    }
  })

  it('keeps the Console sources and test identical to the pinned canonical commit', { timeout: 30000 }, () => {
    for (const name of ['AgentSlot.jsx', 'ConsoleFlow.jsx', 'ConsoleViews.jsx', 'ConsoleViews.test.jsx', 'console.css', 'useConsoleWidths.js']) {
      const vendored = readFileSync(path.join(WORK, 'web/src/agent-run', name))
      expect(vendored.equals(canonical(name)), `${name} differs from ${COMMIT}`).toBe(true)
    }
    const manifest = readFileSync(path.join(WORK, 'web/src/agent-run/agent-run.sha256'), 'utf8')
    expect(manifest).toBe(canonical('agent-run.sha256').toString('utf8'))
  })

  it('keeps the canonical prompt contract in its vendored documentation', () => {
    const readme = readFileSync(path.join(WORK, 'web/src/agent-run/README.md'), 'utf8')
    expect(readme).toContain('import ConsoleViews, { nextConsoleStep } from "./agent-run/ConsoleViews.jsx"')
    expect(readme).toContain('then calls `onAsk(text)` at once')
    expect(readme).not.toContain('fill only, then Send')
    expect(readme).toContain('2026-12-08-console-then-details.md')
  })
})

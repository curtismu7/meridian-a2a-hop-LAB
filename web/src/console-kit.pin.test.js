import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const COMMIT = '5b7d2ae3cb32c802a5646761ca7d4e3ce020dd98'
const WORK = path.resolve(process.cwd(), '..')
// Required both locally and in CI: never assume a particular sibling directory.
const META = process.env.MERIDIAN_CANONICAL_CHECKOUT
const canonicalError = 'Set MERIDIAN_CANONICAL_CHECKOUT to an AI-DEMO-Standalone checkout containing commit 5b7d2ae3cb32c802a5646761ca7d4e3ce020dd98 (CI checks out the pinned commit).'
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
function canonical(name) {
  const relative = `shared/agent-run/${name}`
  if (!META) throw new Error(canonicalError)
  if (!existsSync(path.join(META, '.git'))) throw new Error(`${canonicalError} Not a Git checkout: ${META}`)
  const result = spawnSync('git', ['-C', META, 'show', `${COMMIT}:${relative}`], { encoding: null, maxBuffer: 10 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`Cannot read the pinned canonical ${name}`)
  return result.stdout
}

describe('Console shared-kit vendor pin', () => {
  it('keeps every pinned agent-run file byte-identical to its local manifest', () => {
    for (const line of readFileSync(path.join(WORK, 'web/src/agent-run/agent-run.sha256'), 'utf8').split('\n')) {
      const match = /^([0-9a-f]{64})  (.+)$/.exec(line)
      if (match) expect(sha(path.join(WORK, 'web/src/agent-run', match[2])), match[2]).toBe(match[1])
    }
  })

  it('enforces the floating-dialog local manifest too', () => {
    for (const line of readFileSync(path.join(WORK, 'web/src/floating-dialog/floating-dialog.sha256'), 'utf8').split('\n')) {
      const match = /^([0-9a-f]{64})  (.+)$/.exec(line)
      if (match) expect(sha(path.join(WORK, 'web/src/floating-dialog', match[2])), match[2]).toBe(match[1])
    }
  })

  it('keeps genuinely unadapted Console sources identical to the pinned canonical commit', { timeout: 30000 }, () => {
    // ConsoleViews.jsx, its test and useConsoleWidths.js carry intentional
    // PingAir contracts. Their manifest pins and local behaviour tests cover
    // them; claiming those copies match the canonical commit would be false.
    for (const name of ['AgentColumn.jsx', 'AgentSlot.jsx', 'ConsoleFlow.jsx', 'console.css']) {
      const vendored = readFileSync(path.join(WORK, 'web/src/agent-run', name))
      expect(vendored.equals(canonical(name)), `${name} differs from ${COMMIT}`).toBe(true)
    }
  })

  it('keeps the canonical prompt contract in its vendored documentation', () => {
    const readme = readFileSync(path.join(WORK, 'web/src/agent-run/README.md'), 'utf8')
    expect(readme).toContain('import ConsoleViews, { nextConsoleStep } from "./agent-run/ConsoleViews.jsx"')
    expect(readme).toContain('waits the standard 600 ms fill interval and calls `requestSubmit()` once')
    expect(readme).toContain('There is no `onFill` / `onAsk` preset API and no direct engine bypass')
    expect(readme).toContain('2026-12-08-console-then-details.md')
  })
})

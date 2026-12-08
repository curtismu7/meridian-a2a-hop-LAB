import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const filter = new URL('./forbidden-filter.mjs', import.meta.url).pathname
const run = (input, env = {}) => spawnSync(process.execPath, [filter, '--stdin'], { input, encoding: 'utf8', env: { ...process.env, ...env }, cwd: path.dirname(filter) })

test('the CI filter allows only complete documented public Hosts', () => {
  const allowed = 'local.ping-devops.com:8443 and meridian-a2a-hop.local.ping-devops.com'
  const result = run(allowed)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
})

test('the CI filter retains forbidden identifiers and Host lookalikes', () => {
  const cases = [
    'evil.local.ping-devops.com',
    'local.ping-devops.company',
    'x-local.ping-devops.com',
    'local.ping-devops.com cmuir_pingcorp',
    'meridian-a2a-hop.local.ping-devops.com AI-DEMO2/example',
  ]
  for (const line of cases) {
    const result = run(line)
    assert.equal(result.status, 1, result.stderr)
    assert.equal(result.stderr.trim(), line)
  }
})

test('the exact CI filter fails when its allow-list is broken', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'meridian-filter-test-'))
  const broken = path.join(dir, 'broken.json')
  writeFileSync(broken, '{not json')
  const result = run('', { FORBIDDEN_ALLOWLIST_PATH: broken })
  assert.notEqual(result.status, 0, 'a broken filter must not return an empty successful result')
  assert.match(result.stderr, /JSON/)
})

#!/usr/bin/env node
// Filter grep's output for the public family proxy names. Unexpected exceptions exit nonzero: never make CI fail open.
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

export function filterForbiddenLines(input, allowlist) {
  const allowed = new Set(allowlist.hosts.map(({ host }) => host.toLowerCase()))
  const name = /(?<![a-z0-9_-])(?:[a-z0-9-]+\.)*local\.ping-devops\.com(?![a-z0-9_-])/gi
  const forbidden = /cmuir_pingcorp|local\.ping-devops\.com|AI-DEMO2\//i
  return String(input).trimEnd().split('\n').filter((line) => {
    const rest = line.replace(name, (host) => allowed.has(host.toLowerCase()) ? '' : host)
    return forbidden.test(rest)
  }).join('\n')
}

export function main({ stdin, allowlistPath = new URL('./forbidden-allowlist.json', import.meta.url), env = process.env } = {}) {
  // CI test injects a non-JSON file to prove the actual CI command refuses a broken filter.
  if (env.FORBIDDEN_ALLOWLIST_PATH) allowlistPath = env.FORBIDDEN_ALLOWLIST_PATH
  const allowlist = JSON.parse(fs.readFileSync(allowlistPath, 'utf8'))
  if (stdin !== undefined) {
    process.stdout.write(filterForbiddenLines(stdin, allowlist))
    return
  }
  if (process.argv.includes('--stdin')) {
    const hits = filterForbiddenLines(fs.readFileSync(0, 'utf8'), allowlist)
    if (hits) {
      console.error(hits)
      process.exitCode = 1
    }
    return
  }
  const scan = spawnSync('git', ['grep', '-InE', 'cmuir_pingcorp|local\\.ping-devops\\.com|AI-DEMO2/', '--', '*.js', '*.mjs', '*.jsx', '*.json', '*.md', ':(exclude)scripts/forbidden-filter.mjs', ':(exclude)scripts/forbidden-filter.test.mjs'], { encoding: 'utf8' })
  if (scan.error) throw scan.error
  if (scan.status !== 0 && scan.status !== 1) {
    process.stderr.write(scan.stderr)
    process.exitCode = scan.status || 1
    return
  }
  if (scan.status === 1) return // grep's no-match result is not a scan failure.
  const hits = filterForbiddenLines(scan.stdout, allowlist)
  if (hits) {
    console.error(hits)
    console.error('Forbidden identifier found (cross-repo import or wrong owner)')
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) main()

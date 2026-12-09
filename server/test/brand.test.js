import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AIRLINE, findRetiredNames } from '../src/brand/airlineBrand.js'
import { STEPS } from '../src/flow/steps.js'
import { cast } from '../../web/src/cast.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const textExtensions = new Set(['.js', '.jsx', '.mjs', '.css', '.html', '.json', '.md'])
const scanFiles = (directory) => readdirSync(path.join(ROOT, directory), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && textExtensions.has(path.extname(entry.name)))
  .map((entry) => path.relative(ROOT, path.join(entry.parentPath, entry.name)))
const files = [...new Set([...scanFiles('web/src'), ...scanFiles('server/src'), 'web/index.html', 'README.md', 'CLAUDE.md', 'customer.config.example.json', 'docs/talk-track.md', 'docs/shelf-entry.json', 'content-pack.json', 'package.json'])]
  .filter((file) => !['server/src/brand', 'web/src/brand', 'server/src/mcpBackend.js', 'server/src/payoutsData.js', 'server/test/brand.test.js'].some((excluded) => file.startsWith(excluded)))
const shippedText = files.map((file) => readFileSync(path.join(ROOT, file), 'utf8')).join('\n')
// Split so this test's own old-name regex does not count as shipped brand text.
const oldBrandWord = new RegExp(`(?<![A-Za-z0-9_-])${['Mer', 'idian'].join('')}(?![A-Za-z0-9_-])`, 'g')

describe('PingAir is the only consumer-facing airline brand', () => {
  it('names the airline and its agents from the shared brand file', () => {
    expect(cast.brand).toBe(AIRLINE.name)
    expect(cast.agent).toBe(`${AIRLINE.shortName} concierge`)
    expect(cast.specialistPayouts).toBe(`${AIRLINE.shortName} payouts agent`)
    expect(cast.specialistPayments).toBe(`${AIRLINE.shortName} payments agent`)
    expect(cast.person).toBe('Jordan Ellis')
    expect(cast.platform).toBe('Northbridge Agents')
  })

  it('has no old brand word in current shipped text', () => {
    for (const file of files) {
      expect(readFileSync(path.join(ROOT, file), 'utf8').match(oldBrandWord), file).toBeNull()
    }
  })

  it('has no retired airline name in current shipped text or step prose', () => {
    expect(findRetiredNames(shippedText)).toEqual([])
    expect(findRetiredNames(STEPS.map(({ title, blurb }) => `${title}\n${blurb}`).join('\n'))).toEqual([])
    expect(STEPS.find(({ id }) => id === 'sign-in').actors[0]).toBe('Jordan Ellis')
    expect(STEPS.find(({ id }) => id === 'external-agent').actors).toEqual(['Northbridge Agents', 'external agent'])
    expect(STEPS.find(({ id }) => id === 'third-party-exchange').actors).toEqual(['Northbridge Agents', 'Northbridge identity issuer'])
    expect(STEPS.find(({ id }) => id === 'concierge-decides').actors[0]).toBe('Jordan Ellis')
    expect(STEPS.find(({ id }) => id === 'exchange-payouts').actors).toEqual(['PingAir concierge', 'Northbridge identity issuer'])
    expect(STEPS.find(({ id }) => id === 'mcp-payouts').actors.slice(0, 2)).toEqual(['PingAir payouts specialist', 'Privilege door'])
    expect(STEPS.map(({ actors }) => actors.join(' ')).join(' ')).not.toContain('authorization server')
  })
})

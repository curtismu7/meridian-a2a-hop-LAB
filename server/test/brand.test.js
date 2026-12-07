import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AIRLINE, findRetiredNames } from '../src/brand/airlineBrand.js'
import { STEPS } from '../src/flow/steps.js'
import { cast } from '../../web/src/cast.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const files = ['web/src/cast.js', 'web/src/App.jsx', 'web/src/SignInForm.jsx', 'web/src/diagrams/mh-delegation-chain.json', 'web/index.html', 'server/src/flow/steps.js', 'README.md', 'CLAUDE.md', 'customer.config.example.json', 'docs/talk-track.md', 'docs/shelf-entry.json', 'content-pack.json', 'package.json']
const shippedText = files.map((file) => readFileSync(path.join(ROOT, file), 'utf8')).join('\n')
const oldBrandWord = /(?<![A-Za-z0-9_-])Meridian(?![A-Za-z0-9_-])/g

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
  })
})

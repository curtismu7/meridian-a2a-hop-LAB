import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

// The browser imports this server-owned projection, unlike the rest of the server tree.
describe('Docker browser build inputs', () => {
  it('copies the safeClaims helper imported by preparationEvidence', () => {
    const dockerfile = readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8')
    expect(dockerfile).toContain('COPY server/src/tokenClaims.js server/src/tokenClaims.js')
  })
})

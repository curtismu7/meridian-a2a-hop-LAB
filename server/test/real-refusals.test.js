import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { createRealFlow } from '../src/flow/realFlow.js'
import { createApp } from '../src/app.js'
import { createPingOne } from '../src/pingone.js'

const JWK = {
  kty: 'EC', crv: 'P-256', kid: 'stub-external',
  x: 'x7WWY_4Tk8LvfbGSxEfal6LWHtMwPRSFNHLXTiqO5Dw',
  y: 'ML2m174nSDRcDo6j-3aIvDOL4QJfbhgwituanVNucVY',
  d: 'lAHecauRVxgJ-gfOCkaDQLo78nBmotk_CNq2VHBX8H0',
}
const ENV = {
  DEMO_MODE: 'real',
  MERIDIAN_PINGONE_ENV_ID: 'stub-environment',
  MERIDIAN_CONCIERGE_CLIENT_ID: 'stub-concierge-client',
  MERIDIAN_CONCIERGE_CLIENT_SECRET: 'stub-concierge-secret',
  MERIDIAN_EXTERNAL_PRIVATE_JWK_B64: Buffer.from(JSON.stringify(JWK)).toString('base64'),
}
const saved = {}
const claims = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'))
const reply = (status, json) => ({ status, json })
const tokenReply = (value = 'stub-token') => reply(200, { access_token: value, token_type: 'Bearer' })

beforeEach(() => {
  for (const [key, value] of Object.entries(ENV)) {
    saved[key] = process.env[key]
    process.env[key] = value
  }
  process.env.MERIDIAN_TRUSTED_ISSUER = 'https://registered-issuer.example'
})
afterEach(() => {
  for (const key of Object.keys(ENV)) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
  delete process.env.MERIDIAN_TRUSTED_ISSUER
})

function stubPingOne({ thirdParty = [], exchangePayouts = [] } = {}) {
  return {
    mintExternalTokens: vi.fn(async ({ issuer } = {}) => ({
      subject: `stub-header.${Buffer.from(JSON.stringify({ iss: issuer || 'https://registered-issuer.example', sub: 'jordan.ellis' })).toString('base64url')}.stub-signature`,
      actor: `stub-header.${Buffer.from(JSON.stringify({ iss: issuer || 'https://registered-issuer.example', sub: 'northbridge-runner-01' })).toString('base64url')}.stub-signature`,
    })),
    thirdPartyExchange: vi.fn(async () => thirdParty.shift() ?? tokenReply()),
    specialistExchange: vi.fn(async () => exchangePayouts.shift() ?? tokenReply()),
  }
}

describe('stubbed Real refusal variants', () => {
  it('rejects hostile sign-in overrides before opening a PingOne flow', async () => {
    const pingone = { ...stubPingOne(), openFlow: vi.fn() }
    const flow = createRealFlow({ pingone })
    const result = await flow.runStep('sign-in', { request: { url: 'https://attacker.invalid/token', body: { grant_type: 'password', scope: 'admin' } } })
    expect(result).toMatchObject({ ok: false, status: 400, response: { error: 'unsupported_real_override' } })
    expect(pingone.openFlow).not.toHaveBeenCalled()
  })

  it.each([null, '', []])('rejects malformed override container %j without an upstream call', async (overrides) => {
    const pingone = stubPingOne()
    const flow = createRealFlow({ pingone })
    const result = await flow.runStep('third-party-exchange', overrides)
    expect(result).toMatchObject({ ok: false, status: 400, response: { error: 'unsupported_real_override' } })
    expect(pingone.thirdPartyExchange).not.toHaveBeenCalled()
  })

  it.each([
    ['actor-token-type-access', { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: 'stub-subject', subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', scope: 'mp:concierge', actor_token: 'stub-actor', actor_token_type: 'urn:ietf:params:oauth:token-type:access_token' }],
    ['no-actor-token', { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: 'stub-subject', subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', scope: 'mp:concierge' }],
  ])('constructs the intended actual POST form for %s', async (refusal, expected) => {
    const upstream = { error: `actual_${refusal}` }
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(upstream), { status: 400, headers: { 'content-type': 'application/json' } }))
    const pingone = createPingOne({ envId: 'stub-environment', fetchImpl, externalSigner: (claims) => claims.sub === 'jordan.ellis' ? 'stub-subject' : 'stub-actor' })
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent')
    const result = await flow.runStep('third-party-exchange', { refusal })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://auth.pingone.com/stub-environment/as/token')
    expect(init.method).toBe('POST')
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual(expected)
    expect(result).toMatchObject({ ok: false, refused: true, status: 400, response: upstream })
  })

  it('signs the untrusted experiment without replacing the configured trusted issuer', async () => {
    const pingone = stubPingOne()
    const flow = createRealFlow({ netguard: { fetchImpl: pingone.thirdPartyExchange } })
    const normal = await flow.runStep('external-agent')
    const armed = await flow.runStep('external-agent', { refusal: 'unknown-iss' })
    expect(claims(normal.external.subject).iss).toBe('https://registered-issuer.example')
    expect(claims(armed.external.subject).iss).toBe('https://unregistered-issuer.invalid')
    expect(claims(armed.external.actor).iss).toBe('https://unregistered-issuer.invalid')
    const after = await flow.runStep('external-agent')
    expect(claims(after.external.subject).iss).toBe('https://registered-issuer.example')
    expect(armed.external.subject).not.toBe(normal.external.subject)
    expect(armed.response.trustedIssuerRegistered).toBe(false)
  })

  it('sends access_token as the actor token type and shows the actual refusal', async () => {
    const upstream = { error: 'upstream_actor_type_reply', error_description: 'Actual PingOne answer.' }
    const pingone = stubPingOne({ thirdParty: [reply(400, upstream)] })
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent')
    const result = await flow.runStep('third-party-exchange', { refusal: 'actor-token-type-access' })
    expect(pingone.thirdPartyExchange).toHaveBeenLastCalledWith(expect.objectContaining({ actorTokenType: 'urn:ietf:params:oauth:token-type:access_token' }))
    expect(result).toMatchObject({ ok: false, status: 400, response: upstream })
  })

  it('omits the actor token and its type and shows the actual refusal', async () => {
    const upstream = { error: 'upstream_missing_actor_reply', error_description: 'Actual PingOne answer.' }
    const pingone = stubPingOne({ thirdParty: [reply(400, upstream)] })
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent')
    const result = await flow.runStep('third-party-exchange', { refusal: 'no-actor-token' })
    expect(pingone.thirdPartyExchange).toHaveBeenLastCalledWith(expect.objectContaining({ actorToken: undefined, actorTokenType: undefined }))
    expect(result).toMatchObject({ ok: false, status: 400, response: upstream })
  })

  it('defers the unknown-issuer exchange, consumes a separate untrusted pair, and preserves normal state', async () => {
    const pingone = stubPingOne({ thirdParty: [tokenReply('first-captured-token'), reply(400, { error: 'pingone_unknown_issuer' }), tokenReply('normal-after-variant')] })
    const flow = createRealFlow({ pingone })
    const normal = await flow.runStep('external-agent')
    const trustedPair = { subject: normal.external.subject, actor: normal.external.actor }
    await flow.runStep('third-party-exchange')
    await flow.runStep('exchange-payouts')
    const capturedBefore = structuredClone(flow.captured)

    const armed = await flow.runStep('external-agent', { refusal: 'unknown-iss' })
    expect(armed.status).toBeUndefined()
    expect(armed.response.next).toContain('Third-party exchange')
    expect(claims(armed.external.subject).iss).toBe('https://unregistered-issuer.invalid')
    expect(flow.captured).toEqual(capturedBefore)

    const refusal = await flow.runStep('third-party-exchange')
    expect(refusal).toMatchObject({ ok: false, refused: true, status: 400, response: { error: 'pingone_unknown_issuer' } })
    expect(pingone.thirdPartyExchange.mock.calls[1][0]).toMatchObject({ subjectToken: armed.external.subject, actorToken: armed.external.actor })
    expect(flow.captured).toEqual(capturedBefore)
    expect(flow.captured[0].raw).toBe('first-captured-token')

    const after = await flow.runStep('third-party-exchange')
    expect(after.status).toBe(200)
    expect(pingone.thirdPartyExchange.mock.calls[2][0]).toMatchObject({ subjectToken: trustedPair.subject, actorToken: trustedPair.actor })
  })

  it('does not capture or store an accepted variant token and labels it as not refused', async () => {
    const pingone = stubPingOne({ thirdParty: [tokenReply('accepted-unknown-issuer-token')] })
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent', { refusal: 'unknown-iss' })
    const result = await flow.runStep('third-party-exchange')
    expect(pingone.mintExternalTokens).toHaveBeenCalledWith(expect.objectContaining({ issuer: 'https://unregistered-issuer.invalid' }))
    expect(result).toMatchObject({ ok: true, status: 200, refused: false, outcome: 'PingOne accepted this variant; it was not refused.' })
    expect(flow.captured).toEqual([])
  })

  it.each([
    ['hostile request body and grant', { request: { body: { grant_type: 'client_credentials', scope: 'admin', extra: 'forward-me' } } }],
    ['hostile body override', { body: { grant_type: 'password', scope: 'admin' } }],
    ['hostile URL and headers', { request: { url: 'https://attacker.invalid/token', headers: { Authorization: 'Basic attacker' } } }],
    ['other exchange body', { step: 'exchange-payouts', body: { scope: 'mp:payouts admin' } }],
    ['unknown refusal id and extra fields', { refusal: 'other-specialist-tool', grant_type: 'client_credentials', scope: 'admin' }],
    ['un-armed unknown issuer', { refusal: 'unknown-iss' }],
  ])('rejects %s without an upstream call', async (_name, overrides) => {
    const pingone = stubPingOne()
    const flow = createRealFlow({ pingone })
    const { step = 'third-party-exchange', ...input } = overrides
    const result = await flow.runStep(step, input)
    expect(result).toMatchObject({ ok: false, status: 400, response: { error: 'unsupported_real_override' } })
    expect(pingone.thirdPartyExchange).not.toHaveBeenCalled()
  })

  it('the HTTP Real route rejects hostile scope and extra fields and leaks nothing upstream', async () => {
    const pingone = stubPingOne()
    const flow = createRealFlow({ pingone })
    const app = createApp({ realFlow: flow, runLogWrite: () => {} })
    const response = await request(app).post('/api/flow/run').send({ step: 'third-party-exchange', overrides: { request: { body: { grant_type: 'authorization_code', scope: 'openid admin', extra: 'do-not-forward' } } } })
    expect(response.body).toMatchObject({ ok: false, status: 400, response: { error: 'unsupported_real_override' } })
    expect(pingone.thirdPartyExchange).not.toHaveBeenCalled()
  })
})

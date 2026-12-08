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

function validJWT(payload) {
  return `stub-header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.stub-signature`
}
function validExternalPair(issuer = 'https://registered-issuer.example', exp = Math.floor(Date.now() / 1000) + 600) {
  return { subject: validJWT({ iss: issuer, sub: 'jordan.ellis', exp }), actor: validJWT({ iss: issuer, sub: 'northbridge-runner-01', exp }) }
}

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
    const upstream = { error: 'invalid_request', error_description: `actual_${refusal}` }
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
    const upstream = { error: 'invalid_request', error_description: 'Actual actor-type answer.' }
    const pingone = stubPingOne({ thirdParty: [reply(400, upstream)] })
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent')
    const result = await flow.runStep('third-party-exchange', { refusal: 'actor-token-type-access' })
    expect(pingone.thirdPartyExchange).toHaveBeenLastCalledWith(expect.objectContaining({ actorTokenType: 'urn:ietf:params:oauth:token-type:access_token' }))
    expect(result).toMatchObject({ ok: false, status: 400, response: upstream })
  })

  it('omits the actor token and its type and shows the actual refusal', async () => {
    const upstream = { error: 'invalid_request', error_description: 'Actual missing-actor answer.' }
    const pingone = stubPingOne({ thirdParty: [reply(400, upstream)] })
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent')
    const result = await flow.runStep('third-party-exchange', { refusal: 'no-actor-token' })
    expect(pingone.thirdPartyExchange).toHaveBeenLastCalledWith(expect.objectContaining({ actorToken: undefined, actorTokenType: undefined }))
    expect(result).toMatchObject({ ok: false, status: 400, response: upstream })
  })

  it('defers the unknown-issuer exchange, consumes a separate untrusted pair, and preserves normal state', async () => {
    const pingone = stubPingOne({ thirdParty: [tokenReply('first-captured-token'), reply(400, { error: 'invalid_request', error_description: 'pingone_unknown_issuer' }), tokenReply('normal-after-variant')] })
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
    expect(refusal).toMatchObject({ ok: false, refused: true, status: 400, response: { error: 'invalid_request', error_description: 'pingone_unknown_issuer' } })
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

  it('classifies only a 400 request-level OAuth error as refused', async () => {
    const pingone = stubPingOne({ thirdParty: [reply(400, { error: 'invalid_request', error_description: 'Actual refusal.' })] })
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent')
    expect(await flow.runStep('third-party-exchange', { refusal: 'actor-token-type-access' })).toMatchObject({ refused: true, variantOutcome: 'refused', outcome: 'PingOne refused this OAuth token-exchange request.' })
  })

  it.each([
    [400, { error: 'invalid_client', error_description: 'Client authentication failed.' }],
    [400, { error: 'unauthorized_client', error_description: 'The client is not configured for this grant.' }],
    [400, { error: 'unsupported_grant_type', error_description: 'The client is not configured for token exchange.' }],
    [400, { error: 'invalid_scope', error_description: 'The scope is not configured.' }],
    [400, { error: 'unrecognized', error_description: 'Unknown error.' }],
    [401, { error: 'invalid_request' }],
    [429, { error: 'invalid_request' }],
    [500, { error: 'invalid_request' }],
    [503, { error: 'temporarily_unavailable' }],
    [302, { error: 'invalid_request' }],
    [400, null],
  ])('reports HTTP %i with %o as Could not test, not refused or accepted', async (status, upstream) => {
    const pingone = stubPingOne({ thirdParty: [reply(status, upstream)] })
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent')
    const result = await flow.runStep('third-party-exchange', { refusal: 'actor-token-type-access' })
    expect(result).toMatchObject({ ok: false, refused: false, variantOutcome: 'unknown', status, response: upstream ?? {} })
    expect(result.outcome).toMatch(/could not establish/i)
    expect(flow.captured).toEqual([])
  })

  it('consumes the unknown-issuer experiment without crediting a redirect or unexpected success to captured state', async () => {
    const pingone = stubPingOne({ thirdParty: [reply(302, {}), tokenReply('unexpected-accepted-token')] })
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent')
    await flow.runStep('external-agent', { refusal: 'unknown-iss' })
    expect(await flow.runStep('third-party-exchange')).toMatchObject({ status: 302, refused: false, variantOutcome: 'unknown' })
    expect(flow.captured).toEqual([])
    const following = await flow.runStep('third-party-exchange')
    expect(following).toMatchObject({ status: 200 })
    expect(following).not.toHaveProperty('variant')
    expect(flow.captured.map((token) => token.raw)).toEqual(['unexpected-accepted-token'])
  })

  it.each(['actor-token-type-access', 'no-actor-token'])('explicit %s does not borrow or consume a pending unknown-issuer pair', async (refusal) => {
    const pingone = stubPingOne()
    const flow = createRealFlow({ pingone })
    const trusted = await flow.runStep('external-agent')
    const unknown = await flow.runStep('external-agent', { refusal: 'unknown-iss' })
    await flow.runStep('third-party-exchange', { refusal })
    expect(pingone.thirdPartyExchange.mock.calls[0][0]).toMatchObject({ subjectToken: trusted.external.subject, actorToken: refusal === 'no-actor-token' ? undefined : trusted.external.actor })
    expect(claims(pingone.thirdPartyExchange.mock.calls[0][0].subjectToken).iss).toBe('https://registered-issuer.example')
    await flow.runStep('third-party-exchange')
    expect(pingone.thirdPartyExchange.mock.calls[1][0]).toMatchObject({ subjectToken: unknown.external.subject, actorToken: unknown.external.actor })
    expect(claims(pingone.thirdPartyExchange.mock.calls[1][0].subjectToken).iss).toBe('https://unregistered-issuer.invalid')
  })

  it('a successful normal re-mint disarms the unknown-issuer pair before the next Send', async () => {
    const pingone = stubPingOne()
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent', { refusal: 'unknown-iss' })
    const normal = await flow.runStep('external-agent')
    const exchanged = await flow.runStep('third-party-exchange')
    expect(exchanged).not.toHaveProperty('variant')
    expect(pingone.thirdPartyExchange).toHaveBeenCalledWith(expect.objectContaining({ subjectToken: normal.external.subject, actorToken: normal.external.actor }))
    expect(claims(pingone.thirdPartyExchange.mock.calls[0][0].subjectToken).iss).toBe('https://registered-issuer.example')
  })

  it('uses own properties for fixed step IDs so a prototype-named step cannot crash the API', async () => {
    const pingone = stubPingOne()
    const flow = createRealFlow({ pingone })
    const app = createApp({ realFlow: flow, runLogWrite: () => {} })
    const response = await request(app).post('/api/flow/run').send({ step: 'constructor', overrides: { refusal: 'a' } })
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ ok: false, status: 400, response: { error: 'unsupported_real_override' } })
  })

  it.each([
    ['before a mint', false],
    ['after Reset', true],
  ])('rejects a third-party variant %s locally without forwarding undefined tokens', async (_description, reset) => {
    const pingone = stubPingOne()
    const flow = createRealFlow({ pingone })
    if (reset) {
      await flow.runStep('external-agent')
      flow.reset()
    }
    const result = await flow.runStep('third-party-exchange', { refusal: 'no-actor-token' })
    expect(result).toMatchObject({ ok: false, status: 400, variantOutcome: 'unknown', response: { error: 'missing_external_tokens', error_description: 'Mint external-agent tokens before testing this exchange.' } })
    expect(result).not.toHaveProperty('refused')
    expect(pingone.thirdPartyExchange).not.toHaveBeenCalled()
  })

  it('rejects a normal exchange after Reset without forwarding undefined tokens', async () => {
    const pingone = stubPingOne()
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent')
    flow.reset()
    const result = await flow.runStep('third-party-exchange')
    expect(result).toMatchObject({ ok: false, status: 400, response: { error: 'missing_external_tokens' } })
    expect(pingone.thirdPartyExchange).not.toHaveBeenCalled()
  })

  it.each([
    ['trusted', null, 'subject'],
    ['trusted', null, 'actor'],
    ['armed unknown issuer', 'unknown-iss', 'subject'],
    ['armed unknown issuer', 'unknown-iss', 'actor'],
  ])('rejects an expired %s pair %s locally instead of reporting the fault refusal', async (_name, refusal, expiredPart) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-08T16:00:00Z'))
    try {
      const pingone = stubPingOne()
      const flow = createRealFlow({ pingone })
      const field = expiredPart === 'subject' ? 'subject' : 'actor'
      const original = { iss: refusal ? 'https://unregistered-issuer.invalid' : 'https://registered-issuer.example', sub: expiredPart === 'subject' ? 'jordan.ellis' : 'northbridge-runner-01' }
      const minted = validJWT({ ...original, exp: Math.floor(Date.now() / 1000) - 1 })
      const mintExternalTokens = vi.fn(async () => ({ subject: validJWT({ ...original, sub: 'jordan.ellis', exp: Math.floor(Date.now() / 1000) + 600 }), actor: validJWT({ ...original, sub: 'northbridge-runner-01', exp: Math.floor(Date.now() / 1000) + 600 }), [field]: minted }))
      const expiredFlow = createRealFlow({ pingone: { ...pingone, mintExternalTokens } })
      await expiredFlow.runStep('external-agent', refusal ? { refusal } : undefined)
      const result = await expiredFlow.runStep('third-party-exchange')
      expect(result).toMatchObject({ ok: false, status: 400, response: { error: 'expired_external_tokens', error_description: 'The external-agent tokens have expired. Mint a new pair before testing this exchange.' } })
      expect(result.variantOutcome).toBe(refusal ? 'unknown' : undefined)
      expect(result).not.toHaveProperty('refused')
      expect(pingone.thirdPartyExchange).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('returns the exact sent form with credentials and every token redacted', async () => {
    const pair = validExternalPair()
    const mintExternalTokens = vi.fn(async () => pair)
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'invalid_request' }), { status: 400, headers: { 'content-type': 'application/json' } }))
    const pingone = createPingOne({ envId: 'stub-environment', fetchImpl, externalSigner: () => { throw new Error('unused') } })
    const flow = createRealFlow({ pingone: { ...pingone, mintExternalTokens } })
    await flow.runStep('external-agent')
    const result = await flow.runStep('third-party-exchange', { refusal: 'actor-token-type-access' })
    expect(Object.fromEntries(new URLSearchParams(result.request.body))).toEqual({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: '<redacted>', subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
      actor_token: '<redacted>', actor_token_type: 'urn:ietf:params:oauth:token-type:access_token', scope: 'mp:concierge',
    })
    expect(result.request.headers.Authorization).toBe('<redacted>')
    expect(JSON.stringify(result)).not.toContain(pair.subject)
    expect(JSON.stringify(result)).not.toContain(pair.actor)
    expect(JSON.stringify(result)).not.toContain(Buffer.from('stub-concierge-client:stub-concierge-secret').toString('base64'))
  })

  it.each([new Error('socket closed'), new DOMException('timed out', 'TimeoutError')])('turns a Real openFlow transport failure into a structured reply: %s', async (error) => {
    const fetchImpl = vi.fn(async () => { throw error })
    const pingone = createPingOne({ envId: 'stub-environment', fetchImpl })
    const flow = createRealFlow({ pingone })
    const app = createApp({ realFlow: flow, runLogWrite: () => {} })
    const response = await request(app).post('/api/flow/run').send({ step: 'sign-in' })
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ ok: false, status: 502, response: { error: 'signin_unreachable', error_description: 'The PingOne sign-in request did not complete. Retry sign-in.' } })
  })

  it.each([null, 'unknown-iss'])('accepts an unexpired pair at the exchange for %s', async (refusal) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-08T16:00:00Z'))
    try {
      const now = Math.floor(Date.now() / 1000)
      const pair = validExternalPair(refusal ? 'https://unregistered-issuer.invalid' : undefined, now + 600)
      const pingone = { ...stubPingOne(), mintExternalTokens: vi.fn(async () => pair) }
      const flow = createRealFlow({ pingone })
      await flow.runStep('external-agent', refusal ? { refusal } : undefined)
      expect(await flow.runStep('third-party-exchange')).toMatchObject({ ok: true, status: 200 })
      expect(pingone.thirdPartyExchange).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['submitFlow', 'resumeFlow'])('turns a Real %s transport failure into a structured sign-in reply', async (operation) => {
    const error = new DOMException('timed out', 'TimeoutError')
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('/as/authorize')) return new Response(JSON.stringify({ id: 'stub-flow', status: 'USERNAME_PASSWORD_REQUIRED' }), { status: 200, headers: { 'content-type': 'application/json' } })
      if (operation === 'submitFlow' && url.includes('/flows/')) throw error
      if (url.includes('/flows/')) return new Response(JSON.stringify({ id: 'stub-flow', status: 'COMPLETED' }), { status: 200, headers: { 'content-type': 'application/json' } })
      throw error
    })
    const pingone = createPingOne({ envId: 'stub-environment', fetchImpl })
    const flow = createRealFlow({ pingone })
    const app = createApp({ realFlow: flow, runLogWrite: () => {} })
    expect((await request(app).post('/api/flow/run').send({ step: 'sign-in' })).body.ok).toBe(true)
    const response = await request(app).post('/api/flow/sign-in-submit').send({ username: 'stub-user', password: 'stub-password' })
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ ok: false, status: 502, response: { error: 'signin_unreachable', error_description: 'The PingOne sign-in request did not complete. Retry sign-in.' } })
  })

  it.each([new Error('socket closed'), new DOMException('timed out', 'TimeoutError')])('turns an exchange transport failure into a redacted Could not test reply: %s', async (error) => {
    const pair = validExternalPair()
    const fetchImpl = vi.fn(async () => { throw error })
    const pingone = createPingOne({ envId: 'stub-environment', fetchImpl, externalSigner: () => { throw new Error('unused') } })
    const flow = createRealFlow({ pingone: { ...pingone, mintExternalTokens: vi.fn(async () => pair) } })
    const app = createApp({ realFlow: flow, runLogWrite: () => {} })
    await flow.runStep('external-agent')
    const response = await request(app).post('/api/flow/run').send({ step: 'third-party-exchange', overrides: { refusal: 'no-actor-token' } })
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ ok: false, status: 502, variantOutcome: 'unknown', response: { error: 'exchange_unreachable', error_description: 'The exchange could not be completed because PingOne did not answer.' } })
    expect(JSON.stringify(response.body)).not.toContain(pair.subject)
    expect(JSON.stringify(response.body)).not.toContain(pair.actor)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { createRealFlow } from '../src/flow/realFlow.js'
import { createApp } from '../src/app.js'
import { createPingOne } from '../src/pingone.js'
import { createRunLog } from '../src/runLog.js'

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
  MERIDIAN_PAYOUTS_CLIENT_ID: 'stub-payouts-client',
  MERIDIAN_PAYOUTS_CLIENT_SECRET: 'stub-payouts-secret',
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
  saved.MERIDIAN_MCP_DOOR_PAYOUTS_URL = process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL
  delete process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL
})
afterEach(() => {
  if (saved.MERIDIAN_MCP_DOOR_PAYOUTS_URL === undefined) delete process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL
  else process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL = saved.MERIDIAN_MCP_DOOR_PAYOUTS_URL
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

  it('omits the actor token and reports an actual PingOne refusal plainly', async () => {
    const upstream = { error: 'invalid_request', error_description: 'Actual missing-actor answer.' }
    const pingone = stubPingOne({ thirdParty: [reply(400, upstream)] })
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent')
    const result = await flow.runStep('third-party-exchange', { refusal: 'no-actor-token' })
    expect(pingone.thirdPartyExchange).toHaveBeenLastCalledWith(expect.objectContaining({ actorToken: undefined, actorTokenType: undefined }))
    expect(result).toMatchObject({ ok: false, status: 400, response: upstream, variantOutcome: 'refused', outcome: 'PingOne refused the no-actor exchange; acceptance was expected. This is an actual refusal, not the measured behavior.' })
    expect(result).not.toHaveProperty('variantClaims')
  })

  it('accepts the no-actor experiment, decodes its returned claims, and preserves the normal chain', async () => {
    const normalToken = validJWT({ sub: 'jordan.ellis', aud: 'meridian-api', scope: 'mp:concierge', act: { sub: 'northbridge-runner-01' } })
    const acceptedToken = validJWT({ sub: 'jordan.ellis', aud: 'meridian-api', scope: 'mp:concierge' })
    const pingone = stubPingOne({ thirdParty: [tokenReply(normalToken), tokenReply(acceptedToken), tokenReply(normalToken)] })
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent')
    await flow.runStep('third-party-exchange')
    const capturedBefore = structuredClone(flow.captured)
    const result = await flow.runStep('third-party-exchange', { refusal: 'no-actor-token' })
    expect(result).toMatchObject({ ok: true, status: 200, variant: 'no-actor-token', variantOutcome: 'accepted', refused: false, variantClaims: { sub: 'jordan.ellis', aud: 'meridian-api', scope: 'mp:concierge' }, actClaimPresent: false })
    expect(result.outcome).toBe('PingOne accepted as expected and issued a token without act. Nothing records which agent acted; consumers that need that identity must require act.sub. The normal delegation chain is unchanged, and this experiment was not sent to a door.')
    expect(result.variantClaims).not.toHaveProperty('act')
    expect(flow.captured).toEqual(capturedBefore)
    const following = await flow.runStep('third-party-exchange')
    expect(following).not.toHaveProperty('variant')
    expect(following.status).toBe(200)
    expect(flow.captured.at(-1).raw).toBe(normalToken)
    expect(pingone.thirdPartyExchange.mock.calls[2][0].actorTokenType).toBe('urn:ietf:params:oauth:token-type:jwt')
  })

  it.each([
    ['with act', validJWT({ sub: 'jordan.ellis', act: { sub: 'unexpected-agent' } }), true, /unexpectedly contains act/],
    ['undecodable', 'not-a-jwt', undefined, /could not be decoded/i],
    ['an array payload', validJWT([]), undefined, /could not be decoded/i],
    ['a primitive payload', validJWT('text'), undefined, /could not be decoded/i],
  ])('does not claim act is absent when the accepted response is %s', async (_case, token, actClaimPresent, outcome) => {
    const pingone = stubPingOne({ thirdParty: [tokenReply(token)] })
    const flow = createRealFlow({ pingone })
    await flow.runStep('external-agent')
    const result = await flow.runStep('third-party-exchange', { refusal: 'no-actor-token' })
    expect(result.actClaimPresent).toBe(actClaimPresent)
    expect(result.outcome).toMatch(outcome)
    expect(result.outcome).not.toMatch(/issued a token without act/i)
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

  it('skip-concierge exchanges the captured person token without an actor and preserves normal payouts state', async () => {
    const person = validJWT({ sub: 'jordan.ellis', act: { sub: 'meridian-web' } })
    const normalPayouts = validJWT({ sub: 'jordan.ellis', act: { sub: 'northbridge-runner-01' } })
    const accepted = validJWT({ sub: 'jordan.ellis', act: { sub: null } })
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(normalPayouts), tokenReply(accepted), tokenReply('normal-after-variant')] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow', status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const flow = createRealFlow({ pingone })
    await flow.runStep('sign-in')
    expect((await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })).ok).toBe(true)
    await flow.runStep('external-agent')
    await flow.runStep('exchange-payouts')
    const before = structuredClone(flow.captured)
    const result = await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    expect(pingone.specialistExchange).toHaveBeenLastCalledWith({
      clientId: 'stub-payouts-client', clientSecret: 'stub-payouts-secret', subjectToken: person, scope: 'mp:payouts', actorToken: undefined,
    })
    expect(result).toMatchObject({ ok: true, step: 'exchange-payouts', variant: 'skip-concierge', variantOutcome: 'accepted', refused: false, status: 200, response: { access_token: accepted }, variantClaims: { sub: 'jordan.ellis', act: { sub: null } }, actClaimPresent: true })
    expect(result.outcome).toBe('PingOne accepted the actor-less exchange as expected. The delegated-access check is at the next door Send, which uses this token once; the normal delegation chain is unchanged.')
    expect(JSON.stringify({ ...result, response: undefined, request: undefined })).not.toContain(accepted)
    expect(flow.captured).toEqual(before)
    await flow.runStep('exchange-payouts')
    expect(pingone.specialistExchange).toHaveBeenLastCalledWith(expect.objectContaining({ subjectToken: person, actorToken: expect.any(String) }))
  })

  it('serves accepted Real skip-concierge decoded claims through the actual app route', async () => {
    const person = validJWT({ sub: 'jordan.ellis' })
    const actorless = validJWT({ sub: 'jordan.ellis', aud: 'meridian-payouts-rs', act: { sub: null } })
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(actorless)] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow', status: 'USERNAME_PASSWORD_REQUIRED' } })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow', status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 200, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const flow = createRealFlow({ pingone, netguard: { fetchImpl: vi.fn() } })
    const app = createApp({ realFlow: flow, runLogWrite: () => {} })
    await request(app).post('/api/flow/run').send({ step: 'sign-in' })
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'stub-user', password: 'stub-password' })
    const response = await request(app).post('/api/flow/run').send({ step: 'exchange-payouts', overrides: { refusal: 'skip-concierge' } })
    expect(response.body).toMatchObject({ variant: 'skip-concierge', variantOutcome: 'accepted', variantClaims: { sub: 'jordan.ellis', aud: 'meridian-payouts-rs', act: { sub: null } }, actClaimPresent: true, response: { access_token: actorless } })
    expect(JSON.stringify({ ...response.body, response: undefined, request: undefined })).not.toContain(actorless)
    const record = await request(app).get('/api/run-observability')
    expect(record.body.rows.filter((row) => row.layer === 'agent').at(-1)).toMatchObject({ layer: 'agent', outcome: 'allowed', detail: { user: 'jord…is' } })
    expect(record.body.rows.filter((row) => row.layer === 'agent').at(-1).detail).not.toHaveProperty('agent')
    expect(JSON.stringify(record.body)).not.toContain(actorless)
    expect(pingone.specialistExchange).toHaveBeenCalledTimes(1)
    const preflight = await request(app).post('/api/flow/run').send({ step: 'third-party-exchange', overrides: { refusal: 'actor-token-type-access' } })
    expect(preflight.body).toMatchObject({ ok: false, status: 400, variantOutcome: 'unknown', outcome: 'Could not test this exchange: mint external-agent tokens first.', response: { error: 'missing_external_tokens' } })
    expect(pingone.thirdPartyExchange).not.toHaveBeenCalled()
  })

  it('skip-concierge with no captured person token is a local could-not-test result with no PingOne call', async () => {
    const pingone = stubPingOne()
    const flow = createRealFlow({ pingone })
    const result = await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    expect(result).toMatchObject({ ok: false, step: 'exchange-payouts', variant: 'skip-concierge', variantOutcome: 'unknown', status: 400, response: { error: 'no_person_token', error_description: 'Sign in first so the person token can be exchanged without a concierge actor.' } })
    expect(result.outcome).toMatch(/could not/i)
    expect(pingone.specialistExchange).not.toHaveBeenCalled()
  })

  it('holds an accepted skip-concierge token for exactly one normal door Send without replacing the normal chain', async () => {
    const person = validJWT({ sub: 'jordan.ellis' })
    const normal = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'northbridge-runner-01' } })
    const actorless = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'gateway-passing-stub-actor' } })
    const backendPayouts = [{ id: 'stub-payout' }]
    process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL = 'https://door-stub.example/mcp'
    const netguard = { fetchImpl: vi.fn(async (url, init) => {
      expect(JSON.parse(init.body).method).toBe('tools/call')
      if (init.headers.Authorization === `Bearer ${actorless}`) return new Response(JSON.stringify({ error: 'invalid_token' }), { status: 401 })
      expect(init.headers.Authorization).toBe(`Bearer ${normal}`)
      return new Response(JSON.stringify({ result: backendPayouts }), { status: 200 })
    }) }
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(normal), tokenReply(actorless), tokenReply('new-normal-after-variant')] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const flow = createRealFlow({ pingone, netguard })
    await flow.runStep('sign-in')
    await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })
    await flow.runStep('external-agent')
    await flow.runStep('third-party-exchange')
    await flow.runStep('exchange-payouts')
    expect(flow.captured.at(-1).raw).toBe(normal)
    const captureBefore = structuredClone(flow.captured)
    expect(await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })).toMatchObject({ variantOutcome: 'accepted', outcome: expect.stringMatching(/expected.*next.*door|expected.*next.*send/i) })
    expect(flow.captured).toEqual(captureBefore)
    expect(await flow.runStep('mcp-payouts', { body: { door: 'meridian-payouts', token: '{token:payouts}', tool: 'query_account_payouts', arguments: { pageSize: 5 } } })).toMatchObject({ ok: false, status: 401, response: { error: 'invalid_token' } })
    expect(netguard.fetchImpl.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${actorless}`)
    expect(await flow.runStep('mcp-payouts')).toMatchObject({ ok: true, status: 200, response: { result: backendPayouts } })
    expect(netguard.fetchImpl.mock.calls[1][1].headers.Authorization).toBe(`Bearer ${normal}`)
    expect(flow.captured).toEqual(captureBefore)
  })

  it.each([
    ['a normal payouts exchange', async (flow) => flow.runStep('exchange-payouts')],
    ['unknown-iss', async (flow) => flow.runStep('external-agent', { refusal: 'unknown-iss' })],
    ['actor-token-type-access', async (flow) => flow.runStep('third-party-exchange', { refusal: 'actor-token-type-access' })],
    ['no-actor-token', async (flow) => flow.runStep('third-party-exchange', { refusal: 'no-actor-token' })],
    ['other-specialist-tool', async (flow) => flow.runStep('mcp-payouts', { body: { door: 'meridian-payouts', token: '{token:payouts}', tool: 'take_guest_payment' } })],
    ['a nonstandard top-level door token', async (flow) => flow.runStep('mcp-payouts', { token: '{token:payouts}' })],
    ['wrong-door', async (flow) => flow.runStep('mcp-payouts', { body: { door: 'meridian-payments', token: '{token:payouts}', tool: 'query_account_payouts' } })],
    ['Reset', async (flow) => flow.reset()],
  ])('a held skip-concierge token is dropped by %s', async (_action, act) => {
    const person = validJWT({ sub: 'jordan.ellis' })
    const normal = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'northbridge-runner-01' } })
    const actorless = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: null } })
    process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL = 'https://door-stub.example/mcp'
    const netguard = { fetchImpl: vi.fn(async (url, init) => {
      expect(init.headers.Authorization).toBe(`Bearer ${normal}`)
      return new Response(JSON.stringify({ result: [] }), { status: 200 })
    }) }
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(normal), tokenReply(actorless), tokenReply(normal)] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const flow = createRealFlow({ pingone, netguard })
    await flow.runStep('sign-in')
    await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })
    await flow.runStep('external-agent')
    await flow.runStep('exchange-payouts')
    await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    await act(flow)
    expect(await flow.runStep('mcp-payouts')).toMatchObject(_action === 'Reset' ? { status: 400, response: { error: 'no_payouts_token' } } : { ok: true, status: 200 })
  })

  it.each([
    ['Reset', async (flow) => { flow.reset() }, { status: 400, response: { error: 'no_payouts_token' } }],
    ['a new payouts exchange', async (flow) => { await flow.runStep('exchange-payouts') }, { ok: true, status: 200 }],
  ])('a late accepted skip-concierge reply cannot arm its token after %s', async (_action, act, expected) => {
    const person = validJWT({ sub: 'jordan.ellis' })
    const normal = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'normal-actor' } })
    const actorless = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: null } })
    let finishLateExchange
    const lateReply = new Promise((resolve) => { finishLateExchange = resolve })
    process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL = 'https://door-stub.example/mcp'
    const netguard = { fetchImpl: vi.fn(async () => new Response(JSON.stringify({ result: [] }), { status: 200 })) }
    const pingone = {
      ...stubPingOne(),
      specialistExchange: vi.fn(async ({ actorToken }) => actorToken ? tokenReply(normal) : lateReply),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow', status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const flow = createRealFlow({ pingone, netguard })
    await flow.runStep('sign-in')
    await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })
    await flow.runStep('external-agent')
    await flow.runStep('exchange-payouts')
    const late = flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    await act(flow)
    finishLateExchange(tokenReply(actorless))
    await late
    expect(await flow.runStep('mcp-payouts')).toMatchObject(expected)
    if (_action === 'a new payouts exchange') {
      expect(netguard.fetchImpl).toHaveBeenCalledTimes(1)
      expect(netguard.fetchImpl.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${normal}`)
    } else expect(netguard.fetchImpl).not.toHaveBeenCalled()
  })

  it('a new sign-in submission clears the previous person\'s held skip-concierge token', async () => {
    const person = validJWT({ sub: 'previous.person' })
    const nextPerson = validJWT({ sub: 'next.person' })
    const normal = validJWT({ sub: 'previous.person', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'normal-actor' } })
    const nextNormal = validJWT({ sub: 'next.person', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'normal-actor' } })
    const actorless = validJWT({ sub: 'previous.person', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: null } })
    process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL = 'https://door-stub.example/mcp'
    const netguard = { fetchImpl: vi.fn(async () => new Response(JSON.stringify({ result: [] }), { status: 200 })) }
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(normal), tokenReply(actorless), tokenReply(nextNormal)] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow', status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const flow = createRealFlow({ pingone, netguard })
    await flow.runStep('sign-in')
    await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })
    await flow.runStep('external-agent')
    await flow.runStep('exchange-payouts')
    await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    pingone.exchangeCode.mockImplementation(async () => tokenReply(nextPerson))
    expect((await flow.signInSubmit({ username: 'next-user', password: 'stub-password' })).ok).toBe(true)
    expect(flow.captured.at(-1).raw).toBe(nextPerson)
    expect(await flow.runStep('mcp-payouts')).toMatchObject({ ok: true, status: 200 })
    expect(netguard.fetchImpl.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${normal}`)
  })

  it('attributes a retained payouts token to that token, not the newer sign-in', async () => {
    const person = validJWT({ sub: 'previous.person' })
    const nextPerson = validJWT({ sub: 'next.person' })
    const normal = validJWT({ sub: 'previous.person', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'previous-actor' } })
    process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL = 'https://door-stub.example/mcp'
    const netguard = { fetchImpl: vi.fn(async () => new Response(JSON.stringify({ result: { content: [] } }), { status: 200 })) }
    const lines = []
    const runLog = createRunLog({ write: (line) => lines.push(line) })
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(normal)] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow', status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const realFlow = createRealFlow({ pingone, netguard })
    const app = createApp({ realFlow, runLog, runObsReaders: [] })
    await request(app).post('/api/flow/run').send({ step: 'sign-in' })
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'first-user', password: 'stub-password' })
    await request(app).post('/api/flow/run').send({ step: 'external-agent' })
    await request(app).post('/api/flow/run').send({ step: 'exchange-payouts' })
    pingone.exchangeCode.mockImplementation(async () => tokenReply(nextPerson))
    await request(app).post('/api/flow/run').send({ step: 'sign-in' })
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'next-user', password: 'stub-password' })
    expect(realFlow.captured.at(-1).raw).toBe(nextPerson)

    const door = await request(app).post('/api/flow/run').send({ step: 'mcp-payouts' })
    expect(door.status).toBe(200)
    expect(JSON.stringify(door.body)).not.toContain('stub-signature')
    expect(JSON.stringify((await request(app).get('/api/console-data')).body)).not.toContain('stub-signature')
    expect(netguard.fetchImpl.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${normal}`)
    expect(lines.at(-1)).toContain('door layer=gateway reply status=200 actor=previous-actor result=passed mode=real')
    expect(lines.at(-1)).not.toContain('next.person')
    expect(runLog.forSource('real').at(-1)).toMatchObject({ sub: 'previous.person', actor: 'previous-actor', outcome: 'allowed' })
    const record = await request(app).get('/api/run-observability')
    expect(record.status).toBe(200)
    expect(JSON.stringify(record.body)).not.toContain('stub-signature')
    const gateway = record.body.rows.filter((row) => row.layer === 'gateway' && row.origin === 'response').at(-1)
    expect(gateway.message).toContain('HTTP 200')
  })

  it('attributes a retained payouts token when its door transport fails', async () => {
    const person = validJWT({ sub: 'previous.person' })
    const nextPerson = validJWT({ sub: 'next.person' })
    const normal = validJWT({ sub: 'previous.person', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'previous-actor' } })
    process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL = 'https://door-stub.example/mcp'
    const netguard = { fetchImpl: vi.fn(async () => { throw new Error('stub transport failure') }) }
    const lines = []
    const runLog = createRunLog({ write: (line) => lines.push(line) })
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(normal)] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow', status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const realFlow = createRealFlow({ pingone, netguard })
    const app = createApp({ realFlow, runLog, runObsReaders: [] })
    for (const step of ['sign-in', 'external-agent', 'exchange-payouts']) {
      await request(app).post('/api/flow/run').send({ step })
      if (step === 'sign-in') await request(app).post('/api/flow/sign-in-submit').send({ username: 'first-user', password: 'stub-password' })
    }
    pingone.exchangeCode.mockImplementation(async () => tokenReply(nextPerson))
    await request(app).post('/api/flow/run').send({ step: 'sign-in' })
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'next-user', password: 'stub-password' })

    const door = await request(app).post('/api/flow/run').send({ step: 'mcp-payouts' })
    expect(door.status).toBe(200)
    expect(JSON.stringify(door.body)).not.toContain('stub-signature')
    expect(JSON.stringify((await request(app).get('/api/console-data')).body)).not.toContain('stub-signature')
    expect(door.body.status).toBe(502)
    expect(door.body.response.error).toBe('door_unreachable')
    expect(netguard.fetchImpl.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${normal}`)
    expect(lines.at(-1)).toContain('door layer=gateway reply=none actor=previous-actor result=no-reply mode=real')
    expect(lines.at(-1)).not.toContain('next.person')
    expect(runLog.forSource('real').at(-1)).toMatchObject({ sub: 'previous.person', actor: 'previous-actor', outcome: 'info' })
    const record = await request(app).get('/api/run-observability')
    expect(record.status).toBe(200)
    expect(JSON.stringify(record.body)).not.toContain('stub-signature')
  })

  it.each([
    ['refused', reply(400, { error: 'invalid_request' })],
    ['could-not-test', reply(503, { error: 'temporarily_unavailable' })],
    ['accepted without a token', tokenReply('after-normal')],
    ['transport failure', { status: 502, json: { error: 'exchange_unreachable' }, transportError: true }],
  ])('a %s skip-concierge reply leaves no held token for the door', async (_outcome, upstream) => {
    process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL = 'https://door-stub.example/mcp'
    const person = validJWT({ sub: 'jordan.ellis' })
    const normal = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'northbridge-runner-01' } })
    if (_outcome === 'accepted without a token') upstream = reply(200, { token_type: 'Bearer' })
    const netguard = { fetchImpl: vi.fn(async (url, init) => {
      expect(init.headers.Authorization).toBe(`Bearer ${normal}`)
      return new Response(JSON.stringify({ result: [] }), { status: 200 })
    }) }
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(normal), upstream] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const flow = createRealFlow({ pingone, netguard })
    await flow.runStep('sign-in')
    await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })
    await flow.runStep('external-agent')
    await flow.runStep('exchange-payouts')
    await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    expect(await flow.runStep('mcp-payouts')).toMatchObject({ ok: true, status: 200 })
  })

  it('attributes the actor-less token refusal to the lab claim check when it stops the call first', async () => {
    const person = validJWT({ sub: 'jordan.ellis' })
    const normal = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'northbridge-runner-01' } })
    const actorless = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: null } })
    const netguard = { fetchImpl: vi.fn() }
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(normal), tokenReply(actorless)] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const flow = createRealFlow({ pingone, netguard })
    await flow.runStep('sign-in')
    await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })
    await flow.runStep('external-agent')
    await flow.runStep('exchange-payouts')
    await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    expect(await flow.runStep('mcp-payouts')).toMatchObject({ refused: { status: 401, error: 'missing_act_sub' }, traceNote: expect.stringMatching(/actor-less token.*lab's own claim check|lab's own claim check.*actor-less token/) })
    expect(netguard.fetchImpl).not.toHaveBeenCalled()
  })

  it('turns a gateway transport failure for the held token into Could not test', async () => {
    const person = validJWT({ sub: 'jordan.ellis' })
    const normal = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'normal-actor' } })
    const actorless = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'gateway-passing-stub-actor' } })
    process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL = 'https://door-stub.example/mcp'
    const netguard = { fetchImpl: vi.fn(async () => { throw new Error('stub transport failure') }) }
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(normal), tokenReply(actorless)] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const flow = createRealFlow({ pingone, netguard })
    await flow.runStep('sign-in')
    await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })
    await flow.runStep('external-agent')
    await flow.runStep('exchange-payouts')
    await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    expect(await flow.runStep('mcp-payouts')).toMatchObject({ ok: false, status: 502, variantOutcome: 'unknown', variantChecker: 'gateway', response: { error: 'door_unreachable' } })
    expect(await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })).toMatchObject({ variantOutcome: 'accepted' })
  })

  it('says plainly when the Privilege gateway allows the held actor-less token', async () => {
    process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL = 'https://door-stub.example/mcp'
    const person = validJWT({ sub: 'jordan.ellis' })
    const normal = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'northbridge-runner-01' } })
    const actorless = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'northbridge-runner-01' } })
    const netguard = { fetchImpl: vi.fn(async () => new Response(JSON.stringify({ result: { rows: [] } }), { status: 200 })) }
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(normal), tokenReply(actorless)] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const flow = createRealFlow({ pingone, netguard })
    await flow.runStep('sign-in')
    await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })
    await flow.runStep('external-agent')
    await flow.runStep('exchange-payouts')
    await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    expect(await flow.runStep('mcp-payouts')).toMatchObject({ ok: true, status: 200, variant: 'skip-concierge', variantOutcome: 'allowed', outcome: expect.stringMatching(/Privilege gateway allowed.*actor-less token/) })
    expect(netguard.fetchImpl.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${actorless}`)
  })

  it('rejects any client-built fields alongside skip-concierge without an exchange', async () => {
    const pingone = stubPingOne()
    const flow = createRealFlow({ pingone })
    const result = await flow.runStep('exchange-payouts', { refusal: 'skip-concierge', body: { actorToken: 'client-must-not-win' } })
    expect(result).toMatchObject({ ok: false, status: 400, response: { error: 'unsupported_real_override' } })
    expect(pingone.specialistExchange).not.toHaveBeenCalled()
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

  it.each([
    ['refused', reply(400, { error: 'invalid_request' })],
    ['unknown', reply(503, { error: 'temporarily_unavailable' })],
  ])('skip-concierge reports a %s PingOne outcome without storing its reply', async (variantOutcome, upstream) => {
    const person = validJWT({ sub: 'jordan.ellis' })
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply('normal-payouts'), upstream, tokenReply('normal-after-variant')] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const flow = createRealFlow({ pingone })
    await flow.runStep('sign-in')
    await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })
    await flow.runStep('external-agent')
    await flow.runStep('exchange-payouts')
    const before = structuredClone(flow.captured)
    expect(await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })).toMatchObject({ ok: false, variantOutcome, refused: variantOutcome === 'refused', status: upstream.status, response: upstream.json })
    expect(pingone.specialistExchange.mock.calls[1][0].actorToken).toBeUndefined()
    expect(flow.captured).toEqual(before)
    await flow.runStep('mcp-payouts')
    expect(flow.captured.at(-1).raw).toBe('normal-payouts')
  })

  it.each([
    ['other-specialist-tool', { tool: 'take_guest_payment' }, 'tool_not_allowed', 403],
    ['wrong-door', { door: 'meridian-payments' }, 'insufficient_scope', 403],
  ])('the %s chip exercises its named local door fault instead of a normal call', async (_chip, change, error, status) => {
    const payouts = validJWT({ sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'northbridge-runner-01' } })
    const person = validJWT({ sub: 'jordan.ellis' })
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(payouts)] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const netguard = { fetchImpl: vi.fn() }
    const flow = createRealFlow({ pingone, netguard })
    await flow.runStep('sign-in')
    await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })
    await flow.runStep('exchange-payouts')
    const result = await flow.runStep('mcp-payouts', { body: { door: 'meridian-payouts', token: '{token:payouts}', tool: 'query_account_payouts', ...change } })
    expect(result).toMatchObject({ ok: true, refused: { status, error }, traceNote: expect.stringContaining('before anything was sent') })
    expect(result.gatewayTrace).toBeUndefined()
    expect(netguard.fetchImpl).not.toHaveBeenCalled()
  })

  it.each([
    ['undecodable token', 'not-a-jwt', {}],
    ['missing actor', { sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client' }, {}],
    ['insufficient scope', { sub: 'jordan.ellis', scope: 'mp:payments', client_id: 'stub-payouts-client', act: { sub: 'agent' } }, {}],
    ['wrong client', { sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'another-client', act: { sub: 'agent' } }, {}],
    ['disallowed tool', { sub: 'jordan.ellis', scope: 'mp:payouts', client_id: 'stub-payouts-client', act: { sub: 'agent' } }, { tool: 'take_guest_payment' }],
  ])('a Real local claim check attributes its %s reason to the lab, not Privilege', async (_case, claimsOrToken, change) => {
    const payouts = typeof claimsOrToken === 'string' ? claimsOrToken : validJWT(claimsOrToken)
    const person = validJWT({ sub: 'jordan.ellis' })
    const pingone = {
      ...stubPingOne({ exchangePayouts: [tokenReply(payouts)] }),
      openFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow' }, cookies: [], codeVerifier: 'stub-verifier' })),
      submitFlow: vi.fn(async () => ({ status: 200, flow: { id: 'stub-flow', status: 'COMPLETED' }, cookies: [] })),
      resumeFlow: vi.fn(async () => ({ status: 302, code: 'stub-code' })),
      exchangeCode: vi.fn(async () => tokenReply(person)),
    }
    const netguard = { fetchImpl: vi.fn() }
    const flow = createRealFlow({ pingone, netguard })
    await flow.runStep('sign-in')
    await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })
    await flow.runStep('external-agent')
    await flow.runStep('exchange-payouts')
    const result = await flow.runStep('mcp-payouts', { body: { door: 'meridian-payouts', token: '{token:payouts}', tool: 'query_account_payouts', ...change } })
    expect(result.refused.reason).toMatch(/^The lab's own claim check refused the call:/)
    expect(result.refused.reason).not.toMatch(/Privilege (?:refuses|requires)/)
    expect(netguard.fetchImpl).not.toHaveBeenCalled()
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

  it('skip-concierge sends exactly the redacted actor-less form built by the server', async () => {
    const person = validJWT({ sub: 'jordan.ellis' })
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('/as/authorize')) return new Response(JSON.stringify({ id: 'stub-flow', status: 'USERNAME_PASSWORD_REQUIRED' }), { status: 200, headers: { 'content-type': 'application/json' } })
      if (url.includes('/flows/')) return new Response(JSON.stringify({ id: 'stub-flow', status: 'COMPLETED' }), { status: 200, headers: { 'content-type': 'application/json' } })
      if (url.includes('/as/resume')) return new Response(JSON.stringify({ authorizeResponse: { code: 'stub-code' } }), { status: 200, headers: { 'content-type': 'application/json' } })
      return new Response(JSON.stringify(tokenReply(person).json), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const flow = createRealFlow({ pingone: createPingOne({ envId: 'stub-environment', fetchImpl }) })
    await flow.runStep('sign-in')
    await flow.signInSubmit({ username: 'stub-user', password: 'stub-password' })
    const result = await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    expect(Object.fromEntries(new URLSearchParams(result.request.body))).toEqual({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: '<redacted>',
      subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', scope: 'mp:payouts',
    })
    expect(result.request.headers.Authorization).toBe('<redacted>')
    expect(JSON.stringify(result.request)).not.toContain(person)
    expect(JSON.stringify(result)).not.toContain(Buffer.from('stub-payouts-client:stub-payouts-secret').toString('base64'))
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

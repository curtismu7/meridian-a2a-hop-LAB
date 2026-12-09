import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import { createApp } from '../src/app.js'

let app

beforeEach(() => {
  app = createApp()
})

const run = (body) => request(app).post('/api/flow/run').send(body)
const steps = () => request(app).get('/api/flow/steps')

async function signIn() {
  const res = await run({ step: 'sign-in' })
  expect(res.status).toBe(200)
  expect(res.body.ok).toBe(true)
  return res.body
}

async function mintExternal() {
  const res = await request(app).post('/api/flow/external-tokens').send()
  expect(res.status).toBe(200)
  return res.body
}

describe('flow steps list', () => {
  it('exposes the 7 steps in order', async () => {
    const res = await steps()
    expect(res.body.steps.map((s) => s.id)).toEqual([
      'sign-in',
      'external-agent',
      'third-party-exchange',
      'concierge-decides',
      'exchange-payouts',
      'mcp-payouts',
      'delegation-chain',
    ])
  })
})

describe('sign-in', () => {
  it('issues a person token with aud=meridian-web', async () => {
    await signIn()
    const cap = await request(app).get('/api/flow/captured')
    const first = cap.body.tokens.at(-1)
    expect(first.decoded.aud).toBe('meridian-web')
    expect(first.decoded.sub).toBe('jordan')
    expect(first.decoded.act).toBeUndefined()
  })
})

describe('third-party exchange (external agent)', () => {
  it('correlates Classic evidence without returning the full server journal', async () => {
    const res = await run({ step: 'sign-in' })
    expect(res.body.journalId).toMatch(/^step-\d+$/)
    expect(res.body).not.toHaveProperty('entry')
    expect(res.body.journalId).toBe((await request(app).get('/api/console-data')).body.trace[0].id)
  })

  it('keeps the unknown-issuer Mock chip wording byte-compatible with main', async () => {
    const res = await steps()
    expect(res.body.steps.find((step) => step.id === 'external-agent').refusals[0]).toEqual({
      id: 'unknown-iss',
      label: 'Trust an issuer that was never registered',
      expected: 'refused: unknown issuer (no trusted-issuer row for it)',
    })
  })

  it('uses mode-neutral no-actor and claim-check guidance for both Real and Mock', async () => {
    const res = await steps()
    expect(res.body.steps.find((step) => step.id === 'third-party-exchange').refusals.map(({ expected }) => expected)).toEqual([
      'refused: Provided token type must be urn:ietf:params:oauth:token-type:jwt',
      'accepted: the authorization server issues a token without act; nothing records which agent acted, so consumers that need that identity must require act.sub',
    ])
    const tool = res.body.steps.find((step) => step.id === 'mcp-payouts').refusals.find(({ id }) => id === 'other-specialist-tool')
    expect(tool.expected).toMatch(/lab’s own claim check/)
    expect(tool.expected).not.toMatch(/policy check/)
  })

  it.each(['actor-token-type-access', 'no-actor-token'])('requires minted external tokens before the %s experiment', async (refusal) => {
    const res = await run({ step: 'third-party-exchange', overrides: { refusal } })
    expect(res.body).toMatchObject({ ok: false, status: 400, variant: refusal, variantOutcome: 'unknown', response: { error: 'missing_external_tokens', error_description: 'Mint external-agent tokens before testing this exchange.' } })
    expect(res.body.outcome).toMatch(/mock simulation could not test.*mint external-agent tokens first/i)
    expect(res.body.refused).toBe(false)
    const record = await request(app).get('/api/run-observability')
    expect(record.status).toBe(204)
    expect((await request(app).get('/api/flow/captured')).body.tokens).toEqual([])
  })

  it('arms unknown-iss for one next exchange, returns the measured refusal, then restores the trusted pair', async () => {
    await mintExternal()
    const normal = await run({ step: 'third-party-exchange' })
    expect(normal.body.status).toBe(200)
    const before = await request(app).get('/api/flow/captured')

    const armed = await run({ step: 'external-agent', overrides: { refusal: 'unknown-iss' } })
    expect(armed.body).toMatchObject({ ok: true, response: { trustedIssuerRegistered: false } })
    expect(armed.body.response.next).toMatch(/Send/i)
    const refusal = await run({ step: 'third-party-exchange' })
    expect(refusal.body).toMatchObject({ ok: false, status: 400, refused: true, variant: 'unknown-iss', variantOutcome: 'refused', response: { error: 'invalid_request', error_description: 'token issuer does not match any Trusted Issuer assigned to the application' } })
    expect(refusal.body.outcome).toMatch(/mock PingOne simulation/i)
    const claims = (raw) => JSON.parse(Buffer.from(raw.split('.')[1], 'base64url').toString('utf8'))
    expect(claims(refusal.body.request.body.subject_token).iss).toBe('https://unregistered-issuer.invalid')
    expect(claims(refusal.body.request.body.actor_token).iss).toBe('https://unregistered-issuer.invalid')
    expect(refusal.body.request.body.subject_token).toBe(armed.body.external.subject)
    expect(refusal.body.request.body.actor_token).toBe(armed.body.external.actor)
    expect((await request(app).get('/api/flow/captured')).body).toEqual(before.body)

    const after = await run({ step: 'third-party-exchange' })
    expect(after.body).toMatchObject({ ok: true, status: 200 })
    expect(after.body).not.toHaveProperty('variant')
    expect((await request(app).get('/api/flow/captured')).body.tokens.at(-1).decoded.act.sub).toBe('northbridge-runner-01')
  })

  it('an ordinary external-agent mint disarms the pending unknown-issuer pair', async () => {
    await mintExternal()
    await run({ step: 'external-agent', overrides: { refusal: 'unknown-iss' } })
    await run({ step: 'external-agent' })
    const res = await run({ step: 'third-party-exchange' })
    expect(res.body).toMatchObject({ ok: true, status: 200 })
    expect(res.body).not.toHaveProperty('variant')
  })

  it('an explicit actor-type experiment does not consume a pending unknown-issuer pair', async () => {
    await mintExternal()
    await run({ step: 'external-agent', overrides: { refusal: 'unknown-iss' } })
    await run({ step: 'third-party-exchange', overrides: { refusal: 'actor-token-type-access' } })
    const res = await run({ step: 'third-party-exchange' })
    expect(res.body).toMatchObject({ status: 400, variant: 'unknown-iss' })
  })


  it('an ordinary mint follows, rather than cancels, a queued experiment Send', async () => {
    const { createFlow } = await import('../src/flow/orchestrator.js')
    const flow = createFlow()
    await flow.mintExternalTokens()
    const original = flow.issuer.issueExternalToken
    let finish
    flow.issuer.issueExternalToken = (claims) => claims.sub === 'jordan' && claims.iss === 'https://unregistered-issuer.invalid'
      ? new Promise((resolve) => { finish = () => resolve(original(claims)) })
      : original(claims)
    const armed = flow.runStep('external-agent', { refusal: 'unknown-iss' })
    await new Promise((resolve) => setImmediate(resolve))
    const queuedSend = flow.runStep('third-party-exchange')
    const mint = flow.runStep('external-agent')
    finish()
    expect((await armed).ok).toBe(true)
    expect((await queuedSend).variant).toBe('unknown-iss')
    expect((await mint).ok).toBe(true)
    expect((await flow.runStep('third-party-exchange')).status).toBe(200)
  })

  it('a new unknown-issuer arm replaces an unused pair without ambiguity', async () => {
    await mintExternal()
    await run({ step: 'external-agent', overrides: { refusal: 'unknown-iss' } })
    const second = await run({ step: 'external-agent', overrides: { refusal: 'unknown-iss' } })
    expect(second.body.ok).toBe(true)
    const refused = await run({ step: 'third-party-exchange' })
    expect(refused.body.variant).toBe('unknown-iss')
    expect(refused.body.request.body.subject_token).toBe(second.body.external.subject)
    expect((await run({ step: 'third-party-exchange' })).body.status).toBe(200)
  })

  it('a normal external-agent mint disarms an unused experiment', async () => {
    await mintExternal()
    await run({ step: 'external-agent', overrides: { refusal: 'unknown-iss' } })
    expect((await run({ step: 'external-agent' })).body.ok).toBe(true)
    expect((await run({ step: 'third-party-exchange' })).body.status).toBe(200)
  })

  it('an ordinary exchange concurrent with unknown-issuer arming cannot silently issue a trusted token', async () => {
    const { createFlow } = await import('../src/flow/orchestrator.js')
    const flow = createFlow()
    await flow.mintExternalTokens()
    await flow.runStep('third-party-exchange')
    const before = structuredClone(flow.captured)
    const original = flow.issuer.issueExternalToken
    let finishSubject
    flow.issuer.issueExternalToken = (claims) => claims.sub === 'jordan' && claims.iss === 'https://unregistered-issuer.invalid'
      ? new Promise((resolve) => { finishSubject = () => resolve(original(claims)) })
      : original(claims)
    const armed = flow.runStep('external-agent', { refusal: 'unknown-iss' })
    await new Promise((resolve) => setImmediate(resolve))
    const attempted = flow.runStep('third-party-exchange')
    finishSubject()
    expect((await armed).ok).toBe(true)
    const refusal = await attempted
    expect(refusal.status).toBe(400)
    expect(refusal.variant).toBe('unknown-iss')
    expect(refusal.variantOutcome).toBe('refused')
    expect(refusal.response.error).toBe('invalid_request')
    expect(refusal.request.body.subject_token).toBe((await armed).external.subject)
    expect(flow.captured).toEqual(before)
    expect((await flow.runStep('third-party-exchange')).status).toBe(200)
  })

  it('a completed later arm replaces an unused pair and the next Send uses that exact pair', async () => {
    await mintExternal()
    await run({ step: 'external-agent', overrides: { refusal: 'unknown-iss' } })
    const second = await run({ step: 'external-agent', overrides: { refusal: 'unknown-iss' } })
    const refused = await run({ step: 'third-party-exchange' })
    expect(refused.body.request.body.subject_token).toBe(second.body.external.subject)
    expect((await run({ step: 'third-party-exchange' })).body.status).toBe(200)
  })

  it('mints a domain token with act.sub set from the external agent', async () => {
    await signIn()
    const ext = await mintExternal()
    const res = await run({ step: 'third-party-exchange' })
    expect(res.body.status).toBe(200)
    const cap = await request(app).get('/api/flow/captured')
    const tok = cap.body.tokens.at(-1)
    expect(tok.decoded.act).toBeDefined()
    expect(tok.decoded.act.sub).toBe('northbridge-runner-01')
    expect(ext.subject).toMatch(/\./)
  })

  it('preserves the actor-token-type Mock refusal without capturing a token', async () => {
    await mintExternal()
    const normal = await run({ step: 'third-party-exchange', overrides: {} })
    expect(normal.body.status).toBe(200)
    const before = await request(app).get('/api/flow/captured')
    const res = await run({ step: 'third-party-exchange', overrides: { refusal: 'actor-token-type-access' } })
    expect(res.body).toMatchObject({ ok: false, status: 400, refused: true, variant: 'actor-token-type-access', variantOutcome: 'refused', response: { error: 'invalid_request', error_description: 'Provided token type must be urn:ietf:params:oauth:token-type:jwt' } })
    expect(res.body.outcome).toMatch(/mock PingOne simulation/i)
    const after = await request(app).get('/api/flow/captured')
    expect(after.body).toEqual(before.body)
  })

  it('accepts the named no-actor experiment with measured claims and preserves the normal chain', async () => {
    await mintExternal()
    const normal = await run({ step: 'third-party-exchange' })
    expect(normal.body.status).toBe(200)
    const before = await request(app).get('/api/flow/captured')
    const res = await run({ step: 'third-party-exchange', overrides: { refusal: 'no-actor-token' } })
    expect(res.body).toMatchObject({ ok: true, status: 200, variant: 'no-actor-token', refused: false, variantOutcome: 'accepted', variantClaims: { sub: 'jordan', aud: 'meridian-concierge', scope: 'mp:concierge' }, actClaimPresent: false })
    expect(res.body.variantClaims).not.toHaveProperty('act')
    expect(res.body.outcome).toMatch(/accepted as expected/i)
    expect(res.body.outcome).toMatch(/nothing records which agent acted/i)
    expect(res.body.outcome).toMatch(/require act\.sub/i)
    expect((await request(app).get('/api/flow/captured')).body).toEqual(before.body)

    const record = await request(app).get('/api/run-observability')
    const row = record.body.rows.filter((item) => item.layer === 'agent').at(-1)
    expect(row).toMatchObject({ layer: 'agent', origin: 'simulated', outcome: 'allowed', detail: { actClaimPresent: false } })
    expect(row.message).toMatch(/accepted as expected/i)
    expect(row.message).toMatch(/no act claim/i)
    expect(JSON.stringify(record.body)).not.toContain(res.body.response.access_token)
    const following = await run({ step: 'third-party-exchange' })
    expect(following.body.status).toBe(200)
    expect(following.body).not.toHaveProperty('variant')
    expect((await request(app).get('/api/flow/captured')).body.tokens.at(-1).decoded.act.sub).toBe('northbridge-runner-01')
  })

  it('refuses actor_token_type=access_token (measured PingOne behavior)', async () => {
    await mintExternal()
    const res = await run({
      step: 'third-party-exchange',
      overrides: {
        request: {
          method: 'POST',
          url: '{issuer}/as/token',
          headers: { Authorization: '{basic:meridian-concierge}' },
          body: {
            grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
            subject_token: '{external_subject_token}',
            subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
            actor_token: '{external_actor_token}',
            actor_token_type: 'urn:ietf:params:oauth:token-type:access_token',
          },
        },
      },
    })
    expect(res.body.status).toBe(400)
    expect(res.body.response.error).toBe('invalid_request')
    expect(res.body.response.error_description).toMatch(/must be urn:ietf:params:oauth:token-type:jwt/)
  })

  it('accepts a missing actor_token and issues no act claim', async () => {
    await mintExternal()
    const res = await run({
      step: 'third-party-exchange',
      overrides: {
        request: {
          method: 'POST',
          url: '{issuer}/as/token',
          headers: { Authorization: '{basic:meridian-concierge}' },
          body: {
            grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
            subject_token: '{external_subject_token}',
            subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
            scope: 'mp:concierge',
          },
        },
      },
    })
    expect(res.body.status).toBe(200)
    const token = JSON.parse(Buffer.from(res.body.response.access_token.split('.')[1], 'base64url').toString('utf8'))
    expect(token).not.toHaveProperty('act')
    expect(token.scope).toBe('mp:concierge')
  })

  it('refuses an unknown issuer (no trusted-issuer row)', async () => {
    // mint, then override the subject token with one from an untrusted iss
    await mintExternal()
    const res = await run({
      step: 'third-party-exchange',
      overrides: {
        request: {
          method: 'POST',
          url: '{issuer}/as/token',
          headers: { Authorization: '{basic:meridian-concierge}' },
          body: {
            grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
            subject_token: 'header.' + Buffer.from(JSON.stringify({ iss: 'https://evil.example', sub: 'jordan' })).toString('base64url') + '.sig',
            subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
            actor_token: 'x',
            actor_token_type: 'urn:ietf:params:oauth:token-type:jwt',
          },
        },
      },
    })
    expect(res.body.status).toBe(400)
    expect(res.body.response.error_description).toMatch(/Unknown issuer/)
  })
})

describe('concierge decision', () => {
  it('routes payouts intents to the payouts specialist', async () => {
    const res = await run({ step: 'concierge-decides', overrides: { intent: 'Show my recent payouts' } })
    expect(res.body.decision.specialist).toBe('meridian-payouts')
    expect(res.body.decision.tool).toBe('query_account_payouts')
  })
})

describe('specialist exchange + MCP door', () => {
  async function fullFlowToDoor() {
    await signIn()
    await mintExternal()
    await run({ step: 'third-party-exchange' })
    await run({ step: 'concierge-decides', overrides: { intent: 'Show my recent payouts' } })
    const ex = await run({ step: 'exchange-payouts' })
    expect(ex.body.status).toBe(200)
    return ex
  }

  it('exchanges for a payouts token with act.sub=meridian-concierge', async () => {
    await fullFlowToDoor()
    const cap = await request(app).get('/api/flow/captured')
    const tok = cap.body.tokens.at(-1)
    expect(tok.decoded.aud).toBe('meridian-payouts-rs')
    expect(tok.decoded.scope).toBe('mp:payouts')
    expect(tok.decoded.act.sub).toBe('meridian-concierge')
    expect(tok.changed).toContain('aud')
    expect(tok.changed).toContain('act')
  })

  it('the payouts door allows query_account_payouts and returns payouts', async () => {
    await fullFlowToDoor()
    const res = await run({ step: 'mcp-payouts' })
    expect(res.body.refused).toBeUndefined()
    expect(res.body.result.status).toBe(200)
    expect(res.body.result.payouts.length).toBeGreaterThan(0)
    expect(res.body.result.payouts[0].payoutId).toMatch(/^po_/)
  })

  it('refuses another specialist\'s tool (H-5)', async () => {
    await fullFlowToDoor()
    const res = await run({
      step: 'mcp-payouts',
      overrides: { body: { door: 'meridian-payouts', token: '{token:payouts}', tool: 'take_guest_payment', arguments: {} } },
    })
    expect(res.body.refused.status).toBe(403)
    expect(res.body.refused.reason).toMatch(/only this specialist's tools/)
  })

  it('refuses the payouts token at the payments door (H-7)', async () => {
    await fullFlowToDoor()
    const res = await run({
      step: 'mcp-payouts',
      overrides: { body: { door: 'meridian-payments', token: '{token:payouts}', tool: 'take_guest_payment', arguments: {} } },
    })
    expect(res.body.refused.status).toBe(403)
    expect(res.body.refused.reason).toMatch(/not scoped for this specialist/)
  })

  it('skip-concierge accepts an actor-less exchange and its next door Send is stopped once by the mock lab claim check', async () => {
    await fullFlowToDoor()
    const before = await request(app).get('/api/flow/captured')
    const exchange = await run({ step: 'exchange-payouts', overrides: { refusal: 'skip-concierge' } })
    expect(exchange.body).toMatchObject({ ok: true, status: 200, variant: 'skip-concierge', variantOutcome: 'accepted', refused: false, variantClaims: { sub: 'jordan', aud: 'meridian-payouts-rs', scope: 'mp:payouts' }, actClaimPresent: false })
    expect(exchange.body.request.body.subject_token).toBe(before.body.tokens[0].raw)
    expect(exchange.body.request.body).not.toHaveProperty('actor_token')
    expect(exchange.body.request.body).not.toHaveProperty('actor_token_type')
    expect(exchange.body.variantClaims).not.toHaveProperty('act')
    expect(exchange.body.outcome).toMatch(/mock PingOne simulation accepted.*as expected/i)
    expect((await request(app).get('/api/flow/captured')).body).toEqual(before.body)

    const refused = await run({ step: 'mcp-payouts' })
    expect(refused.body).toMatchObject({ ok: true, variant: 'skip-concierge', variantOutcome: 'refused', variantChecker: 'lab', refused: { status: 401, error: 'missing_act_sub' } })
    expect(refused.body.outcome).toMatch(/mock lab.*own claim check/i)
    expect(refused.body.outcome).not.toMatch(/Privilege (gateway )?refused/i)
    const after = await run({ step: 'mcp-payouts' })
    expect(after.body.result.status).toBe(200)
    expect(after.body).not.toHaveProperty('variant')
    expect((await request(app).get('/api/flow/captured')).body).toEqual(before.body)
    const record = await request(app).get('/api/run-observability')
    const rows = record.body.rows.filter((row) => row.layer === 'gateway' || row.layer === 'agent').slice(-2)
    expect(rows.every((row) => row.origin === 'simulated')).toBe(true)
    expect(JSON.stringify(rows)).toMatch(/mock/i)
    expect(JSON.stringify(rows)).not.toMatch(/PingOne accepted/)
  })

  it('skip-concierge presents exactly its newly held token once, then the normal payouts token', async () => {
    const { createFlow } = await import('../src/flow/orchestrator.js')
    const flow = createFlow()
    await flow.runStep('sign-in')
    const person = flow.captured[0].raw
    await flow.runStep('external-agent')
    await flow.runStep('third-party-exchange')
    await flow.runStep('exchange-payouts')
    const normalPayouts = flow.captured.at(-1).raw
    const issued = []
    const originalIssue = flow.issuer.issueAccessToken
    flow.issuer.issueAccessToken = (claims) => {
      const token = originalIssue(claims)
      if (!claims.act_sub) issued.push(token)
      return token
    }
    const seen = []
    const check = flow.doors.checkDoorDetailed
    flow.doors.checkDoorDetailed = (...args) => { seen.push(args); return check(...args) }
    const accepted = await flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    expect(accepted.request.body.subject_token).toBe(person)
    expect(accepted.request.body).not.toHaveProperty('actor_token')
    expect(accepted.request.body).not.toHaveProperty('actor_token_type')
    expect(issued).toHaveLength(1)
    await flow.runStep('mcp-payouts')
    await flow.runStep('mcp-payouts')
    expect(seen.map(([, token]) => token)).toEqual([issued[0], normalPayouts])
    expect(issued[0]).not.toBe(normalPayouts)
    expect(seen[0][2]).toBe('query_account_payouts')
  })

  it('Reset discards a held skip-concierge token before any door Send', async () => {
    await fullFlowToDoor()
    await run({ step: 'exchange-payouts', overrides: { refusal: 'skip-concierge' } })
    await request(app).post('/api/flow/reset')
    const res = await run({ step: 'mcp-payouts' })
    expect(res.body.refused.error).toBe('invalid_token')
    expect(res.body).not.toHaveProperty('variant')
  })

  it('Reset invalidates an in-flight skip-concierge token issuance', async () => {
    const { createFlow } = await import('../src/flow/orchestrator.js')
    const flow = createFlow()
    await flow.runStep('sign-in')
    let finish
    const original = flow.issuer.issueAccessToken
    flow.issuer.issueAccessToken = (claims) => new Promise((resolve) => { finish = () => resolve(original(claims)) })
    const pending = flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    await new Promise((resolve) => setImmediate(resolve))
    flow.reset()
    finish()
    expect((await pending).variantOutcome).toBe('accepted')
    expect((await flow.runStep('mcp-payouts')).refused.error).toBe('invalid_token')
  })

  it('a new payouts exchange invalidates an in-flight skip-concierge issuance', async () => {
    const { createFlow } = await import('../src/flow/orchestrator.js')
    const flow = createFlow()
    await flow.runStep('sign-in')
    await flow.runStep('third-party-exchange')
    await flow.runStep('exchange-payouts')
    let finish
    const original = flow.issuer.issueAccessToken
    flow.issuer.issueAccessToken = (claims) => new Promise((resolve) => { finish = () => resolve(original(claims)) })
    const pending = flow.runStep('exchange-payouts', { refusal: 'skip-concierge' })
    await new Promise((resolve) => setImmediate(resolve))
    flow.issuer.issueAccessToken = original
    await flow.runStep('exchange-payouts')
    finish()
    await pending
    expect((await flow.runStep('mcp-payouts')).result.status).toBe(200)
  })

  it('skip-concierge without a person token is a local could-not-test result', async () => {
    const res = await run({ step: 'exchange-payouts', overrides: { refusal: 'skip-concierge' } })
    expect(res.body).toMatchObject({ ok: false, status: 400, variant: 'skip-concierge', variantOutcome: 'unknown', response: { error: 'no_person_token' } })
    expect(res.body.outcome).toMatch(/mock simulation could not test/i)
  })

  it('attributes other-specialist-tool to the mock lab claim check, not a real Privilege gateway', async () => {
    await fullFlowToDoor()
    const res = await run({ step: 'mcp-payouts', overrides: { body: { door: 'meridian-payouts', token: '{token:payouts}', tool: 'take_guest_payment', arguments: {} } } })
    expect(res.body).toMatchObject({ variant: 'other-specialist-tool', variantOutcome: 'refused', variantChecker: 'lab', variantCheck: 'claim', refused: { status: 403, error: 'tool_not_allowed' } })
    expect(res.body.outcome).toMatch(/Mock lab.*simulated.*claim check/i)
    expect(res.body.outcome).not.toMatch(/Privilege (gateway )?(refused|replied)/i)
    expect(res.body.refused.reason).toMatch(/Mock lab.*simulated local claim check/i)
    expect(res.body.refused.reason).not.toMatch(/Privilege refuses/i)
  })

  it('attributes wrong-door to the mock lab claim check, not a real Privilege gateway', async () => {
    await fullFlowToDoor()
    const res = await run({ step: 'mcp-payouts', overrides: { body: { door: 'meridian-payments', token: '{token:payouts}', tool: 'query_account_payouts', arguments: {} } } })
    expect(res.body).toMatchObject({ variant: 'wrong-door', variantOutcome: 'refused', variantChecker: 'lab', variantCheck: 'claim', refused: { status: 403, error: 'insufficient_scope' } })
    expect(res.body.outcome).toMatch(/Mock lab.*simulated.*claim check/i)
    expect(res.body.outcome).not.toMatch(/Privilege (gateway )?(refused|replied)/i)
    expect(res.body.refused.reason).toMatch(/Mock lab.*simulated local claim check/i)
  })

  it('refuses a person token with no act.sub (H-4)', async () => {
    await signIn()
    const res = await run({
      step: 'mcp-payouts',
      overrides: { body: { door: 'meridian-payouts', token: '{token:person}', tool: 'query_account_payouts', arguments: {} } },
    })
    expect(res.body.refused.status).toBe(401)
    expect(res.body.refused.reason).toMatch(/act\.sub/)
  })
})

describe('experiment run observability attribution', () => {
  it('uses the same claim-check attribution for other-tool and wrong-door refusals', async () => {
    await signIn()
    await mintExternal()
    await run({ step: 'third-party-exchange' })
    await run({ step: 'exchange-payouts' })
    await run({ step: 'mcp-payouts', overrides: { body: { door: 'meridian-payouts', token: '{token:payouts}', tool: 'take_guest_payment', arguments: {} } } })
    const record = await request(app).get('/api/run-observability')
    const tool = record.body.rows.filter((row) => row.layer === 'gateway').at(-1)
    expect(tool).toMatchObject({ origin: 'simulated', outcome: 'refused' })
    expect(tool.message).toMatch(/claim check refused other-specialist-tool/)
    await run({ step: 'mcp-payouts', overrides: { body: { door: 'meridian-payments', token: '{token:payouts}', tool: 'query_account_payouts', arguments: {} } } })
    const next = await request(app).get('/api/run-observability')
    const door = next.body.rows.filter((row) => row.layer === 'gateway').at(-1)
    expect(door.message).toMatch(/claim check refused wrong-door/)
    expect(door.message).not.toMatch(/policy check refused wrong-door/)
  })
})

describe('experiment workspace boundary', () => {
  it.each([
    ['external-agent', 'unknown-iss'],
    ['third-party-exchange', 'actor-token-type-access'],
    ['third-party-exchange', 'no-actor-token'],
    ['exchange-payouts', 'skip-concierge'],
  ])('refuses a named experiment outside the default workspace: %s / %s', async (step, refusal) => {
    const res = await request(app).post('/api/flow/run').set('x-workspace', 'another').send({ step, overrides: { refusal } })
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ variantOutcome: 'unknown', response: { error: 'experiment_workspace_unsupported' } })
  })

  it('another workspace cannot run a named experiment or reset held experiments', async () => {
    await signIn()
    await mintExternal()
    await run({ step: 'third-party-exchange' })
    await run({ step: 'exchange-payouts' })
    await run({ step: 'external-agent', overrides: { refusal: 'unknown-iss' } })
    await run({ step: 'exchange-payouts', overrides: { refusal: 'skip-concierge' } })
    const before = await request(app).get('/api/flow/captured')
    const reset = await request(app).post('/api/flow/reset').set('x-workspace', 'another').send()
    expect(reset.body).toEqual({ ok: true })
    const refusedDoor = await run({ step: 'mcp-payouts' })
    expect(refusedDoor.body.variant).toBe('skip-concierge')
    expect(refusedDoor.body.refused.error).toBe('missing_act_sub')
    const thirdParty = await request(app).post('/api/flow/run').set('x-workspace', 'another').send({ step: 'third-party-exchange', overrides: { refusal: 'unknown-iss' } })
    expect(thirdParty.status).toBe(409)
    expect(thirdParty.body.response.error).toBe('experiment_workspace_unsupported')
    const expiredToken = await request(app).post('/api/flow/run').set('x-workspace', 'another').send({ step: 'exchange-payouts', overrides: { refusal: 'skip-concierge' } })
    expect(expiredToken.status).toBe(409)
    expect(expiredToken.body.response.error).toBe('experiment_workspace_unsupported')
    const refused = await run({ step: 'third-party-exchange' })
    expect(refused.body.variant).toBe('unknown-iss')
    expect((await request(app).get('/api/flow/captured')).body).toEqual(before.body)
  })
})

describe('reset', () => {
  it('clears captured tokens', async () => {
    await signIn()
    await request(app).post('/api/flow/reset').send()
    const cap = await request(app).get('/api/flow/captured')
    expect(cap.body.tokens).toHaveLength(0)
  })
})

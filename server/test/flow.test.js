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
  it('keeps the unknown-issuer Mock chip wording byte-compatible with main', async () => {
    const res = await steps()
    expect(res.body.steps.find((step) => step.id === 'external-agent').refusals[0]).toEqual({
      id: 'unknown-iss',
      label: 'Trust an issuer that was never registered',
      expected: 'refused: unknown issuer (no trusted-issuer row for it)',
    })
  })

  it('describes acceptance and missing actor attribution for the no-actor experiment', async () => {
    const res = await steps()
    expect(res.body.steps.find((step) => step.id === 'third-party-exchange').refusals.map(({ expected }) => expected)).toEqual([
      'refused: must be urn:ietf:params:oauth:token-type:jwt for a third-party actor token',
      'accepted: PingOne issues a token without act; nothing records which agent acted, so consumers that need that identity must require act.sub',
    ])
  })

  it('preserves the original ordinary mint and exchange for the named unknown-issuer ID in Mock', async () => {
    await mintExternal()
    const mint = await run({ step: 'external-agent', overrides: { refusal: 'unknown-iss' } })
    expect(mint.body).toMatchObject({ ok: true, status: 200 })
    const exchange = await run({ step: 'third-party-exchange', overrides: {} })
    expect(exchange.body).toMatchObject({ ok: true, status: 200 })
    const cap = await request(app).get('/api/flow/captured')
    expect(cap.body.tokens).toHaveLength(1)
    expect(cap.body.tokens[0].decoded.act.sub).toBe('northbridge-runner-01')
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
    expect(res.body.status).toBe(400)
    expect(res.body.response.error_description).toMatch(/must be urn:ietf:params:oauth:token-type:jwt/)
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

describe('reset', () => {
  it('clears captured tokens', async () => {
    await signIn()
    await request(app).post('/api/flow/reset').send()
    const cap = await request(app).get('/api/flow/captured')
    expect(cap.body.tokens).toHaveLength(0)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import express from 'express'
import { createApp } from '../src/app.js'
const { createFlow: createMockFlow } = await vi.importActual('../src/flow/orchestrator.js')

import { buildConsoleData, consoleTokens } from '../src/consoleData.js'
import { CONSOLE_PRESETS } from '../src/consoleActions.js'
import { createRunLog, observeStep, observeSignIn, doorReplyOutcome } from '../src/runLog.js'
import { mockRun } from '../src/recordingSupport.js'
import { evidenceForTrace } from '../src/preparationEvidence.js'
const STEP_IDS = ['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts', 'mcp-payouts', 'delegation-chain']
const REAL_ENV = {
  MERIDIAN_PINGONE_ENV_ID: 'env-stub',
  MERIDIAN_CONCIERGE_CLIENT_ID: 'concierge-stub',
  MERIDIAN_CONCIERGE_CLIENT_SECRET: 'write-only-stub',
}
// Test-only credential-shaped material: it must never appear in a Console response.
const RAW = ['eyJhbGciOiJub25lIn0', 'eyJzdWIiOiJ1c2VyLTcifQ', 'c2lnbmF0dXJl'].join('.')

let app
let runLogWrite
let recordingLoader
beforeEach(() => {
  delete process.env.DEMO_MODE
  for (const key of Object.keys(REAL_ENV)) delete process.env[key]
  runLogWrite = []
  recordingLoader = { find: vi.fn().mockReturnValue(null), doctorChecks: vi.fn().mockReturnValue([]) }
  app = createApp({ runLogWrite: (line) => runLogWrite.push(line), runObsReaders: [], replay: recordingLoader })
})
afterEach(() => {
  vi.restoreAllMocks()
  delete process.env.DEMO_MODE
  for (const key of Object.keys(REAL_ENV)) delete process.env[key]
})

const run = (body) => request(app).post('/api/flow/run').send(body)
const consoleData = () => request(app).get('/api/console-data').set('Cache-Control', 'no-cache')
async function toDoor() {
  await run({ step: 'sign-in' })
  await run({ step: 'external-agent' })
  await run({ step: 'third-party-exchange' })
  await run({ step: 'concierge-decides', overrides: { intent: 'Show my recent payouts' } })
  await run({ step: 'exchange-payouts' })
}

describe('Console data: no run and executable presets', () => {
  it('returns the seven declared hops and only existing intents/refusal cases before a run', async () => {
    const res = await consoleData()
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toMatchObject({ source: 'mock', workspaceId: 'default', tokens: [], trace: [] })
    expect(res.body.hops.map((hop) => hop.id)).toEqual(STEP_IDS)
    expect(res.body.hops.every((hop) => hop.status === 'not-run')).toBe(true)
    expect(res.body.tokenMessage).toMatch(/No tokens/)

    const actions = res.body.promptCategories.flatMap((category) => category.prompts)
    expect(res.body.promptCategories.map((category) => category.id)).toEqual(['concierge-intents', 'refusal-cases'])
    expect(actions.filter((prompt) => prompt.category === 'concierge-intents').map((prompt) => prompt.intent)).toEqual([
      'Show my recent payouts',
      'Check my account balance',
      'Take a guest payment',
      'Where is my booking?',
    ])
    const refusals = actions.filter((prompt) => prompt.category === 'refusal-cases')
    expect(refusals.map((prompt) => prompt.id)).toEqual([
      'unknown-iss', 'actor-token-type-access', 'no-actor-token', 'skip-concierge', 'other-specialist-tool', 'wrong-door',
    ])
    expect(refusals.every((prompt) => prompt.run && STEP_IDS.includes(prompt.run.step) && prompt.modes.includes('mock'))).toBe(true)
    expect(refusals.filter((prompt) => prompt.run.step === 'third-party-exchange').every((prompt) => prompt.modes.join() === 'mock')).toBe(true)
    for (const preset of refusals) {
      expect(preset.action).toEqual({ method: 'POST', path: '/api/console-data/run', presetId: preset.id })
    }
    expect(refusals.find((prompt) => prompt.id === 'other-specialist-tool').run.overrides.body.arguments).toEqual({ pageSize: 5 })
    expect(refusals.every((prompt) => !prompt.run.overrides.request || prompt.run.overrides.request.headers.Authorization === '<redacted>')).toBe(true)
    expect(JSON.stringify(refusals)).not.toMatch(/\{external_subject_token\}|\{external_actor_token\}|\{basic:/)
    expect(JSON.stringify(res.body)).not.toContain(RAW)
  })

  it('offers no Mock-only third-party refusal preset in Real', () => {
    const source = 'real'
    const mockOnly = ['unknown-iss', 'actor-token-type-access', 'no-actor-token']
    const data = buildConsoleData({ source, workspaceId: 'default', steps: STEP_IDS.map((id, n) => ({ id, n: n + 1, title: id, actors: [] })), runs: [] })
    const ids = data.promptCategories.flatMap((category) => category.prompts).map((preset) => preset.id)
    for (const id of mockOnly) {
      expect(ids).not.toContain(id)
      expect(CONSOLE_PRESETS.find((preset) => preset.id === id)?.modes).toEqual(['mock'])
    }
    expect(ids).toEqual(expect.arrayContaining(['recent-payouts', 'guest-payment', 'skip-concierge', 'other-specialist-tool', 'wrong-door']))
  })

  it('does not mistake an unreadable Mock held token for missing act.sub', async () => {
    const flowModule = await import('../src/flow/orchestrator.js')
    const engine = createMockFlow()
    const issue = engine.issuer.issueAccessToken.bind(engine.issuer)
    let calls = 0
    vi.spyOn(flowModule, 'createFlow').mockReturnValue(engine)
    engine.issuer.issueAccessToken = async (...args) => ++calls === 2 ? 'malformed-token' : issue(...args)
    const observation = []
    app = createApp({ flow: engine, runLog: createRunLog({ write: (line) => observation.push(line) }), runLogWrite: () => {}, runObsReaders: [] })
    await run({ step: 'sign-in' })
    const exchange = await run({ step: 'exchange-payouts', overrides: { refusal: 'skip-concierge' } })
    expect(exchange.body).toMatchObject({ variantOutcome: 'accepted' })
    expect(exchange.body.actClaimPresent).toBeUndefined()
    const door = await run({ step: 'mcp-payouts' })
    expect(door.body).toMatchObject({ variantOutcome: 'unknown', variantChecker: 'lab', refused: { error: 'invalid_token' } })
    expect(door.body.actClaimPresent).toBeUndefined()
    expect(door.body.outcome).not.toContain('act.sub is missing')
    expect(door.body.gatewayTrace[0].trace.decisions).toContainEqual(expect.objectContaining({ id: 'token.decode', outcome: 'fail' }))
    const data = (await consoleData()).body
    expect(data.trace.at(-1)).toMatchObject({ status: 'unclear', detail: { actClaimPresent: null, variantOutcome: 'unknown' } })
    expect(data.hops.find((hop) => hop.id === 'mcp-payouts')).toMatchObject({ status: 'unclear' })
    expect(data.trace.at(-1).reason).toContain('no missing-actor refusal was established')
    expect(observation.at(-1)).toContain('result=unclear')
    expect((await request(app).get('/api/run-observability')).body.rows.find((row) => row.layer === 'gateway')).toMatchObject({ outcome: 'info', detail: { check: 'token.decode', actClaimPresent: null } })
    expect(observation.join('\n')).not.toContain('malformed-token')
  })

  it('does not turn an unreadable Real held-token pre-check into a definite refusal', () => {
    const result = { ok: true, step: 'mcp-payouts', variant: 'skip-concierge', variantOutcome: 'unknown', variantChecker: 'lab', refused: { status: 401, error: 'invalid_token' }, traceNote: 'The lab could not decode this held token; nothing went to the gateway.' }
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: 'r1', source: 'real', stepId: 'mcp-payouts', result }] })
    expect(data.trace[0].status).toBe('unclear')
    expect(data.trace[0].detail.note).not.toMatch(/claim check refused/)
    expect(data.trace[0].detail.note).toMatch(/could not|no .*refusal/i)
    expect(observeStep({ source: 'real', stepId: 'mcp-payouts', result })[0]).toMatchObject({ outcome: 'info', sub: 'unknown', actor: 'unknown' })
  })

  it('honors an explicit unknown variant verdict with a readable Real reply', () => {
    const result = { ok: true, step: 'mcp-payouts', variant: 'skip-concierge', variantOutcome: 'unknown', status: 200, response: { jsonrpc: '2.0', result: {} }, gatewayTrace: [{ status: 200, trace: { source: 'real', response: { status: 200 } } }] }
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: 'unknown', source: 'real', stepId: 'mcp-payouts', result }] })
    expect(data.trace[0]).toMatchObject({ status: 'unclear', detail: { gatewayContacted: true, resultSource: 'gateway' } })
    expect(observeStep({ source: 'real', stepId: 'mcp-payouts', result })[0].outcome).toBe('info')
  })

  it('replays only an exact reviewed recording and performs no Mock execution', async () => {
    recordingLoader.find.mockReturnValue({ source: 'recorded', recordedAt: '2026-12-01', params: {}, hops: [{ n: 1, kind: 'sign-in', from: 'browser', to: 'idp', verdict: 'ok', request: {}, response: {}, source: 'recorded', recordedAt: '2026-12-01' }] })
    const res = await request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts', overrides: { intent: 'client text must not become execution' } })
    expect(res.body.recorded.source).toBe('recorded')
    expect(res.body.executed).toEqual(STEP_IDS.slice(0, 6))
    expect(res.body.data.trace).toEqual([])
    expect(recordingLoader.find).toHaveBeenCalledWith('recent-payouts', {})
  })

  it('isolates a recorded replay from journal and token evidence left by an earlier live run', async () => {
    await request(app).post('/api/console-data/run').send({ presetId: 'no-specialist' })
    expect((await consoleData()).body.trace).not.toEqual([])
    recordingLoader.find.mockReturnValue({ source: 'recorded', recordedAt: '2026-12-01', params: {}, hops: [{ n: 1, kind: 'sign-in', from: 'browser', to: 'idp', verdict: 'ok', request: {}, response: {}, source: 'recorded', recordedAt: '2026-12-01' }] })
    const res = await request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts' })
    expect(res.body.recorded.source).toBe('recorded')
    expect(res.body.data.trace).toEqual([])
    expect(res.body.data.tokens).toEqual([])
  })

  it('returns the selected payouts query through the door and includes its bounded answer rows', async () => {
    const res = await request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts' })
    const terminal = res.body.data.trace.at(-1)
    expect(terminal).toMatchObject({ hopId: 'mcp-payouts', status: 'completed', detail: { request: { tool: 'query_account_payouts' }, result: { status: 200, rows: 5 } } })
    expect(terminal.detail.result.payouts).toHaveLength(5)
    expect(terminal.detail.result.payouts[0]).toMatchObject({ payoutId: 'po_8821', amount: 1840.22, currency: 'USD', account: 'Meridian **8821' })
  })

  it('falls back to real Mock execution when no exact recording exists', async () => {
    const res = await request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts' })
    expect(res.body.pending).toBe(false)
    expect(res.body.recorded).toBeUndefined()
    expect(res.body.executed).toEqual(STEP_IDS.slice(0, 6))
    expect(res.body.data.trace.length).toBeGreaterThan(0)
  })

  it('preserves an unknown intent as an executable no-specialist router case, not a new capability', async () => {
    const res = await run({ step: 'concierge-decides', overrides: { intent: 'Where is my booking?' } })
    expect(res.body.decision).toMatchObject({ matched: false, specialist: null, tool: null })
    const data = (await consoleData()).body
    expect(data.hops.find((hop) => hop.id === 'concierge-decides')).toMatchObject({ status: 'completed', outcome: 'no-specialist' })
    expect(data.trace).toHaveLength(1)
    expect(data.trace[0]).toMatchObject({ hopId: 'concierge-decides', status: 'completed' })
  })
})

describe('Console data: current Mock run', () => {
  it('maps only executed steps and redacts all raw credentials while retaining claims and evidence', async () => {
    await toDoor()
    await run({ step: 'mcp-payouts' })
    const data = (await consoleData()).body
    expect(data.hops.filter((hop) => hop.status === 'completed').map((hop) => hop.id)).toEqual(STEP_IDS.slice(0, 6))
    expect(data.hops.find((hop) => hop.id === 'delegation-chain').status).toBe('not-run')
    expect(data.tokens.map((token) => token.hopId)).toEqual(['sign-in', 'third-party-exchange', 'exchange-payouts'])
    expect(data.tokens.every((token) => token.redacted && token.raw === null && token.source === 'mock')).toBe(true)
    expect(data.tokens[2].claims).toMatchObject({ aud: 'meridian-payouts-rs', act: { sub: 'meridian-concierge' } })
    expect(data.trace).toHaveLength(6)
    expect(data.trace.at(-1).detail.gatewayTrace[0].trace.decisions.length).toBeGreaterThan(0)
    const serialized = JSON.stringify(data)
    const captured = (await request(app).get('/api/flow/captured')).body.tokens
    expect(captured).toHaveLength(3)
    for (const token of captured) expect(serialized).not.toContain(token.raw)
    expect(serialized).not.toMatch(/client_secret|codeVerifier|externalSubjectToken|externalActorToken/)
    expect(serialized).not.toContain('{basic:meridian-concierge}')
    expect(serialized).not.toContain('{person_password}')
  })

  it('1: attaches only the matching bounded redacted tokens to each trace entry', async () => {
    await toDoor()
    const data = (await consoleData()).body
    expect(data.trace).toHaveLength(5)
    for (const hopId of ['sign-in', 'third-party-exchange', 'exchange-payouts']) {
      const entry = data.trace.findLast((item) => item.hopId === hopId)
      expect(entry.tokens).toHaveLength(1)
      expect(entry.tokens[0]).toMatchObject({ hopId, redacted: true, raw: null })
      const active = data.tokens.find((token) => token.hopId === hopId)
      expect(entry.tokens[0]).toEqual({ ...active, id: `${entry.id}-${hopId}` })
    }
    for (const hopId of ['external-agent', 'concierge-decides']) expect(data.trace.find((item) => item.hopId === hopId).tokens).toEqual([])
    const raw = (await request(app).get('/api/flow/captured')).body.tokens.map((token) => token.raw)
    expect(JSON.stringify(data.trace)).not.toContain(raw[0])
  })

  it('6: shows the actual safe exchange request and status, never the Console wrapper call', async () => {
    await toDoor()
    const data = (await consoleData()).body
    const exchange = data.trace.find((entry) => entry.hopId === 'third-party-exchange')
    expect(exchange.detail.request).toMatchObject({ method: 'POST', grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: '<redacted>', actor_token: '<redacted>' })
    expect(exchange.detail.response).toMatchObject({ status: 200 })
    expect(data.trace.find((entry) => entry.hopId === 'external-agent').detail.renewsChain).toBeUndefined()
    expect(JSON.stringify(data)).not.toContain('/api/console-data/run.mock-')
    expect(exchange.detail.request).toHaveProperty('audience', 'meridian-concierge')
    expect(data.trace.find((entry) => entry.hopId === 'exchange-payouts').detail.request).not.toHaveProperty('actor_token')
    expect(data.trace.find((entry) => entry.hopId === 'exchange-payouts').detail.request).toHaveProperty('audience', 'meridian-payouts-rs')
    const serialized = JSON.stringify(data.trace)
    expect(serialized).not.toContain('client_secret')
    expect(serialized).not.toContain('https://auth.pingone.test')
  })

  it('6: projects the accepted omitted-actor Mock variant, its actual fields and returned claims', async () => {
    await request(app).post('/api/console-data/run').send({ presetId: 'no-actor-token' })
    const data = (await consoleData()).body
    const guard = data.trace.at(-1)
    expect(guard.hopId).toBe('third-party-exchange')
    expect(guard).toMatchObject({ status: 'completed', reason: /accepted as expected.*token without act/i })
    expect(guard.detail).toMatchObject({ variant: 'no-actor-token', variantOutcome: 'accepted', actClaimPresent: false, variantClaims: { sub: 'jordan' } })
    expect(guard.detail.variantClaims).not.toHaveProperty('act')
    expect(guard.detail.experiment).toMatchObject({ id: 'no-actor-token', exchangeAccepted: true, actClaimPresent: false, claims: { sub: 'jordan' } })
    expect(guard.detail.request).not.toHaveProperty('actor_token')
    expect(guard.detail.request).not.toHaveProperty('actor_token_type')
    expect(guard.detail.request).toMatchObject({ subject_token: '<redacted>', audience: 'meridian-concierge' })
  })

  it('6: bounds actual MCP arguments without copying free-form or credential-shaped values', () => {
    for (const source of ['mock', 'real']) {
      const data = buildConsoleData({ source, workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: 'step-1', source, stepId: 'mcp-payouts', result: { ok: true, step: 'mcp-payouts', status: 200, request: { body: { tool: 'query_account_payouts', arguments: { pageSize: 10, guest: 'raw-credential', reference: RAW } } } } }] })
      expect(data.trace[0].detail.request.arguments).toEqual({ pageSize: 10 })
      expect(JSON.stringify(data)).not.toContain(RAW)
      expect(JSON.stringify(data)).not.toContain('raw-credential')
    }
    const defaults = (runs) => buildConsoleData({ source: 'mock', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs }).trace[0].detail.request.arguments
    expect(defaults([{ id: 'step-1', source: 'mock', stepId: 'mcp-payouts', result: { ok: false, step: 'mcp-payouts', response: {} }, overrides: { arguments: { amount: RAW } } }])).toEqual({ pageSize: 5 })
    expect(defaults([{ id: 'step-1', source: 'mock', stepId: 'mcp-payouts', result: { ok: false, step: 'mcp-payouts', response: {} }, overrides: { tool: 'take_guest_payment', arguments: { amount: 12.5, reference: RAW } } }])).toEqual({ amount: 12.5, currency: 'USD' })
  })

  it('6: uses the received door status for an unreadable Real tool reply, not a guessed allowed status', () => {
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: '1', source: 'real', stepId: 'mcp-payouts', result: { ok: false, step: 'mcp-payouts', status: 503, response: { error: 'unavailable' }, gatewayTrace: [{ status: 503, trace: { source: 'real' } }] } }] })
    expect(data.trace[0]).toMatchObject({ status: 'unclear', detail: { request: { method: 'POST', tool: 'query_account_payouts', arguments: { pageSize: 5 } }, response: { status: 503 } } })
    expect(data.trace[0].detail.response.access_token).toBeUndefined()
  })

  it('keeps a meaningful refusal explanation instead of replacing it with an unreadable-reply fallback', () => {
    const data = buildConsoleData({ source: 'mock', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: '1', source: 'mock', stepId: 'mcp-payouts', result: { ok: false, step: 'mcp-payouts', status: 403, response: {} } }] })
    expect(data.trace[0]).toMatchObject({ status: 'refused', reason: 'The lab or door refused this tool call.' })
  })

  it('marks an actual refusal at its hop and never lights the downstream delegation hop', async () => {
    await toDoor()
    await run({ step: 'mcp-payouts', overrides: { body: { door: 'meridian-payouts', token: '{token:person}', tool: 'query_account_payouts', arguments: {} } } })
    const data = (await consoleData()).body
    expect(data.hops.find((hop) => hop.id === 'mcp-payouts')).toMatchObject({ status: 'refused', reason: expect.stringMatching(/act\.sub/) })
    expect(data.hops.find((hop) => hop.id === 'delegation-chain').status).toBe('not-run')
    expect(data.trace.at(-1)).toMatchObject({ hopId: 'mcp-payouts', status: 'refused' })
    expect(data.trace.at(-1).detail.refused).toMatchObject({ status: 401 })
  })

  it('Reset and mode changes never expose stale run data', async () => {
    Object.assign(process.env, REAL_ENV)
    await toDoor()
    expect((await consoleData()).body.trace).toHaveLength(5)
    expect((await request(app).post('/api/mode').send({ mode: 'real' })).status).toBe(200)
    expect((await consoleData()).body).toMatchObject({ source: 'real', trace: [], tokens: [] })
    expect((await request(app).post('/api/mode').send({ mode: 'mock' })).status).toBe(200)
    const invalidated = (await consoleData()).body
    expect(invalidated.trace.map((entry) => entry.hopId)).toEqual(['sign-in'])
    expect(invalidated.trace[0].status).toBe('unclear')
    expect(invalidated.hops.filter((hop) => hop.id !== 'sign-in').every((hop) => hop.status === 'not-run')).toBe(true)
    expect(invalidated.tokens).toEqual([])
    await request(app).post('/api/flow/reset')
    expect((await consoleData()).body).toMatchObject({ trace: [], tokens: [] })
  })

  it('starts a fresh token chain on a successful repeated sign-in, without changing Details captures', async () => {
    await toDoor()
    expect((await consoleData()).body.tokens).toHaveLength(3)
    await run({ step: 'sign-in' })
    const data = (await consoleData()).body
    expect(data.trace.map((entry) => entry.hopId)).toEqual(['sign-in'])
    expect(data.tokens.map((token) => token.hopId)).toEqual(['sign-in'])
    expect(data.hops.find((hop) => hop.id === 'mcp-payouts').status).toBe('not-run')
    expect((await request(app).get('/api/flow/captured')).body.tokens).toHaveLength(4)
  })

  it('scopes Console evidence to the requested workspace', async () => {
    await toDoor()
    const other = () => request(app).get('/api/console-data').set('x-workspace', 'second')
    expect((await other()).body).toMatchObject({ workspaceId: 'second', tokens: [], trace: [] })
    await request(app).post('/api/flow/run').set('x-workspace', 'second').send({ step: 'sign-in' })
    expect((await other()).body.trace.map((entry) => entry.hopId)).toEqual(['sign-in'])
    expect((await other()).body.tokens.map((token) => token.hopId)).toEqual(['sign-in'])
    expect((await consoleData()).body.trace).toHaveLength(5)
  })

  it('rechecks the workspace boundary when a queued request actually executes', async () => {
    // An already queued mode switch cannot be followed by a cancellable request:
    // enqueue deliberately returns execution_cancelled for that ordering.
    Object.assign(process.env, REAL_ENV, { DEMO_MODE: 'mock' })
    const experiments = ['unknown-iss', 'actor-token-type-access', 'no-actor-token', 'skip-concierge', 'other-specialist-tool', 'wrong-door']
    for (const presetId of experiments) {
      const refused = await request(app).post('/api/console-data/run').set('x-workspace', 'other').send({ presetId })
      expect(refused.body).toMatchObject({ status: 409, variant: presetId, variantOutcome: 'unknown', response: { error: 'experiment_workspace_unsupported' } })
    }
    expect((await request(app).get('/api/console-data').set('x-workspace', 'other')).body.trace).toEqual([])
  })

  it('executes all five refusal presets at their real refusal hop', async () => {
    const actions = (await consoleData()).body.promptCategories.find((category) => category.id === 'refusal-cases').prompts.filter((action) => action.id !== 'no-actor-token')
    expect(actions).toHaveLength(5)
    for (const action of actions) {
      await request(app).post('/api/flow/reset')
      const res = await request(app).post('/api/console-data/run').send({ presetId: action.id })
      expect(res.status, action.id).toBe(200)
      expect(res.body, action.id).toMatchObject({ presetId: action.id, step: action.run.step, pending: false })
      expect(res.body.executed, action.id).toContain(action.run.step)
      const data = (await consoleData()).body
      expect(data.hops.find((hop) => hop.id === action.run.step), action.id).toMatchObject({ status: 'refused', reason: expect.stringMatching({
        'unknown-iss': /authorization server refused/i,
        'actor-token-type-access': /access_token is refused/i,
        'skip-concierge': /^The Mock lab's own claim check refused.*act\.sub/,
        'other-specialist-tool': /^The Mock lab's simulated local claim check refused.*tool_not_allowed/,
        'wrong-door': /^The Mock lab's simulated local claim check refused.*insufficient_scope/,
      }[action.id]) })
    }
  })

  it('shows the redacted actor pair used by an unknown-issuer exchange', async () => {
    const res = await request(app).post('/api/console-data/run').send({ presetId: 'unknown-iss' })
    expect(res.status).toBe(200)
    const entry = res.body.data.trace.at(-1)
    expect(entry).toMatchObject({ hopId: 'third-party-exchange', status: 'refused', detail: { variant: 'unknown-iss', variantOutcome: 'refused' } })
    expect(entry.detail.request).toMatchObject({ subject_token: '<redacted>', actor_token: '<redacted>', actor_token_type: 'urn:ietf:params:oauth:token-type:jwt', subject_token_type: 'urn:ietf:params:oauth:token-type:jwt' })
    expect(JSON.stringify(entry)).not.toContain('unregistered-issuer.invalid')
  })

  it('restores working Mock third-party and payouts exchanges after a repeated sign-in', async () => {
    await toDoor()
    await run({ step: 'sign-in' })
    const thirdParty = await run({ step: 'third-party-exchange' })
    const payouts = await run({ step: 'exchange-payouts' })
    expect(thirdParty.body).toMatchObject({ ok: true, status: 200 })
    expect(thirdParty.body.response.access_token).toBeTruthy()
    expect(payouts.body).toMatchObject({ ok: true, status: 200 })
    expect(payouts.body.response.access_token).toBeTruthy()
    const data = (await consoleData()).body
    expect(data.hops.find((hop) => hop.id === 'third-party-exchange').status).toBe('completed')
    expect(data.hops.find((hop) => hop.id === 'exchange-payouts').status).toBe('completed')
    expect(data.tokens.map((token) => token.hopId)).toEqual(['sign-in', 'third-party-exchange', 'exchange-payouts'])
  })

  it('retains verified preset IDs and bounded journal IDs for restoration, then clears them on Reset', async () => {
    const executed = await request(app).post('/api/console-data/run').send({ presetId: 'guest-payment' })
    expect(executed.status).toBe(200)
    const restored = (await consoleData()).body
    expect(restored.presetRuns).toEqual([{
      presetId: 'guest-payment',
      journalIds: executed.body.journalIds,
    }])
    expect(restored.presetRuns[0].journalIds.length).toBeGreaterThan(0)
    expect(restored.presetRuns[0].journalIds.every((id) => restored.trace.some((entry) => entry.id === id))).toBe(true)
    expect(JSON.stringify(restored.presetRuns)).not.toContain('Take a guest payment')
    expect(JSON.stringify(restored)).not.toContain(RAW)
    await request(app).post('/api/flow/reset')
    expect((await consoleData()).body.presetRuns).toEqual([])
  })

  it('preserves the guest-payment intent through its refusal chain and skips no executed exchange', async () => {
    const res = await request(app).post('/api/console-data/run').send({ presetId: 'guest-payment' })
    expect(res.status).toBe(200)
    expect(res.body.data.trace).toContainEqual(expect.objectContaining({ hopId: 'concierge-decides', detail: expect.objectContaining({ request: expect.objectContaining({ intent: 'Take a guest payment' }), decision: expect.objectContaining({ tool: 'take_guest_payment' }) }) }))
    expect(res.body.data.trace.at(-1)).toMatchObject({ hopId: 'mcp-payouts', status: 'refused', detail: { request: { tool: 'take_guest_payment' }, variantOutcome: 'refused' } })
    expect(res.body.data.trace.at(-1).reason).toMatch(/tool_not_allowed/)
    expect(res.body.executed).not.toContain('skip')
    expect(res.body.presetId).toBe('guest-payment')
  })

  it('executes all four router presets through the fixed-ID action, without trusting caller overrides', async () => {
    for (const action of CONSOLE_PRESETS.filter((preset) => preset.category === 'concierge-intents')) {
      await request(app).post('/api/flow/reset')
      const res = await request(app).post('/api/console-data/run').send({ presetId: action.id, overrides: { intent: 'Take a guest payment' }, step: 'mcp-payouts' })
      expect(res.status).toBe(200)
      expect(res.body.executed).toEqual(action.id === 'no-specialist'
        ? ['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides']
        : [...STEP_IDS.slice(0, 6)])
      expect(res.body.data.trace.at(-1).hopId).toBe(action.id === 'no-specialist' ? 'concierge-decides' : 'mcp-payouts')
      const decision = res.body.data.trace.find((entry) => entry.hopId === 'concierge-decides').detail.decision
      expect(decision.matched, action.id).toBe(action.id !== 'no-specialist')
      expect(decision.tool, action.id).toBe(['recent-payouts', 'account-balance'].includes(action.id) ? 'query_account_payouts' : ['guest-payment'].includes(action.id) ? 'take_guest_payment' : null)
      expect(JSON.stringify(res.body)).not.toMatch(/\{basic:|\{external_|\{person_password\}/)
    }
  })

  it('retains a valid Mock chain when a preset reuses its existing external generation', async () => {
    await toDoor()
    await run({ step: 'mcp-payouts' })
    const before = (await consoleData()).body
    const captures = (await request(app).get('/api/flow/captured')).body
    const res = await request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts' })
    expect(res.body.pending).toBe(false)
    expect(res.body.data.runId).not.toBe(before.runId)
    expect(res.body.data.trace.map((entry) => entry.hopId)).toEqual(STEP_IDS.slice(0, 6))
    expect(res.body.data.hops.find((hop) => hop.id === 'mcp-payouts').status).toBe('completed')
    expect(res.body.data.tokens.map((token) => token.hopId)).toEqual(['sign-in', 'third-party-exchange', 'exchange-payouts'])
    const afterCaptures = (await request(app).get('/api/flow/captured')).body
    expect(afterCaptures.tokens.slice(0, captures.tokens.length)).toEqual(captures.tokens)
    expect(afterCaptures.tokens.slice(captures.tokens.length).map((token) => token.label)).toEqual(['Third-party exchange: external agent -> domain token', 'Exchange: concierge -> payouts'])
    expect(res.body.data.trace.filter((entry) => entry.hopId === 'third-party-exchange')).toHaveLength(1)
    const tokenTraces = res.body.data.trace.filter((entry) => entry.tokens.length)
    expect(tokenTraces.map((entry) => entry.hopId)).toEqual(['sign-in', 'third-party-exchange', 'exchange-payouts'])
    for (const entry of tokenTraces) expect(entry.tokens[0].id).toBe(`${entry.id}-${entry.hopId}`)
    expect(tokenTraces.at(-1).tokens[0]).toEqual({ ...res.body.data.tokens.find((token) => token.hopId === 'exchange-payouts'), id: tokenTraces.at(-1).tokens[0].id })
  })

  it('restores only the latest Mock preset after a refusal and a normal prompt', async () => {
    const refused = await request(app).post('/api/console-data/run').send({ presetId: 'wrong-door' })
    const clean = await request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts' })
    const restored = (await consoleData()).body
    expect(restored.runId).toBe(clean.body.data.runId)
    expect(restored.runId).not.toBe(refused.body.data.runId)
    expect(restored.trace).toEqual(clean.body.data.trace)
    expect(restored.trace.every((entry) => entry.status !== 'refused')).toBe(true)
    expect(restored.trace.at(-1)).toMatchObject({ hopId: 'mcp-payouts', status: 'completed' })
    expect(restored.tokens.map((token) => token.hopId)).toEqual(['sign-in', 'third-party-exchange', 'exchange-payouts'])
  })

  it('names the wrong door in the projected experiment request', async () => {
    const res = await request(app).post('/api/console-data/run').send({ presetId: 'wrong-door' })
    expect(res.status).toBe(200)
    expect(res.body.data.trace.at(-1).detail.request).toMatchObject({ method: 'POST', door: 'meridian-payments', tool: 'query_account_payouts' })
    expect(res.body.data.trace.at(-1).detail.request.door).not.toBe('meridian-payouts')
    const hop = evidenceForTrace(res.body.data, res.body.journalIds).at(-1)
    expect(hop.from).toBe('PingAir payments specialist')
    expect(hop.to).toBe('Privilege door')
  })

  it.each(['unknown-iss', 'actor-token-type-access', 'no-actor-token', 'skip-concierge', 'other-specialist-tool', 'wrong-door'])('rejects %s in a non-default workspace before executing or recording a prerequisite', async (presetId) => {
    const before = (await consoleData()).body
    const res = await request(app).post('/api/console-data/run').set('x-workspace', 'other').send({ presetId })
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ ok: false, status: 409, variant: presetId, variantOutcome: 'unknown', response: { error: 'experiment_workspace_unsupported' } })
    expect((await request(app).get('/api/console-data').set('x-workspace', 'other')).body).toEqual({ ...before, workspaceId: 'other' })
    expect(runLogWrite).toEqual([])
  })

  it('refuses an unknown, foreign-mode, or malformed preset ID without executing anything', async () => {
    for (const body of [{}, { presetId: 'not-a-preset' }, { presetId: 'sign-in' }, { presetId: 'actor-token-type-access' }]) {
      const res = await request(app).post('/api/console-data/run').send(body)
      expect(res.status).toBe(body.presetId === 'actor-token-type-access' ? 200 : 404)
      if (body.presetId === 'actor-token-type-access') expect(res.body.data.trace.at(-1).status).toBe('refused')
      else expect(res.body).toEqual({ error: 'unknown_console_preset' })
    }
  })

  it('reads data without executing another hop or replacing any existing response', async () => {
    await run({ step: 'sign-in' })
    const before = await run({ step: 'concierge-decides', overrides: { intent: 'Check my account balance' } })
    const trace = (await consoleData()).body.trace
    await consoleData()
    expect((await consoleData()).body.trace).toEqual(trace)
    expect(before.body.decision).toMatchObject({ matched: true, tool: 'query_account_payouts' })
  })
})

describe('Console token evidence projection', () => {
  it('forwards every already redacted claim, including expiry, without private claims or raw credentials', () => {
    const token = { label: 'Sign in', decoded: { iss: 'https://issuer.example', sub: 'jordan', aud: 'meridian-web', scope: 'read', act: { sub: 'external-agent' }, client_id: 'meridian-web', agent_id: 'agent-stub', exp: 1900000000, iat: 1899990000, nbf: 1899989999, private_key: 'never-forward' } }
    const data = buildConsoleData({ source: 'mock', workspaceId: 'default', steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }, { id: 'exchange-payouts', n: 5, title: 'Exchange concierge payouts', actors: [] }], runs: [{ id: 'token-1', source: 'mock', stepId: 'sign-in', newTokens: [token], result: { ok: true, step: 'sign-in', status: 200, response: { access_token: RAW } } }, { id: 'token-2', source: 'mock', stepId: 'exchange-payouts', newTokens: [{ ...token, label: 'Exchange: concierge -> payouts', role: 'payouts-specialist' }], result: { ok: true, step: 'exchange-payouts', status: 200, response: { access_token: RAW } } }] })
    const claims = data.trace[0].tokens[0].claims
    expect(claims).toMatchObject({ exp: 1900000000, aud: 'meridian-web', act: { sub: 'external-agent' } })
    expect(claims).not.toHaveProperty('private_key')
    const hop = evidenceForTrace(data, ['token-1'])[0]
    expect(hop).toMatchObject({ from: 'Jordan Ellis', to: 'Northbridge identity issuer' })
    expect(hop.response.body.person.claims).toEqual(claims)
    expect(hop.request.body.subject_token).toMatchObject({ payload: claims, header: { typ: 'redacted-token-evidence', status: expect.stringMatching(/withheld.*no signing algorithm is reported/) } })
    // Finding 8: the redacted token chain retains its safe claims and expiry.
    const exchange = evidenceForTrace(data, ['token-1', 'token-2']).find((step) => step.kind === 'token-exchange')
    expect(exchange.response.body['payouts-specialist'].claims).toEqual(claims)
    expect(exchange.request.body.subject_token).toMatchObject({ raw: null, redacted: true, header: { typ: 'redacted-token-evidence', status: expect.stringMatching(/withheld/) }, payload: claims })
    expect(exchange).toMatchObject({ from: 'PingAir concierge', to: 'Northbridge identity issuer' })
    const thirdParty = buildConsoleData({ source: 'mock', workspaceId: 'default', steps: [], runs: [{ id: 'token-1', source: 'mock', stepId: 'sign-in', newTokens: [token], result: { ok: true, step: 'sign-in', status: 200, response: { access_token: RAW } } }, { id: 'token-3', source: 'mock', stepId: 'third-party-exchange', newTokens: [{ ...token, label: 'Third-party exchange: external agent -> domain token' }], result: { ok: true, step: 'third-party-exchange', status: 200, response: { access_token: RAW } } }] })
    const actorExchange = evidenceForTrace(thirdParty, ['token-1', 'token-3']).find((step) => step.kind === 'actor-token')
    expect(actorExchange.request.body).toMatchObject({ subject_token: { raw: null, redacted: true, payload: claims }, actor_token: { raw: null, redacted: true, payload: claims } })
    expect(JSON.stringify(actorExchange)).not.toContain('subject_token_redacted')
    const later = { ...thirdParty, trace: [...thirdParty.trace, { ...thirdParty.trace[0], id: 'later-sign-in', tokens: [{ ...token, claims: { ...claims, sub: 'later-person' } }] }] }
    expect(evidenceForTrace(later, ['token-1', 'token-3', 'later-sign-in']).find((step) => step.kind === 'actor-token').request.body.subject_token.payload.sub).toBe('jordan')
    expect(hop.response.body.person_token).toBe('<redacted>')
    expect(JSON.stringify(hop)).not.toContain(RAW)
    expect(JSON.stringify(hop)).not.toContain('never-forward')
  })
})

describe('Console data boundary cases', () => {
  it('projects the allow-listed door of a Real refusal, without trusting arbitrary door text', () => {
    for (const [requested, expected] of [['meridian-payments', 'meridian-payments'], ['not-a-door', 'meridian-payouts']]) {
      const data = buildConsoleData({
        source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }],
        runs: [{ id: 'real-door', source: 'real', stepId: 'mcp-payouts', overrides: { body: { door: requested } }, result: { ok: true, step: 'mcp-payouts', status: 403, response: { error: 'insufficient_scope' }, refused: { error: 'insufficient_scope' }, traceNote: 'Local claim check refused.' } }],
      })
      expect(data.trace[0].detail.request.door).toBe(expected)
    }
  })

  it('allow-lists returned experiment claims at the direct flow and Console evidence boundaries', async () => {
    const { noActorEvidence } = await import('../src/flow/noActor.js')
    const raw = `header.${Buffer.from(JSON.stringify({ sub: 'jordan', secret: 'must-not-cross', private_key: 'must-not-cross', act: { sub: null, jwk: 'must-not-cross' }, iss: 'https://issuer.example/private?token=must-not-cross' })).toString('base64url')}.signature`
    expect(noActorEvidence(raw)).toEqual({ variantClaims: { sub: 'jordan', act: { sub: null }, iss: 'https://issuer.example/private' }, actClaimPresent: true })
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'third-party-exchange', n: 3, title: 'Exchange', actors: [] }], runs: [{ id: 'no-act', source: 'real', stepId: 'third-party-exchange', result: { ok: true, step: 'third-party-exchange', variant: 'no-actor-token', variantOutcome: 'accepted', ...noActorEvidence(raw), status: 200 } }] })
    expect(JSON.stringify(data)).not.toContain('must-not-cross')
    expect(data.trace[0].detail.variantClaims).toEqual({ sub: 'jordan', act: { sub: null }, iss: 'https://issuer.example/private' })
  })

  it('accepts an omitted actor but rejects a supplied actor without its JWT type in the Mock issuer', async () => {
    const { createIssuer } = await import('../../stub-issuer/issuer.mjs')
    const issuer = createIssuer()
    expect(issuer.validateThirdPartyExchange({})).toBeNull()
    expect(issuer.validateThirdPartyExchange({ actor_token: 'actor', actor_token_type: 'urn:ietf:params:oauth:token-type:jwt' })).toBeNull()
    expect(issuer.validateThirdPartyExchange({ actor_token: 'actor' })).toEqual({ status: 400, error: 'invalid_request', error_description: 'actor_token_type must be urn:ietf:params:oauth:token-type:jwt.' })
  })

  it('projects a Real gateway allowed variant with its bounded claims', () => {
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: 'allowed', source: 'real', stepId: 'mcp-payouts', result: { ok: true, step: 'mcp-payouts', variant: 'skip-concierge', variantOutcome: 'allowed', variantChecker: 'gateway', variantClaims: { sub: 'jordan', private_key: 'must-not-cross' }, status: 200, response: { result: {} }, gatewayTrace: [{ status: 200, trace: { source: 'real' } }] } }] })
    expect(data.trace[0]).toMatchObject({ status: 'completed', detail: { variant: 'skip-concierge', variantOutcome: 'allowed', variantChecker: 'gateway', variantClaims: { sub: 'jordan' } } })
    expect(JSON.stringify(data)).not.toContain('must-not-cross')
  })

  it('projects the actual Real fixed-refusal actor fields', () => {
    for (const [refusal, actorFields] of [
      ['no-actor-token', {}],
      ['actor-token-type-access', { actor_token_type: 'urn:ietf:params:oauth:token-type:access_token', actor_token: '<redacted>' }],
    ]) {
      const data = buildConsoleData({
        source: 'real', workspaceId: 'default', steps: [{ id: 'third-party-exchange', n: 3, title: 'Exchange', actors: [] }],
        runs: [{ id: refusal, source: 'real', stepId: 'third-party-exchange', overrides: { refusal }, result: { ok: false, step: 'third-party-exchange', variant: refusal, variantOutcome: 'refused', refused: true, status: 400, response: { error: 'invalid_request' } } }],
      })
      expect(data.trace[0].status).toBe('refused')
      expect(data.trace[0].detail.request).toMatchObject({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: '<redacted>', ...actorFields,
      })
      expect(Object.hasOwn(data.trace[0].detail.request, 'actor_token_type')).toBe(refusal !== 'no-actor-token')
      expect(Object.hasOwn(data.trace[0].detail.request, 'actor_token')).toBe(refusal !== 'no-actor-token')
    }
  })

  it('keeps an unestablished Real exchange variant outcome unclear, not refused', () => {
    const data = buildConsoleData({
      source: 'real', workspaceId: 'default', steps: [{ id: 'third-party-exchange', n: 3, title: 'Exchange', actors: [] }],
      runs: [{ id: 'unknown', source: 'real', stepId: 'third-party-exchange', overrides: { refusal: 'no-actor-token' }, result: { ok: false, step: 'third-party-exchange', variant: 'no-actor-token', variantOutcome: 'unknown', refused: false, status: 400, response: { error: 'invalid_client' } } }],
    })
    expect(data.trace[0].status).toBe('unclear')
    expect(data.trace[0].reason).toBe('This experiment could not be tested from the current run state. No upstream permit or refusal was reported.')
    expect(data.hops[0].status).toBe('unclear')
    expect(data.trace[0].detail.response).toEqual({ status: 400 })
  })

  it('bounds hostile values, handles malformed captures, and keeps nested sensitive keys redacted', () => {
    const data = buildConsoleData({
      source: 'mock', workspaceId: 'default', steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }],
      runs: [{ id: 'step-1', at: new Date().toISOString(), source: 'mock', stepId: 'sign-in', newTokens: [{ label: 'Sign in', raw: 'opaque-credential', decoded: { sub: 'jordan', session_id: 'discard-this' } }], result: { ok: true, step: 'sign-in', request: { headers: { Authorization: `Bearer ${RAW}` }, evidence: `<script>Bearer opaque-credential ${'x'.repeat(10000)}</script>` }, response: { access_token: RAW, nested: { client_secret: 'discard-this' } } } }],
    })
    const serialized = JSON.stringify(data)
    expect(serialized).not.toContain(RAW)
    expect(serialized).not.toContain('discard-this')
    expect(serialized).toContain('<redacted>')
    expect(serialized).not.toContain('opaque-credential')
    expect(data.tokens[0].claims.session_id).toBeUndefined()
    expect(data.tokens).toHaveLength(1)
    expect(data.trace[0]).toMatchObject({ hopId: 'sign-in', status: 'completed' })
    expect(data.trace[0].detail).toMatchObject({ request: { grant_type: 'password', redacted: true } })
    expect(data.trace[0].detail.response).toBeUndefined()
  })

  it('1: exposes only typed, bounded token claims and never deep-copies nested values', () => {
    const secrets = 'a-secret-that-must-not-cross-the-claim-boundary'
    const [token] = consoleTokens([{ label: 'Sign in', raw: secrets, decoded: {
      sub: { value: secrets },
      act: { sub: 'meridian-concierge', client_id: 'concierge-client', jwk: { d: secrets }, nested: secrets },
      aud: ['meridian-payouts-rs', 42, { value: secrets }],
      scope: `openid ${secrets}`,
      agent_id: { value: secrets },
      client_id: ['not-a-string', secrets],
      iss: `https://issuer.example/env/as?secret=${secrets}#${secrets}`,
      exp: 1234567890, iat: '1234567890', nbf: Infinity,
      nonce: secrets, sid: secrets, jti: secrets, azp: secrets,
    }, changed: ['act', 'nonce', 'jti'] }], 'real')
    expect(token.claims).toEqual({
      act: { sub: 'meridian-concierge', client_id: 'concierge-client' },
      aud: ['meridian-payouts-rs'],
      scope: `openid ${secrets}`,
      iss: 'https://issuer.example/env/as',
      exp: 1234567890,
    })
    expect(token.changed).toEqual(['act'])
    expect(JSON.stringify(token)).not.toContain('jwk')
    expect(Object.values(token.claims).filter((value) => typeof value === 'string').every((value) => value.length <= 500)).toBe(true)
    expect(consoleTokens([{ label: 'Sign in', decoded: { sub: 'x'.repeat(201), scope: 's'.repeat(501), agent_id: 'agent-1' } }], 'real')[0].claims).toEqual({ sub: 'x'.repeat(200), scope: 's'.repeat(500), agent_id: 'agent-1' })
  })

  it('keeps Real pi.flow opening as awaiting-input and an HTTP-200 JSON-RPC error as refused', () => {
    const data = buildConsoleData({
      source: 'real', workspaceId: 'default',
      steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }, { id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }],
      runs: [
        { id: 'step-1', source: 'real', stepId: 'sign-in', result: { ok: true, step: 'sign-in', piFlow: { id: 'flow-stub', status: 'USERNAME_PASSWORD_REQUIRED' } } },
        { id: 'step-2', source: 'real', stepId: 'mcp-payouts', result: { ok: true, step: 'mcp-payouts', status: 200, response: { jsonrpc: '2.0', error: { message: 'Stub policy refusal' } }, gatewayTrace: [{ status: 200, trace: { source: 'real' } }] } },
      ],
    })
    expect(data.hops.find((hop) => hop.id === 'sign-in').status).toBe('awaiting-input')
    expect(data.hops.find((hop) => hop.id === 'mcp-payouts')).toMatchObject({ status: 'refused', reason: 'The door returned an error for this tool call.' })
    expect(data.trace[1].status).toBe('refused')
    expect(data.trace[1].reason).toBe('The door returned an error for this tool call.')
    expect(JSON.stringify(data)).not.toContain('flow-stub')
    expect(JSON.stringify(data)).not.toContain('Stub policy refusal')
  })

  it('bounds each journal group without evicting another mode or workspace', () => {
    const log = createRunLog({ write: () => {} })
    for (let n = 0; n < 101; n++) log.recordStep({ source: 'mock', stepId: 'concierge-decides', result: { ok: true, step: 'concierge-decides', decision: { matched: true } }, workspaceId: 'default' })
    expect(log.stepsForSource('mock')).toMatchObject({ entries: [], truncated: true })
    log.recordStep({ source: 'mock', stepId: 'sign-in', result: { ok: true, step: 'sign-in', status: 200, response: { access_token: RAW } } })
    expect(log.stepsForSource('mock').entries).toHaveLength(1)
    expect(log.stepsForSource('mock').runId).toBe(log.stepsForSource('mock').entries[0].runId)
    log.recordStep({ source: 'mock', stepId: 'concierge-decides', result: { ok: true, step: 'concierge-decides' }, workspaceId: 'other' })
    log.recordStep({ source: 'real', stepId: 'sign-in', result: { ok: true, step: 'sign-in', piFlow: { id: 'stub' } } })
    expect(log.stepsForSource('mock').entries).toHaveLength(1)
    expect(log.stepsForSource('mock', 'other').entries).toHaveLength(1)
    expect(log.stepsForSource('real').entries).toHaveLength(1)
    for (let n = 0; n < 102; n++) log.recordStep({ source: 'real', stepId: 'concierge-decides', result: { ok: true, step: 'concierge-decides' } })
    expect(log.stepsForSource('real').truncated).toBe(true)
    expect(log.stepsForSource('real').entries).toHaveLength(2)
    expect(log.stepsForSource('real').entries.every((entry) => entry.runId === log.stepsForSource('real').runId)).toBe(true)
    expect(log.stepsForSource('mock').entries).toHaveLength(1)
  })

  it('keeps a failed renewed sign-in with the run whose evidence still exists', async () => {
    await run({ step: 'sign-in' })
    await run({ step: 'external-agent' })
    await run({ step: 'third-party-exchange' })
    const data = (await consoleData()).body
    expect(data.trace.filter((entry) => entry.hopId === 'sign-in')).toHaveLength(1)
    expect(data.hops.find((hop) => hop.id === 'third-party-exchange').status).toBe('completed')

    const failed = await run({ step: 'sign-in', overrides: { request: { url: 'http://127.0.0.1:1/not-an-issuer' } } })
    expect(failed.body.ok).toBe(false)
    const after = (await consoleData()).body
    expect(after.runId).toBe(data.runId)
    expect(after.hops.find((hop) => hop.id === 'third-party-exchange').status).toBe('completed')
  })

  it('starts a new run on an overlapping completed sign-in, without leaving raw tokens in the journal projection', () => {
    const log = createRunLog({ write: () => {} })
    log.recordStep({ source: 'mock', stepId: 'sign-in', result: { ok: true, step: 'sign-in', status: 200, response: { access_token: RAW } } })
    log.recordStep({ source: 'mock', stepId: 'concierge-decides', result: { ok: true, step: 'concierge-decides' } })
    const first = log.stepsForSource('mock').runId
    log.recordStep({ source: 'mock', stepId: 'sign-in', result: { ok: true, step: 'sign-in', status: 200, response: { access_token: RAW } } })
    const current = log.stepsForSource('mock')
    expect(current.runId).not.toBe(first)
    expect(current.entries.map((entry) => entry.stepId)).toEqual(['sign-in'])
    expect(JSON.stringify(buildConsoleData({ source: 'mock', workspaceId: 'default', steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }], runs: current }))).not.toContain(RAW)
  })

  it('retains the valid Mock sign-in across failed renewals, overflow and an external rotation', () => {
    const log = createRunLog({ write: () => {} })
    const good = { ok: true, step: 'sign-in', status: 200, response: { access_token: RAW } }
    log.recordStep({ source: 'mock', stepId: 'sign-in', result: good, newTokens: [{ label: 'Sign in', raw: RAW, decoded: { sub: 'jordan' } }] })
    for (let n = 0; n < 102; n++) {
      log.recordStep({ source: 'mock', stepId: 'sign-in', result: { ok: false, step: 'sign-in', status: 401, response: { error: 'authentication_failed' } } })
      log.recordStep({ source: 'mock', stepId: 'external-agent', result: { ok: true, step: 'external-agent', response: {} } })
    }
    expect(log.stepsForSource('mock').truncated).toBe(true)
    expect(log.stepsForSource('mock').entries.filter((run) => run.stepId === 'sign-in' && run.result.response?.access_token)).toHaveLength(1)
    expect(log.stepsForSource('mock').entries.filter((run) => run.stepId === 'sign-in' && !run.result.response?.access_token)).toHaveLength(1)
    log.recordStep({ source: 'mock', stepId: 'external-agent', result: { ok: true, step: 'external-agent', renewsChain: true, response: {} } })
    const data = buildConsoleData({ source: 'mock', workspaceId: 'default', steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }, { id: 'external-agent', n: 2, title: 'External', actors: [] }], runs: log.stepsForSource('mock') })
    expect(data.hops.find((hop) => hop.id === 'sign-in').status).toBe('completed')
    expect(data.tokens.map((token) => token.hopId)).toEqual(['sign-in'])
    expect(data.trace.filter((entry) => entry.hopId === 'sign-in')).toHaveLength(1)
    expect(log.stepsForSource('mock').entries.map((entry) => entry.stepId)).toEqual(['sign-in', 'external-agent'])
    log.recordStep({ source: 'mock', stepId: 'sign-in', result: { ok: false, step: 'sign-in', status: 401, response: { error: 'authentication_failed' } } })
    const after = buildConsoleData({ source: 'mock', workspaceId: 'default', steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }], runs: log.stepsForSource('mock') })
    expect(after.hops[0].status).toBe('completed')
    expect(after.tokens.map((token) => token.hopId)).toEqual(['sign-in'])
  })

  it('uses the completed sign-in as the generation boundary after prior failures or partial hops', () => {
    const log = createRunLog({ write: () => {} })
    log.recordStep({ source: 'mock', stepId: 'concierge-decides', result: { ok: true, step: 'concierge-decides' } })
    log.recordStep({ source: 'mock', stepId: 'sign-in', result: { ok: false, step: 'sign-in', status: 401, response: { error: 'authentication_failed' } } })
    const first = log.stepsForSource('mock').runId
    log.recordStep({ source: 'mock', stepId: 'sign-in', result: { ok: true, step: 'sign-in', status: 200, response: { access_token: RAW } } })
    expect(log.stepsForSource('mock').runId).not.toBe(first)
    expect(log.stepsForSource('mock').entries.map((entry) => [entry.stepId, entry.result.status])).toEqual([['sign-in', 200]])

    log.recordStep({ source: 'real', stepId: 'sign-in', result: { ok: true, step: 'sign-in', piFlow: { id: 'first' } } })
    log.recordStep({ source: 'real', stepId: 'sign-in', result: { ok: true, step: 'sign-in', piFlow: { id: 'replacement' } } })
    expect(log.stepsForSource('real').entries.map((entry) => entry.result.piFlow.id)).toEqual(['replacement'])
  })

  it('1: excludes every Real pi.flow id, flow, needsMore link and resume URL from Console', () => {
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }], runs: [
      { id: 'step-1', source: 'real', stepId: 'sign-in', result: { ok: true, step: 'sign-in', status: 200, piFlow: { id: 'flow-id-secret', _links: { resume: { href: 'https://tenant.test/resume-secret' } } } } },
      { id: 'step-2', source: 'real', stepId: 'sign-in', result: { ok: true, step: 'sign-in', needsMore: true, flow: { id: 'second-flow-secret', resumeUrl: 'https://tenant.test/next-secret' } } },
    ] })
    expect(data.hops[0].status).toBe('awaiting-input')
    expect(JSON.stringify(data)).not.toMatch(/flow-id-secret|resume-secret|second-flow-secret|next-secret|piFlow|needsMore|_links|resumeUrl|flow-id/)
  })

  it.each([
    ['non-JSON', 'opaque-secret=raw-cookie-value; password=lets-let-this-leak'],
    ['SSE', 'event: message\ndata: {"token":"typed-secret-value","client_secret":"nested-secret-value"}\n\n'],
    ['free text and sensitive key names', 'error_description=descriptive-secret; code=authorization-code-secret; flowId=flow-identifier-secret; jwk.d=private-key-secret; credential=credential-secret; pwd=password-secret; objectKey=object-secret'],
  ])('2-4: projects no door body, URL, Authorization or free-form secret: %s', (_kind, body) => {
    const encodedJwt = encodeURIComponent(RAW)
    const basic = Buffer.from('meridian-web:url-encoded-client-secret').toString('base64')
    const result = {
      ok: true, step: 'mcp-payouts', status: 200,
      request: { url: `https://door.test/?Basic=${encodeURIComponent(`Basic ${basic}`)}&jwt=${encodedJwt}`, headers: { Authorization: `Basic ${basic}`, Cookie: 'session-cookie-secret' } },
      response: { jsonrpc: '2.0', result: { content: [{ type: 'text', text: body }], raw: body, error_description: body, code: body, flowId: body, jwk: { d: body }, credential: body, pwd: body, [body]: body } },
      gatewayTrace: [{ status: 200, trace: { source: 'real', request: { method: 'POST', url: `https://door.test/?jwt=${encodedJwt}`, headers: { Authorization: '{basic:meridian-web}', Cookie: 'cookie-secret' }, body: { token: body } }, response: { status: 200, headers: { 'set-cookie': 'cookie-secret' }, body }, decisions: [{ id: 'result', label: 'Tool call', outcome: 'pass', basis: 'observed', evidence: body }] } }],
    }
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: 'step-1', source: 'real', stepId: 'mcp-payouts', result }] })
    const json = JSON.stringify(data)
    for (const secret of [RAW, encodedJwt, basic, encodeURIComponent(`Basic ${basic}`), ...body.match(/[a-z-]+-secret(?:-value)?/g) ?? [], 'typed-secret-value', 'objectKey', 'url-encoded-client-secret']) expect(json).not.toContain(secret)
    expect(json).not.toMatch(/https:\/\/door|Authorization|cookie|password|credential|error_description|flowId|resumeUrl|client_secret/)
    expect(data.trace[0].detail.gatewayTrace[0].trace.request).toEqual({ method: 'POST' })
  })

  it('5: does not log a stale-run guard as an issuer refusal', () => {
    for (const source of ['mock', 'real']) {
      expect(observeStep({ source, stepId: 'third-party-exchange', result: { ok: false, step: 'third-party-exchange', status: 400, response: { error: 'stale_run', error_description: 'secret prose' } } })).toEqual([])
      expect(observeStep({ source, stepId: 'exchange-payouts', result: { ok: false, step: 'exchange-payouts', status: 400, response: { error: 'stale_run' } } })).toEqual([])
    }
  })

  it.each([429, 500, 503])('3: exchange HTTP %s is an unclear upstream failure, not a refusal', (status) => {
    for (const source of ['mock', 'real']) {
      const result = { ok: false, step: 'third-party-exchange', status, response: { error: 'upstream_failure' } }
      const data = buildConsoleData({ source, workspaceId: 'default', steps: [{ id: 'third-party-exchange', n: 3, title: 'Exchange', actors: [] }], runs: [{ id: '1', source, stepId: 'third-party-exchange', result }] })
      expect(data.trace[0].status).toBe('unclear')
      expect(observeStep({ source, stepId: 'third-party-exchange', result })[0].outcome).toBe('info')
    }
  })

  it('3: Mock and Real sign-in HTTP 5xx are failures rather than refusals', async () => {
    const engine = createMockFlow()
    engine.runStep = async (step) => ({ ok: false, step, status: 500, response: { error: 'server_error' } })
    app = createApp({ flow: engine, runLogWrite: () => {}, runObsReaders: [] })
    const mock = await run({ step: 'sign-in' })
    expect(mock.body.status).toBe(500)
    expect((await consoleData()).body.trace[0].status).toBe('unclear')
    const result = { ok: false, step: 'sign-in', status: 500, response: { error: 'server_error' } }
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }], runs: [{ id: '1', source: 'real', stepId: 'sign-in', result }] })
    expect(data.trace[0].status).toBe('unclear')
    expect(observeSignIn({ source: 'real', outcome: result })[0].outcome).toBe('info')
    expect(observeStep({ source: 'mock', stepId: 'sign-in', result })[0]).toMatchObject({ outcome: 'info', message: expect.stringMatching(/no refusal was reported/i) })
  })

  it('6: Mock never exposes the removed stale-state branch while Real still renews descendants', async () => {
    for (let n = 0; n < 2; n++) {
      expect((await run({ step: 'external-agent' })).body.renewsChain).toBeUndefined()
      await run({ step: 'sign-in' })
    }
    // Restoring the old sign-in stale marker makes this public Mock route fail.
    expect((await run({ step: 'third-party-exchange' })).body.status).toBe(200)
    const { createRealFlow } = await import('../src/flow/realFlow.js')
    let exchange
    const realFlow = createRealFlow({ pingone: {
      openFlow: async () => ({ status: 200, flow: { id: 'flow-stub' }, cookies: [], codeVerifier: 'stub' }),
      submitFlow: async () => ({ status: 200, flow: { status: 'COMPLETED' }, cookies: [] }),
      resumeFlow: async () => ({ status: 200, code: 'stub' }),
      exchangeCode: async () => ({ status: 200, json: { access_token: RAW } }),
      mintExternalTokens: async () => ({ subject: RAW, actor: RAW }),
      thirdPartyExchange: async () => ({ status: 200, json: { access_token: RAW } }),
      specialistExchange: async (parameters) => { exchange = parameters; return { status: 200, json: { access_token: specialistToken } } },
    }, netguard: {} })
    await realFlow.runStep('sign-in')
    await realFlow.signInSubmit({ username: 'stub', password: 'stub' })
    await realFlow.runStep('external-agent')
    await realFlow.runStep('third-party-exchange')
    await realFlow.runStep('exchange-payouts')
    expect(exchange.actorToken).toBe(RAW)
    await realFlow.runStep('sign-in')
    await realFlow.signInSubmit({ username: 'stub', password: 'stub' })
    await realFlow.runStep('external-agent')
    await realFlow.runStep('third-party-exchange')
    // Main's ordinary downstream chain remains valid; Console owns evidence grouping.
    expect((await realFlow.runStep('exchange-payouts')).status).toBe(200)
    expect((await realFlow.runStep('mcp-payouts')).result.status).toBe(200)
    await realFlow.runStep('external-agent')
    const renewed = await realFlow.runStep('exchange-payouts')
    expect(renewed.status).toBe(200)
    expect(exchange.actorToken).toBe(RAW)
  })

  it('reports an inconclusive actor-less local-backend result before the generic experiment fallback', () => {
    const result = {
      ok: true, step: 'mcp-payouts', variant: 'skip-concierge', variantChecker: 'lab', variantOutcome: 'unknown',
      outcome: 'No Privilege gateway door is configured. The local backend answered, but that does not establish whether the gateway would allow the actor-less token.',
      result: { status: 200, payouts: [{ id: 'payout-1' }, { id: 'payout-2' }], via: 'local backends (doors not registered yet)' },
      traceNote: 'No door URL is set, so the local backend answered the actor-less token call and nothing was sent to the gateway. No Privilege allow or refusal was established.',
    }
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: 'local-experiment', source: 'real', stepId: 'mcp-payouts', result }] })
    expect(data.trace[0]).toMatchObject({ status: 'unclear', detail: { gatewayContacted: false, resultSource: 'local-backends', result: { status: 200, rows: 2 } } })
    expect(data.trace[0].reason).toMatch(/local backend returned 2 result rows/i)
    expect(data.trace[0].reason).toMatch(/actor-less token.*no Privilege permit or refusal/i)
    expect(data.trace[0].reason).not.toMatch(/could not be tested from the current run state/i)
  })

  it.each([404, 429, 500, 503])('2/3: Real door HTTP %s has no reported refusal', (status) => {
    const result = { ok: false, step: 'mcp-payouts', status, response: {}, gatewayTrace: [{ status, trace: { source: 'real', response: { status } } }] }
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: '1', source: 'real', stepId: 'mcp-payouts', result }] })
    expect(data.trace[0]).toMatchObject({ status: 'unclear', detail: { gatewayContacted: true, resultSource: 'gateway' } })
    expect(observeStep({ source: 'real', stepId: 'mcp-payouts', result })[0]).toMatchObject({ outcome: 'info', message: expect.stringMatching(/no reported permit or refusal|unavailable|failure/i) })
  })

  it('6-7: distinguishes a lab pre-check, local fallback and actual gateway call', () => {
    const runs = [
      { id: 'pre', source: 'real', stepId: 'mcp-payouts', result: { ok: true, step: 'mcp-payouts', refused: { status: 401, error: 'missing_act_sub', reason: 'untrusted refusal prose' }, traceNote: 'untrusted note' } },
      { id: 'local', source: 'real', stepId: 'mcp-payouts', result: { ok: true, step: 'mcp-payouts', result: { status: 200, payouts: [{ id: 'never-projected' }], via: 'untrusted source' }, traceNote: 'untrusted note' } },
      { id: 'gateway', source: 'real', stepId: 'mcp-payouts', status: 200, result: { ok: true, step: 'mcp-payouts', status: 200, response: { jsonrpc: '2.0', result: { content: [] } }, gatewayTrace: [{ status: 200, trace: { source: 'real', response: { status: 200 }, decisions: [] } }] } },
    ]
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs })
    expect(data.hops[0].detail).toMatchObject({ gatewayContacted: true, resultSource: 'gateway' })
    expect(data.trace[0]).toMatchObject({ status: 'refused', detail: { gatewayContacted: false, resultSource: 'lab-pre-check' } })
    expect(data.trace[0].detail.note).toMatch(/before anything was sent|nothing.*gateway/i)
    expect(data.trace[0].reason).toMatch(/^This lab's claim check/)
    expect(data.trace[0].reason).not.toMatch(/Privilege (?:requires|refuses)/)
    expect(data.trace[1]).toMatchObject({ status: 'completed', detail: { gatewayContacted: false, resultSource: 'local-backends' } })
    expect(data.trace[1].detail.note).toMatch(/local backends.*nothing was sent/i)
    expect(data.trace[2]).toMatchObject({ status: 'completed', detail: { gatewayContacted: true, resultSource: 'gateway' } })
    expect(JSON.stringify(data)).not.toMatch(/untrusted|never-projected/)
  })

  it.each(['stale_run', 'no_payouts_token'])('3: labels %s as a local token guard, not a backend fallback or door reply', (error) => {
    const result = { ok: false, step: 'mcp-payouts', status: 400, response: { error, error_description: 'No door URL-free upstream text.' } }
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: 'step-1', source: 'real', stepId: 'mcp-payouts', result }] })
    expect(data.hops[0].status).toBe('refused')
    expect(data.hops[0].reason).toMatch(/lab stopped this call before contacting a door/i)
    expect(data.hops[0]).toMatchObject({ detail: { gatewayContacted: false, resultSource: 'lab-guard' } })
    expect(data.hops[0].detail.note).not.toMatch(/No door URL|local backends/)
    expect(data.trace[0].detail).toEqual(data.hops[0].detail)
  })

  it.each([
    ['unreachable', null, 502, {}, 'unclear', false],
    ['valid result', 200, 200, { jsonrpc: '2.0', result: { content: [] } }, 'completed', true],
    ['unreadable 200', 200, 200, {}, 'unclear', true],
    ['null error is success', 200, 200, { jsonrpc: '2.0', error: null, result: {} }, 'completed', true],
    ['JSON-RPC error', 200, 200, { jsonrpc: '2.0', error: { message: 'not-projected' } }, 'refused', true],
    ['tool error', 200, 200, { jsonrpc: '2.0', result: { isError: true } }, 'refused', true],
    ['201', 201, 201, { result: {} }, 'unclear', true],
    ['202', 202, 202, { result: {} }, 'unclear', true],
    ['204', 204, 204, null, 'unclear', true],
    ['302', 302, 302, {}, 'unclear', true],
    ['401', 401, 401, {}, 'refused', true],
    ['403', 403, 403, {}, 'refused', true],
    ['429', 429, 429, {}, 'unclear', true],
    ['500', 500, 500, {}, 'unclear', true],
  ])('4: Real %s hop status is the run-log door outcome', (_name, exchangeStatus, status, response, expected, contacted) => {
    const gatewayTrace = [{ status: exchangeStatus, trace: { source: 'real', response: exchangeStatus === null ? null : { status: exchangeStatus } } }]
    const result = { ok: status < 400, step: 'mcp-payouts', status, response, gatewayTrace }
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: 'step-1', source: 'real', stepId: 'mcp-payouts', result }] })
    const observation = observeStep({ source: 'real', stepId: 'mcp-payouts', result })[0]
    expect(data.hops[0].status).toBe({ allowed: 'completed', refused: 'refused', info: 'unclear' }[observation.outcome])
    expect(data.hops[0].status).toBe(expected)
    expect(data.hops[0].detail.gatewayContacted).toBe(contacted)
    expect(doorReplyOutcome(exchangeStatus, response)).toBe(observation.outcome)
  })

  it('8: marks HTTP-200 SSE and unreadable Real replies unclear, agreeing with the door observer', () => {
    for (const response of [{}, { raw: 'event: message\ndata: secret' }, 'not-json', null]) {
      const result = { ok: true, step: 'mcp-payouts', status: 200, response, gatewayTrace: [{ status: 200, trace: { source: 'real', response: { status: 200 }, decisions: [{ id: 'result', outcome: 'info', basis: 'observed', label: 'Reply' }] } }] }
      const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: 'step-1', source: 'real', stepId: 'mcp-payouts', result }] })
      expect(data.hops[0]).toMatchObject({ status: 'unclear', outcome: 'unclear' })
      expect(data.trace[0].status).toBe('unclear')
      expect(doorReplyOutcome(200, response)).toBe('info')
      expect(observeStep({ source: 'real', stepId: 'mcp-payouts', result })[0].outcome).toBe('info')
    }
    const refused = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: 'step-1', source: 'real', stepId: 'mcp-payouts', result: { ok: true, step: 'mcp-payouts', status: 200, response: { jsonrpc: '2.0', result: { isError: true, content: [{ type: 'text', text: 'do-not-echo' }] } }, gatewayTrace: [{ status: 200, trace: { source: 'real', response: { status: 200 }, decisions: [] } }] } }] })
    expect(refused.hops[0].status).toBe('refused')
    expect(JSON.stringify(refused)).not.toContain('do-not-echo')
  })

  it('6: projects each known hop request and safe received status without revealing credential-shaped fields', () => {
    const runs = [
      { id: '1', source: 'real', stepId: 'sign-in', result: { ok: true, step: 'sign-in', status: 200, response: { access_token: RAW } } },
      { id: '2', source: 'real', stepId: 'external-agent', result: { ok: true, step: 'external-agent', status: 200, response: {}, renewsChain: true } },
      { id: '3', source: 'real', stepId: 'third-party-exchange', result: { ok: true, step: 'third-party-exchange', status: 200, response: { access_token: RAW } } },
      { id: '4', source: 'real', stepId: 'concierge-decides', result: { ok: true, step: 'concierge-decides', decision: { specialty: 'Payouts', tool: 'query_account_payouts' } } },
      { id: '5', source: 'real', stepId: 'exchange-payouts', result: { ok: true, step: 'exchange-payouts', status: 401, response: { error: 'invalid_token' }, actorTokenPresent: true } },
    ]
    const steps = runs.map((run, n) => ({ id: run.stepId, n: n + 1, title: run.stepId, actors: [] }))
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps, runs })
    expect(data.trace.map((entry) => entry.detail.request)).toEqual([
      { method: 'POST', purpose: 'pi.flow interaction; authorization-code exchange not reached', redacted: true },
      { method: 'LOCAL', purpose: 'Platform-signed external agent tokens' },
      { method: 'POST', grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', subject_token: '<redacted>', actor_token_type: 'urn:ietf:params:oauth:token-type:jwt', actor_token: '<redacted>', scope: 'mp:concierge' },
      { method: 'LOCAL', purpose: 'Deterministic concierge routing', intent: 'Show my recent payouts' },
      { method: 'POST', grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', subject_token: '<redacted>', actor_token_type: 'urn:ietf:params:oauth:token-type:jwt', actor_token: '<redacted>', scope: 'mp:payouts' },
    ])
    expect(data.trace.map((entry) => entry.detail.response)).toEqual([{ status: 200 }, { status: 200, renewedGeneration: true }, { status: 200 }, undefined, { status: 401 }])
    expect(JSON.stringify(data)).not.toContain(RAW)
  })

  it('4: does not restore descendants after a mode-invalidated Mock credential or an unrelated empty group', () => {
    const log = createRunLog({ write: () => {} })
    log.recordStep({ source: 'mock', stepId: 'sign-in', result: { ok: true, step: 'sign-in', status: 200, response: { access_token: RAW } } })
    log.recordStep({ source: 'mock', stepId: 'exchange-payouts', result: { ok: true, step: 'exchange-payouts', status: 200, response: { access_token: 'descendant' } } })
    log.invalidateCredentials()
    const invalidated = buildConsoleData({ source: 'mock', workspaceId: 'default', steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }, { id: 'exchange-payouts', n: 5, title: 'Exchange', actors: [] }], runs: log.stepsForSource('mock') })
    expect(invalidated.trace.map((entry) => entry.hopId)).toEqual(['sign-in'])
    expect(invalidated.trace[0].status).toBe('unclear')
    expect(invalidated.hops[1].status).toBe('not-run')

    log.recordStep({ source: 'mock', stepId: 'concierge-decides', result: { ok: true, step: 'concierge-decides' } })
    const differentRun = log.stepsForSource('mock')
    expect(buildConsoleData({ source: 'mock', workspaceId: 'default', steps: [{ id: 'concierge-decides', n: 4, title: 'Route', actors: [] }], runs: differentRun }).trace.at(-1).hopId).toBe('concierge-decides')
    expect(buildConsoleData({ source: 'mock', workspaceId: 'default', steps: [{ id: 'concierge-decides', n: 4, title: 'Route', actors: [] }], runs: { ...differentRun, entries: [] } }).trace).toEqual([])
  })

  it('4: restores only the current run when older failed journal entries preceded it', () => {
    const log = createRunLog({ write: () => {} })
    log.recordStep({ source: 'mock', stepId: 'exchange-payouts', result: { ok: false, step: 'exchange-payouts', status: 401, response: { error: 'old_failure' } } })
    log.recordStep({ source: 'mock', stepId: 'sign-in', result: { ok: true, step: 'sign-in', status: 200, response: { access_token: RAW } }, newTokens: [] })
    expect(log.stepsForSource('mock').entries.map((entry) => entry.stepId)).toEqual(['sign-in'])
    log.recordStep({ source: 'real', stepId: 'sign-in', result: { ok: true, step: 'sign-in', status: 200, piFlow: { id: 'stub' } } })
    log.recordStep({ source: 'real', stepId: 'sign-in', result: { ok: false, step: 'sign-in', status: 401, response: { error: 'invalid_credentials' } } })
    log.recordStep({ source: 'real', stepId: 'sign-in', result: { ok: true, step: 'sign-in', status: 200, response: { access_token: RAW } }, newTokens: [] })
    const current = log.stepsForSource('real').entries
    expect(current.map((entry) => [entry.stepId, entry.result.status])).toEqual([['sign-in', 200]])
    expect(current[0].newTokens).toEqual([])
  })

  it('returns no execution for an unknown, foreign-mode or malformed journal entry', () => {
    const data = buildConsoleData({ source: 'mock', workspaceId: 'default', steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }], runs: [null, { source: 'real', stepId: 'sign-in', result: {} }, { source: 'mock', stepId: 'invented', result: {} }, { source: 'mock', stepId: 'sign-in', result: null }] })
    expect(data.hops[0].status).toBe('not-run')
    expect(data.trace).toEqual([])
    expect(data.tokens).toEqual([])
  })
})

describe('Real exchange request evidence', () => {
  it.each([true, false])('projects actor presence without exposing an external actor token (actor=%s)', async (hasActor) => {
    const { createRealFlow } = await import('../src/flow/realFlow.js')
    const pingone = {
      async openFlow() { return { status: 200, flow: { id: 'flow-stub', status: 'USERNAME_PASSWORD_REQUIRED' }, cookies: [], codeVerifier: 'test-verifier' } },
      async submitFlow() { return { status: 200, flow: { id: 'flow-stub', status: 'COMPLETED' }, cookies: [] } },
      async resumeFlow() { return { status: 200, code: 'test-code' } },
      async exchangeCode() { return { status: 200, json: { access_token: 'person-private', token_type: 'Bearer' } } },
      async mintExternalTokens() {
        const { signJwt, createKeys } = await import('../../stub-issuer/keys.mjs')
        const keys = createKeys()
        const actor = hasActor ? await signJwt({ externalActorPrivate: 'external-actor-private' }, keys, 'https://agents.northbridge.example') : null
        return { subject: 'external-subject-private', actor }
      },
      async specialistExchange({ actorToken }) {
        expect(Boolean(actorToken)).toBe(hasActor)
        return { status: 200, json: { access_token: 'payouts-private' } }
      },
    }
    const realFlow = createRealFlow({ pingone, netguard: { fetchImpl: async () => { throw new Error('not allowed in the stubbed test') } } })
    Object.assign(process.env, REAL_ENV, { DEMO_MODE: 'real' })
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [] })
    await run({ step: 'sign-in' })
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
    await run({ step: 'external-agent' })
    expect((await run({ step: 'exchange-payouts' })).status).toBe(200)
    const entry = (await consoleData()).body.trace.at(-1)
    expect(entry.hopId).toBe('exchange-payouts')
    if (hasActor) expect(entry.detail.request).toMatchObject({ actor_token: '<redacted>', actor_token_type: 'urn:ietf:params:oauth:token-type:jwt' })
    else {
      expect(entry.detail.request).not.toHaveProperty('actor_token')
      expect(entry.detail.request).not.toHaveProperty('actor_token_type')
    }
    expect(JSON.stringify(entry)).not.toContain(actorTokenPrivate(hasActor))
  })
})

function actorTokenPrivate(hasActor) { return hasActor ? 'external-actor-private' : 'external-subject-private' }
const specialistToken = `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({ sub: 'user-7', scope: 'mp:payouts', aud: 'meridian-payouts-rs', client_id: 'meridian-payouts', act: { sub: 'agent' } })).toString('base64url')}.signature`

describe('Real flow renewals with a fully stubbed PingOne client', () => {
  it('reports an unreadable Real held token as unclear rather than a missing-actor refusal', async () => {
    const { createRealFlow } = await import('../src/flow/realFlow.js')
    const realFlow = createRealFlow({ pingone: {
      async openFlow() { return { status: 200, flow: { id: 'flow-stub', status: 'USERNAME_PASSWORD_REQUIRED' } } },
      async submitFlow() { return { status: 200, flow: { id: 'flow-stub', status: 'COMPLETED' } } },
      async resumeFlow() { return { status: 200, code: 'test-code' } },
      async exchangeCode() { return { status: 200, json: { access_token: RAW } } },
      async specialistExchange() { return { status: 200, json: { access_token: 'malformed-token' } } },
    }, netguard: {} })
    await realFlow.runStep('sign-in')
    await realFlow.signInSubmit({ username: 'stub', password: 'stub' })
    expect((await realFlow.runStep('exchange-payouts', { refusal: 'skip-concierge' })).actClaimPresent).toBeUndefined()
    const door = await realFlow.runStep('mcp-payouts')
    expect(door).toMatchObject({ variantOutcome: 'unknown', variantChecker: 'lab', refused: { error: 'invalid_token' } })
    expect(door.outcome).not.toContain('act.sub is missing')
    expect(door.outcome).toContain('no missing-actor refusal was established')
    expect(observeStep({ source: 'real', stepId: 'mcp-payouts', result: door })[0]).toMatchObject({ outcome: 'info', sub: 'unknown', actor: 'unknown' })
    const data = buildConsoleData({ source: 'real', workspaceId: 'default', steps: [{ id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], runs: [{ id: 'r1', source: 'real', stepId: 'mcp-payouts', result: door }] })
    expect(data.trace[0]).toMatchObject({ status: 'unclear', reason: expect.stringMatching(/could not decode/) })
  })

  it('retains main’s normal downstream tokens after a second completed sign-in', async () => {
    const { createRealFlow } = await import('../src/flow/realFlow.js')
    const calls = []
    let tokenCount = 0
    const pingone = {
      async openFlow() { return { status: 200, flow: { id: 'flow-stub', status: 'USERNAME_PASSWORD_REQUIRED' }, cookies: [], codeVerifier: 'test-verifier' } },
      async submitFlow({ body }) { calls.push(['submit', body]); return { status: 200, flow: { id: 'flow-stub', status: 'COMPLETED' }, cookies: [] } },
      async resumeFlow() { return { status: 200, code: 'test-code' } },
      async exchangeCode() { calls.push('sign-in'); return { status: 200, json: { access_token: `person-${++tokenCount}`, token_type: 'Bearer' } } },
      async mintExternalTokens() { calls.push('external'); return { subject: `external-subject-${++tokenCount}`, actor: `external-actor-${++tokenCount}` } },
      async thirdPartyExchange() {
        calls.push('third-party')
        if (calls.filter((call) => call === 'third-party').length === 2) return { status: 401, json: { error: 'invalid_subject', error_description: 'Stub refused a replacement generation.' } }
        return { status: 200, json: { access_token: `concierge-${++tokenCount}` } }
      },
      async specialistExchange() { calls.push('payouts'); return { status: 200, json: { access_token: specialistToken } } },
    }
    let liveFetches = 0
    const realFlow = createRealFlow({ pingone, netguard: { fetchImpl: async () => { liveFetches++; throw new Error('not allowed in the stubbed test') } } })
    for (let n = 0; n < 2; n++) {
      expect((await realFlow.runStep('sign-in')).piFlow.id).toBe('flow-stub')
      expect((await realFlow.signInSubmit({ username: 'test', password: 'test' })).ok).toBe(true)
    }
    const ordinary = await realFlow.runStep('exchange-payouts')
    expect(ordinary.status).toBe(200)
    expect((await realFlow.runStep('mcp-payouts')).result.status).toBe(200)
    await realFlow.runStep('external-agent')
    await realFlow.runStep('third-party-exchange')
    expect((await realFlow.runStep('concierge-decides')).ok).toBe(true)
    expect((await realFlow.runStep('exchange-payouts')).status).toBe(200)
    expect(calls.filter((call) => typeof call === 'string')).toEqual(['sign-in', 'sign-in', 'payouts', 'external', 'third-party', 'payouts'])
    expect(calls.filter((call) => Array.isArray(call))).toHaveLength(2)

    // Replacing external tokens without a new sign-in invalidates the descendant
    // chain too. A refused replacement exchange cannot fall back to the old door token.
    const history = structuredClone(realFlow.captured)
    expect((await realFlow.runStep('external-agent')).renewsChain).toBe(true)
    expect(realFlow.captured).toEqual(history)
    expect((await realFlow.runStep('third-party-exchange')).status).toBe(401)
    expect((await realFlow.runStep('mcp-payouts')).response.error).toBe('no_payouts_token')
    expect(liveFetches).toBe(0)
  })
})

// Synchronize after this route's JSON body is available to Express, so the
// route can increment the generation before the test releases pending I/O.
function afterJsonArrival(path, arrived) {
  const inner = app
  const body = express.json({ limit: '256kb' })
  app = (req, res) => body(req, res, () => {
    if (req.method === 'POST' && req.url === path) arrived()
    inner(req, res)
  })
}

describe('Console run mode and Real generation coverage', () => {
  afterEach(() => { vi.restoreAllMocks() })
  it('9: snapshots the run mode so a mid-preset switch cannot call the Real engine', async () => {
    const realCalls = []
    const realFlow = {
      captured: [], reset() {}, async signInSubmit() { return { ok: false, error: 'no_flow' } },
      async runStep(step) { realCalls.push(step); return { ok: false, step, status: 500, response: { error: 'real_must_not_run' } } },
    }
    Object.assign(process.env, REAL_ENV)
    const flowModule = await import('../src/flow/orchestrator.js')
    vi.spyOn(flowModule, 'createFlow').mockImplementation((...args) => {
      const engine = createMockFlow(...args)
      const original = engine.runStep.bind(engine)
      engine.runStep = async (step, overrides) => {
        if (step === 'concierge-decides') await new Promise((resolve) => realFlow.release = resolve)
        return original(step, overrides)
      }
      return engine
    })
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [] })
    let announceSwitch
    const switchArrived = new Promise((resolve) => { announceSwitch = resolve })
    afterJsonArrival('/api/mode', announceSwitch)
    const preset = request(app).post('/api/console-data/run').send({ presetId: 'other-specialist-tool' })
    preset.then(() => {}, () => {})
    await vi.waitFor(() => expect(realFlow.release).toEqual(expect.any(Function)))
    let switched = false
    const switching = request(app).post('/api/mode').send({ mode: 'real' })
    switching.then(() => { switched = true }, () => {})
    await switchArrived
    expect(switched).toBe(false)
    realFlow.release()
    const response = await preset
    expect(response.status).toBe(409)
    expect(response.body).toEqual({ error: 'execution_cancelled' })
    expect((await switching).status).toBe(200)
    expect(realCalls).toEqual([])
    expect(process.env.DEMO_MODE).toBe('real')
  })

  it('10: keeps working Mock exchanges across repeated full app sign-ins', async () => {
    for (let n = 0; n < 2; n++) {
      await toDoor()
      const thirdParty = await run({ step: 'third-party-exchange' })
      const payouts = await run({ step: 'exchange-payouts' })
      expect(thirdParty.body.status).toBe(200)
      expect(payouts.body.status).toBe(200)
      await run({ step: 'sign-in' })
    }
    expect((await run({ step: 'third-party-exchange' })).body.status).toBe(200)
    expect((await run({ step: 'exchange-payouts' })).body.status).toBe(200)
  })

  it('restores the trusted pair when ordinary minting follows an armed unknown issuer', async () => {
    await run({ step: 'sign-in' })
    await run({ step: 'external-agent', overrides: { refusal: 'unknown-iss' } })
    await request(app).post('/api/flow/external-tokens')
    const exchange = await run({ step: 'third-party-exchange' })
    expect(exchange.body).toMatchObject({ status: 200, response: { access_token: expect.any(String) } })
    expect(exchange.body.variant).toBeUndefined()
  })

  it('11: revokes a prior sign-in journal credential on a full mode round trip', async () => {
    const realFlow = {
      captured: [], reset() { this.captured.length = 0 },
      async signInSubmit() {
        this.captured.push({ label: 'Sign in', raw: RAW, decoded: { sub: 'user-7' } })
        return { ok: true, status: 200, response: { access_token: RAW } }
      },
      async runStep(step) { return { ok: true, step, status: step === 'sign-in' ? 200 : 202, piFlow: step === 'sign-in' ? { status: 'USERNAME_PASSWORD_REQUIRED' } : undefined, response: {} } },
    }
    Object.assign(process.env, REAL_ENV, { DEMO_MODE: 'real' })
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [] })
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
    await request(app).post('/api/mode').send({ mode: 'mock' })
    await request(app).post('/api/mode').send({ mode: 'real' })
    const result = await request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts' })
    expect(result.status).toBe(202)
    expect(result.body).toMatchObject({ pending: true, reason: 'awaiting-sign-in', step: 'sign-in', executed: ['sign-in'] })
    expect(result.body.data.trace).toHaveLength(1)
    expect(result.body.data.trace[0]).toMatchObject({ hopId: 'sign-in', status: 'awaiting-input' })
    expect(result.body.data.hops.find((hop) => hop.id === 'sign-in').status).toBe('awaiting-input')
    expect(result.body.data.tokens).toEqual([])
    const stored = (await consoleData()).body
    expect(stored.tokens).toEqual([])
    expect(stored.trace[0].detail.status).toBe(200)
    expect(stored.hops.find((hop) => hop.id === 'sign-in').status).toBe('awaiting-input')
  })
})

describe('Console execution ownership', () => {
  afterEach(() => vi.restoreAllMocks())

  function blockedReal() {
    let release
    const calls = []
    return {
      calls,
      release: () => release?.(),
      captured: [], reset() {},
      async signInSubmit() { this.captured.push({ label: 'Sign in', raw: RAW, decoded: { sub: 'user-7' } }); return { ok: true, status: 200, response: { access_token: RAW } } },
      async runStep(step, overrides) {
        calls.push(step)
        if (step === 'sign-in') {
          this.captured.push({ label: 'Sign in', raw: RAW, decoded: { sub: 'user-7' } })
          return { ok: true, step, response: { access_token: RAW } }
        }
        if (step === 'concierge-decides') await new Promise((resolve) => { release = resolve })
        return {
          'external-agent': { ok: true, step, response: {} },
          'third-party-exchange': { ok: true, step, status: 200, response: { access_token: RAW } },
          'concierge-decides': { ok: true, step, decision: { matched: true, specialist: 'meridian-payouts', tool: overrides?.intent === 'Take a guest payment' ? 'take_guest_payment' : 'query_account_payouts' } },
        }[step] ?? { ok: false, step, status: 404, response: {} }
      },
    }
  }

  it('Start over waits for in-flight I/O, suppresses its result and blocks later steps and capture', async () => {
    const realFlow = blockedReal()
    Object.assign(process.env, REAL_ENV, { DEMO_MODE: 'real' })
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [], recordingConfig: { realHosts: ['real.invalid'] } })
    expect((await request(app).get('/api/info')).body).toMatchObject({ mode: 'real', realConfigured: true })
    let announceReset
    const resetArrived = new Promise((resolve) => { announceReset = resolve })
    afterJsonArrival('/api/flow/reset', announceReset)
    const pending = request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts' })
    pending.then(() => {}, () => {}) // Call Supertest's then method: assigning the property would replace it and delay the request.
    await vi.waitFor(() => expect(realFlow.calls).toContain('concierge-decides'))
    const resetting = request(app).post('/api/flow/reset')
    let resetSettled = false
    resetting.then(() => { resetSettled = true }, () => {})
    await resetArrived
    expect(resetSettled).toBe(false)
    realFlow.release()
    expect((await pending).status).toBe(409)
    expect((await resetting).status).toBe(200)
    expect(realFlow.calls.filter((step) => step === 'concierge-decides')).toHaveLength(1)
    expect(realFlow.calls).not.toContain('exchange-payouts')
    expect((await consoleData()).body).toMatchObject({ trace: [], tokens: [] })
    expect((await request(app).post('/api/recordings/capture').send({ useCase: 'recent-payouts' })).status).toBe(404)
  })

  it('waits for late Real sign-in I/O before switching mode and cancels its reply', async () => {
    let release
    const realFlow = {
      captured: [], reset() { this.captured.length = 0 },
      async signInSubmit() {
        await new Promise((resolve) => { release = resolve })
        this.captured.push({ label: 'Sign in', raw: RAW, decoded: { sub: 'late-user' } })
        return { ok: true, status: 200, response: { access_token: RAW } }
      },
      async runStep() { throw new Error('unexpected step') },
    }
    Object.assign(process.env, REAL_ENV, { DEMO_MODE: 'real' })
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [] })
    let announceSwitch
    const switchArrived = new Promise((resolve) => { announceSwitch = resolve })
    afterJsonArrival('/api/mode', announceSwitch)
    const signingIn = request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
    signingIn.then(() => {}, () => {})
    await vi.waitFor(() => expect(release).toEqual(expect.any(Function)))
    let switchSettled = false
    const switching = request(app).post('/api/mode').send({ mode: 'mock' })
    switching.then(() => { switchSettled = true }, () => {})
    await switchArrived
    expect(switchSettled).toBe(false)
    release()
    expect((await signingIn).status).toBe(409)
    expect((await switching).status).toBe(200)
    expect((await consoleData()).body.trace).toEqual([])
    expect(process.env.DEMO_MODE).toBe('mock')
    const returning = request(app).post('/api/mode').send({ mode: 'real' })
    expect((await returning).status).toBe(200)
    expect(realFlow.captured).toEqual([])
  })

  it('invalidates and serializes external-token minting across reset and presets', async () => {
    const releases = []
    let mints = 0
    const original = createMockFlow
    // Hold the real issuer at its asynchronous signing boundary. The route and
    // Mock orchestrator keep their production mutation behavior under test.
    const flowModule = await import('../src/flow/orchestrator.js')
    vi.spyOn(flowModule, 'createFlow').mockImplementation((...args) => {
      const engine = original(...args)
      const issue = engine.issuer.issueExternalToken.bind(engine.issuer)
      engine.issuer.issueExternalToken = async (...tokenArgs) => {
        mints += 1
        // Hold only the explicit mint operation; the post-reset preset runs
        // with the real issuer and proves it gets a complete replacement pair.
        if (mints > 2) return issue(...tokenArgs)
        await new Promise((resolve) => releases.push(resolve))
        return issue(...tokenArgs)
      }
      return engine
    })
    app = createApp({ runLogWrite: () => {}, runObsReaders: [] })
    let announceRoute
    const routeArrived = new Promise((resolve) => { announceRoute = resolve })
    afterJsonArrival('/api/flow/reset', announceRoute)
    const minting = request(app).post('/api/flow/external-tokens')
    minting.then(() => {}, () => {})
    await vi.waitFor(() => expect(releases).toHaveLength(1))
    let resetSettled = false
    const resetting = request(app).post('/api/flow/reset')
    resetting.then(() => { resetSettled = true }, () => {})
    let presetSettled = false
    const preset = request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts' })
    preset.then(() => { presetSettled = true }, () => {})
    await routeArrived
    expect(resetSettled).toBe(false)
    expect(presetSettled).toBe(false)
    expect(mints).toBe(1)
    releases.shift()()
    await vi.waitFor(() => { expect(mints).toBe(2); expect(releases).toHaveLength(1) })
    releases.shift()()
    const cancelledMint = await minting
    expect(cancelledMint.status).toBe(409)
    expect((await resetting).status).toBe(200)
    expect((await preset).status).toBe(200)
    expect((await request(app).post('/api/flow/run').send({ step: 'third-party-exchange' })).body.status).toBe(200)
  })

  it('returns execution-owned IDs and data to overlapping preset responses', async () => {
    const realFlow = blockedReal()
    const releases = []
    realFlow.runStep = async function (step, overrides) {
      this.calls.push(step)
      if (step === 'concierge-decides') {
        await new Promise((resolve) => { releases.push(resolve) })
        return { ok: true, step, decision: { matched: true, specialist: 'meridian-payouts', tool: overrides?.intent === 'Take a guest payment' ? 'take_guest_payment' : 'query_account_payouts' } }
      }
      const label = { 'sign-in': 'Sign in', 'third-party-exchange': 'Third-party exchange: external agent -> domain token', 'exchange-payouts': 'Exchange: concierge -> payouts' }[step]
      this.captured.push({ label, raw: RAW, decoded: { sub: 'user-7', iss: 'https://real.invalid/env', aud: step === 'third-party-exchange' ? ['meridian-concierge', 'meridian-payouts', 'meridian-payments'] : 'meridian-concierge', scope: 'payouts.read', ...(step === 'sign-in' ? {} : { act: { sub: 'meridian-concierge' } }) } })
      return step === 'mcp-payouts'
        ? { ok: true, step, status: 200, response: { jsonrpc: '2.0', result: { content: [] } }, gatewayTrace: [{ status: 200, trace: { source: 'real', response: { status: 200 } } }] }
        : { ok: true, step, status: 200, response: { access_token: RAW } }
    }
    Object.assign(process.env, REAL_ENV, { DEMO_MODE: 'real' })
    // Keep real deterministic route/tool vocabulary while isolating this test
    // from the pinned catalog's independently fail-closed prose check.
    const mockTwin = async (useCase) => {
      const twin = await mockRun(useCase)
      for (const hop of twin.hops) delete hop.spec
      return twin
    }
    app = createApp({ realFlow, mockTwin, runLogWrite: () => {}, runObsReaders: [], recordingConfig: { realHosts: ['real.invalid'] } })
    let announceSecond
    const secondArrived = new Promise((resolve) => { announceSecond = resolve })
    afterJsonArrival('/api/console-data/run', () => { if (releases.length === 1) announceSecond() })
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
    const first = request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts' })
    first.then(() => {}, () => {})
    await vi.waitFor(() => expect(releases).toHaveLength(1))
    let secondSettled = false
    const second = request(app).post('/api/console-data/run').send({ presetId: 'guest-payment' })
    second.then(() => { secondSettled = true }, () => {})
    await secondArrived
    expect(secondSettled).toBe(false)
    expect(releases).toHaveLength(1) // no overlapping engine operation, even before it blocks
    releases[0]()
    expect((await first).body.journalIds).toEqual(expect.any(Array))
    await vi.waitFor(() => expect(releases).toHaveLength(2))
    releases[1]()
    const newer = await second
    const older = await first
    expect(newer.body.journalIds).toEqual(expect.any(Array))
    const own = (body) => body.data.trace.filter((entry) => body.journalIds.includes(entry.id))
    expect(own(newer.body).find((entry) => entry.hopId === 'concierge-decides').detail.decision.tool).toBe('take_guest_payment')
    expect(own(newer.body).at(-1).detail.request.tool).toBe('take_guest_payment')
    expect(own(older.body).find((entry) => entry.hopId === 'concierge-decides').detail.decision.tool).toBe('query_account_payouts')
    expect(own(older.body).at(-1).detail.request.tool).toBe('query_account_payouts')
    expect(newer.body.journalIds).not.toEqual(older.body.journalIds)
    expect((await request(app).post('/api/recordings/capture').send({ useCase: 'guest-payment' })).text).toContain('take_guest_payment')
    expect((await request(app).post('/api/recordings/capture').send({ useCase: 'recent-payouts' })).text).toContain('query_account_payouts')
  })
})

describe('Console data: same adapter over stubbed Real steps', () => {
  beforeEach(() => {
    Object.assign(process.env, REAL_ENV, { DEMO_MODE: 'real' })
  })

  function fakeReal() {
    const captured = []
    const results = []
    const realFlow = {
      captured,
      results,
      skipConciergeArmed: false,
      reset() { captured.length = 0; results.length = 0; this.skipConciergeArmed = false },
      async signInSubmit() {
        captured.push({ hop: 1, label: 'Sign in', raw: RAW, decoded: { sub: 'user-7' }, changed: [] })
        return { ok: true, status: 200, response: { access_token: RAW, token_type: 'Bearer' } }
      },
      async runStep(step, overrides = {}) {
        if (step === 'sign-in') {
          results.push(step)
          return { ok: true, step, piFlow: { id: 'flow-stub', status: 'USERNAME_PASSWORD_REQUIRED' } }
        }
        const refusals = {
          'person-token': { status: 401, error: 'missing_act_sub', reason: 'Privilege requires act.sub on this door; a person token cannot be used.' },
          'other-tool': { status: 403, error: 'tool_not_allowed', reason: "The policy lists only this specialist's tools, and take_guest_payment is not one." },
          'wrong-door': { status: 403, error: 'insufficient_scope', reason: 'The token is not scoped for this specialist door (aud meridian-payouts-rs).' },
        }
        if (step === 'exchange-payouts' && overrides.refusal === 'skip-concierge') realFlow.skipConciergeArmed = true
        const skipConciergeDoor = step === 'mcp-payouts' && realFlow.skipConciergeArmed
        if (skipConciergeDoor) realFlow.skipConciergeArmed = false
        const result = step === 'exchange-payouts' && overrides.refusal === 'skip-concierge'
          ? { ok: true, step, status: 200, variant: 'skip-concierge', variantOutcome: 'accepted', actorTokenPresent: false, variantClaims: { sub: 'user-7' }, actClaimPresent: false, outcome: 'PingOne accepted the actor-less exchange as expected.', response: { access_token: RAW } }
          : skipConciergeDoor
            ? { ok: true, step, variant: 'skip-concierge', variantOutcome: 'refused', variantChecker: 'lab', variantClaims: { sub: 'user-7' }, actClaimPresent: false, refused: refusals['person-token'], traceNote: 'The lab refused this actor-less token before the gateway.' }
          : {
          'external-agent': { ok: true, step, external: { subject: RAW, actor: RAW }, response: { note: 'stubbed upstream' } },
          'third-party-exchange': { ok: true, step, status: 200, request: { headers: { Authorization: `Basic ${RAW}` } }, response: { access_token: RAW } },
          'concierge-decides': { ok: true, step, decision: { matched: true, specialist: 'meridian-payouts', tool: 'query_account_payouts' } },
          'exchange-payouts': { ok: true, step, status: 200, response: { access_token: RAW } },
          'mcp-payouts': { ok: true, step, status: 200, response: { jsonrpc: '2.0', result: { content: [] } }, gatewayTrace: [{ status: 200, trace: { source: 'real' } }] },
        }[step] ?? { ok: false, step, status: 404, error: 'unknown_step' }
        if (step === 'external-agent' && overrides.refusal === 'unknown-iss') return { ok: true, step, response: { note: 'separate untrusted pair' } }
        if (step === 'third-party-exchange' && overrides.refusal === 'unknown-iss') return { ok: true, step, status: 400, variant: 'unknown-iss', variantOutcome: 'refused', refused: true, response: { error: 'invalid_request' } }
        const refusal = step === 'mcp-payouts' && (overrides.body?.token === '{token:person}' ? refusals['person-token'] : overrides.body?.tool === 'take_guest_payment' ? refusals['other-tool'] : overrides.body?.door === 'meridian-payments' ? refusals['wrong-door'] : null)
        results.push(step)
        return refusal ? { ok: true, step, refused: refusal, traceNote: 'Stubbed Real local claim pre-check; no gateway call.' } : result
      },
    }
    return realFlow
  }

  it('invalidates shared Real credentials and workspace evidence on a non-default workspace Reset', async () => {
    const realFlow = fakeReal()
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [] })
    await request(app).post('/api/flow/run').set('x-workspace', 'other').send({ step: 'sign-in' })
    await request(app).post('/api/flow/sign-in-submit').set('x-workspace', 'other').send({ username: 'u', password: 'p' })
    expect((await request(app).get('/api/flow/captured')).body.tokens).toHaveLength(1)
    expect((await request(app).get('/api/console-data').set('x-workspace', 'other')).body.trace).toHaveLength(1)
    expect((await request(app).post('/api/flow/reset').set('x-workspace', 'other')).status).toBe(200)
    expect((await request(app).get('/api/flow/captured')).body.tokens).toEqual([])
    expect((await request(app).get('/api/console-data').set('x-workspace', 'other')).body).toMatchObject({ tokens: [], trace: [] })
    expect((await request(app).post('/api/console-data/run').set('x-workspace', 'other').send({ presetId: 'recent-payouts' })).status).toBe(202)
  })

  it('keeps a failed terminal authorization-code exchange distinct from opening pi.flow', async () => {
    const realFlow = fakeReal()
    realFlow.signInSubmit = async () => ({ ok: false, status: 400, response: { error: 'invalid_grant' } })
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [] })
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
    const entry = (await consoleData()).body.trace[0]
    expect(entry.detail.request).toEqual({ method: 'POST', grant_type: 'authorization_code', flow: 'pi.flow', redacted: true })
    expect(entry.status).toBe('refused')
  })

  it('moves a Real sign-in from waiting for pi.flow input to completion', async () => {
    const realFlow = fakeReal()
    realFlow.signInSubmit = async () => ({ ok: true, needsMore: true, flow: { id: 'flow-stub', status: 'OTHER_INPUT_REQUIRED' } })
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [] })
    let data
    expect((await consoleData()).body.trace).toEqual([])
    realFlow.runStep = async (step) => ({ ok: true, step, piFlow: { id: 'flow-stub', status: 'USERNAME_PASSWORD_REQUIRED' } })
    await run({ step: 'sign-in' })
    data = (await consoleData()).body
    expect(data.hops.find((hop) => hop.id === 'sign-in').status).toBe('awaiting-input')
    expect(data.trace.map((entry) => entry.status)).toEqual(['awaiting-input'])
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
    data = (await consoleData()).body
    expect(data.hops.find((hop) => hop.id === 'sign-in').status).toBe('awaiting-input')
    expect(data.trace.map((entry) => entry.status)).toEqual(['awaiting-input'])
    expect(data.tokens).toEqual([])
    realFlow.signInSubmit = async () => {
      realFlow.captured.push({ hop: 1, label: 'Sign in', raw: RAW, decoded: { sub: 'user-7' }, changed: [] })
      return { ok: true, status: 200, response: { access_token: RAW, token_type: 'Bearer' } }
    }
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
    data = (await consoleData()).body
    expect(data.trace.map((entry) => entry.hopId)).toEqual(['sign-in'])
    expect(data.hops.find((hop) => hop.id === 'sign-in').status).toBe('completed')
    expect(data.tokens.map((token) => token.hopId)).toEqual(['sign-in'])
  })

  it('runs every advertised Real preset by ID, awaiting required sign-in or executing after a completed sign-in', async () => {
    const realFlow = fakeReal()
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [] })
    const advertised = (await consoleData()).body.promptCategories.flatMap((category) => category.prompts)
    const realRunStep = realFlow.runStep
    for (const preset of advertised) {
      await request(app).post('/api/flow/reset')
      realFlow.results.length = 0
      realFlow.runStep = realRunStep
      let res = await request(app).post('/api/console-data/run').send({ presetId: preset.id, overrides: { intent: 'ignored' } })
      expect(res.status, preset.id).toBe(202)
      expect(res.body, preset.id).toMatchObject({ presetId: preset.id, pending: true, reason: 'awaiting-sign-in', step: 'sign-in' })
      expect(res.body.data.hops.find((hop) => hop.id === 'sign-in').status, preset.id).toBe('awaiting-input')
      await request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
      res = await request(app).post('/api/console-data/run').send({ presetId: preset.id })
      expect(res.status, preset.id).toBe(200)
      expect(res.body.pending, preset.id).toBe(false)
      expect(res.body.executed, preset.id).toContain(preset.run.step)
      if (preset.category === 'refusal-cases') expect(res.body.data.hops.find((hop) => hop.id === preset.run.step).status, preset.id).toBe('refused')
      if (preset.id === 'wrong-door') {
        const hop = res.body.data.hops.find((hop) => hop.id === 'mcp-payouts')
        expect(hop.reason).toBe("This lab's claim check refuses the token: its scope is not valid for the selected specialist door.")
        expect(hop.reason).not.toContain('meridian-payouts-rs')
        expect(hop.detail).toMatchObject({ gatewayContacted: false, resultSource: 'lab-pre-check' })
      }
    }
    const unknown = await request(app).post('/api/console-data/run').send({ presetId: 'unknown-iss' })
    expect(unknown.status).toBe(404)
  })

  it('uses Real run steps and captures for the entire three-token chain, never the nearby Mock run', async () => {
    const realFlow = fakeReal()
    app = createApp({ realFlow, runLogWrite: (line) => runLogWrite.push(line), runObsReaders: [] })
    const runAndCapture = realFlow.runStep
    realFlow.runStep = async (step) => {
      const result = await runAndCapture(step)
      if (step === 'third-party-exchange') realFlow.captured.push({ hop: 2, label: 'Third-party exchange: external agent -> domain token', raw: `${RAW}-third-party`, decoded: { sub: 'user-7', act: { sub: 'agent-1' } }, changed: ['act'] })
      if (step === 'exchange-payouts') realFlow.captured.push({ hop: 3, label: 'Exchange: concierge -> payouts', raw: `${RAW}-payouts`, decoded: { sub: 'user-7', act: { sub: 'agent-1' }, aud: 'meridian-payouts-rs' }, changed: ['aud'] })
      return result
    }
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
    for (const step of ['external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts', 'mcp-payouts']) await run({ step })
    const data = (await consoleData()).body
    expect(data.source).toBe('real')
    expect(realFlow.results).toEqual(['external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts', 'mcp-payouts'])
    expect(data.trace.map((entry) => entry.hopId)).toEqual(STEP_IDS.slice(0, 6))
    expect(data.hops.find((hop) => hop.id === 'mcp-payouts').status).toBe('completed')
    expect(data.tokens.map((token) => token.hopId)).toEqual(['sign-in', 'third-party-exchange', 'exchange-payouts'])
    expect(data.tokens.every((token) => token.source === 'real' && token.redacted && token.raw === null)).toBe(true)
    expect(data.promptCategories.find((category) => category.id === 'refusal-cases').prompts.map((prompt) => prompt.id)).toEqual(['skip-concierge', 'other-specialist-tool', 'wrong-door'])
    const serialized = JSON.stringify(data)
    expect(serialized).not.toContain(RAW)
    expect(serialized).not.toContain('write-only-stub')
    expect(serialized).not.toMatch(/\{token:(?!person\}|payouts\})/)
    expect(serialized).not.toMatch(/\{external_|Bearer |Basic |eyJ/)
    expect(data.hops.find((hop) => hop.id === 'delegation-chain').status).toBe('not-run')
  })

  it('does not rotate actual Real evidence on a renewed sign-in failure', async () => {
    const realFlow = fakeReal()
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [] })
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
    const before = (await consoleData()).body
    realFlow.runStep = async (step) => ({ ok: false, step, status: 401, response: { error: 'authentication_failed' } })
    await run({ step: 'sign-in' })
    const after = (await consoleData()).body
    expect(after.runId).toBe(before.runId)
    expect(after.hops.find((hop) => hop.id === 'sign-in').status).toBe('completed')
    expect(after.trace.filter((entry) => entry.hopId === 'sign-in')).toHaveLength(2)
    expect((await request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts' })).body.pending).toBe(false)
  })

  it('11: rotates the Real run-log generation on a second completed sign-in', async () => {
    const realFlow = fakeReal()
    let calls = 0
    realFlow.runStep = async (step) => ({ ok: true, step, status: 200, response: { note: 'upstream body never projected' } })
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [] })
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
    await run({ step: 'external-agent' })
    const first = (await consoleData()).body
    realFlow.signInSubmit = async () => {
      calls++
      const raw = `${RAW}-renewed-${calls}`
      realFlow.captured.push({ hop: 1, label: 'Sign in', raw, decoded: { sub: `user-renewed-${calls}` }, changed: [] })
      return { ok: true, status: 200, response: { access_token: raw, token_type: 'Bearer', secret_note: 'must-not-project' } }
    }
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
    const renewed = (await consoleData()).body
    expect(renewed.runId).not.toBe(first.runId)
    expect(renewed.trace.map((entry) => entry.hopId)).toEqual(['sign-in'])
    expect(renewed.hops.find((hop) => hop.id === 'external-agent').status).toBe('not-run')
    expect(renewed.tokens).toHaveLength(1)
    expect(renewed.tokens[0].claims.sub).toBe('user-renewed-1')
    expect(JSON.stringify(renewed)).not.toMatch(/secret_note|upstream body/)
  })

  it('captures only the latest completed preset, not an earlier refusal or another turn', async () => {
    const realFlow = fakeReal()
    const mockTwin = vi.fn(async (useCase) => ({ useCase, params: {}, outcome: 'RESULT', hops: [{ n: 1, kind: 'sign-in', title: 'Sign in', fact: 'Mock sign-in', note: 'Mock sign-in', verdict: 'ok', request: {}, response: {} }], reply: 'Mock reply' }))
    app = createApp({ realFlow, mockTwin, runLogWrite: () => {}, runObsReaders: [], recordingConfig: { cast: [], realHosts: ['test.invalid'], extraClaims: [] } })
    await request(app).post('/api/flow/sign-in-submit').send({ username: 'u', password: 'p' })
    await request(app).post('/api/console-data/run').send({ presetId: 'skip-concierge' })
    const before = await request(app).post('/api/recordings/capture').send({ useCase: 'skip-concierge' })
    expect(before.status).toBe(200)
    expect(JSON.parse(before.text).outcome).toBe('DENY')
    await request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts' })
    const after = await request(app).post('/api/recordings/capture').send({ useCase: 'recent-payouts' })
    expect(after.status).toBe(200)
    const recording = JSON.parse(after.text)
    expect(recording.labVersion).toBe('0.1.0')
    expect(mockTwin).toHaveBeenCalledWith('recent-payouts')
    expect(recording.outcome).not.toBe('DENY')
    expect(recording.hops.filter((hop) => hop.verdict !== 'skip').map((hop) => hop.kind)).toEqual(['live-actor-token', 'actor-token', 'llm-plan', 'token-exchange', 'tool-dispatched'])
    expect(recording.hops.every((hop) => hop.verdict !== 'deny')).toBe(true)
    const old = await request(app).post('/api/recordings/capture').send({ useCase: 'skip-concierge' })
    expect(JSON.parse(old.text).outcome).toBe('DENY')
    expect((await consoleData()).body.trace.some((entry) => entry.status === 'refused')).toBe(true)
  })

  it('keeps a stubbed Real upstream refusal in its own hop with no token invented', async () => {
    const realFlow = fakeReal()
    realFlow.runStep = async (step) => ({ ok: false, step, status: 403, response: { error: 'access_denied', error_description: 'Stub policy refused the exchange' } })
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [] })
    await run({ step: 'third-party-exchange' })
    const data = (await consoleData()).body
    expect(data.hops.find((hop) => hop.id === 'third-party-exchange')).toMatchObject({ status: 'refused', reason: 'The token exchange was refused (HTTP 403).' })
    expect(data.tokens).toEqual([])
    expect(data.trace.at(-1).detail.response).toEqual({ status: 403 })
    expect(JSON.stringify(data)).not.toContain('Stub policy refused the exchange')
  })
})

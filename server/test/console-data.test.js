import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { buildConsoleData } from '../src/consoleData.js'
import { CONSOLE_PRESETS } from '../src/consoleActions.js'
import { createRunLog } from '../src/runLog.js'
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
beforeEach(() => {
  delete process.env.DEMO_MODE
  for (const key of Object.keys(REAL_ENV)) delete process.env[key]
  runLogWrite = []
  app = createApp({ runLogWrite: (line) => runLogWrite.push(line), runObsReaders: [] })
})
afterEach(() => {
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
    await run({ step: 'sign-in' })
    expect((await consoleData()).body.trace).toHaveLength(1)
    expect((await request(app).post('/api/mode').send({ mode: 'real' })).status).toBe(200)
    expect((await consoleData()).body).toMatchObject({ source: 'real', trace: [], tokens: [] })
    expect((await request(app).post('/api/mode').send({ mode: 'mock' })).status).toBe(200)
    expect((await consoleData()).body.trace).toHaveLength(1)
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

  it('executes all six existing refusal presets at their real refusal hop', async () => {
    const actions = (await consoleData()).body.promptCategories.find((category) => category.id === 'refusal-cases').prompts
    for (const action of actions) {
      await request(app).post('/api/flow/reset')
      const res = await request(app).post('/api/console-data/run').send({ presetId: action.id })
      expect(res.status, action.id).toBe(200)
      expect(res.body, action.id).toMatchObject({ presetId: action.id, step: action.run.step, pending: false })
      expect(res.body.executed, action.id).toContain(action.run.step)
      const data = (await consoleData()).body
      expect(data.hops.find((hop) => hop.id === action.run.step), action.id).toMatchObject({ status: 'refused', reason: expect.stringMatching({
        'unknown-iss': /Unknown issuer/,
        'actor-token-type-access': /access_token is refused/,
        'no-actor-token': /actor_token is required/,
        'skip-concierge': /act\.sub/,
        'other-specialist-tool': /only this specialist's tools/,
        'wrong-door': /aud/,
      }[action.id]) })
    }
  })

  it('stops a fresh sign-in from reusing descendant credentials from the prior run', async () => {
    await toDoor()
    await run({ step: 'mcp-payouts' })
    const renewed = await run({ step: 'sign-in' })
    expect(renewed.body.ok).toBe(true)
    const fresh = (await consoleData()).body
    expect(fresh.hops.map((hop) => hop.status)).toEqual(['completed', ...Array(6).fill('not-run')])
    for (const step of ['third-party-exchange', 'exchange-payouts', 'mcp-payouts']) {
      const res = await run({ step })
      expect(res.status, step).toBe(200)
      expect(res.body.response.error, step).toMatch(/unknown_subject_token|stale_run/)
      const data = (await consoleData()).body
      expect(data.hops.find((hop) => hop.id === step).status, step).toBe('refused')
      expect(data.tokens, step).toHaveLength(1)
    }
    await run({ step: 'external-agent' })
    await run({ step: 'third-party-exchange' })
    await run({ step: 'exchange-payouts' })
    await run({ step: 'mcp-payouts' })
    const data = (await consoleData()).body
    expect(data.tokens.map((token) => token.hopId)).toEqual(['sign-in', 'third-party-exchange', 'exchange-payouts'])
    expect(data.hops.find((hop) => hop.id === 'mcp-payouts').status).toBe('completed')
  })

  it('executes all four router presets through the fixed-ID action, without trusting caller overrides', async () => {
    for (const action of CONSOLE_PRESETS.filter((preset) => preset.category === 'concierge-intents')) {
      await request(app).post('/api/flow/reset')
      const res = await request(app).post('/api/console-data/run').send({ presetId: action.id, overrides: { intent: 'Take a guest payment' }, step: 'mcp-payouts' })
      expect(res.status).toBe(200)
      expect(res.body.executed).toEqual(['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides'])
      expect(res.body.data.trace.at(-1).hopId).toBe('concierge-decides')
      const decision = res.body.data.trace.at(-1).detail.decision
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
    expect(res.body.data.runId).toBe(before.runId)
    expect(res.body.data.hops.filter((hop) => hop.status === 'completed')).toHaveLength(6)
    expect(res.body.data.tokens.map((token) => token.hopId)).toEqual(['sign-in', 'third-party-exchange', 'exchange-payouts'])
    const afterCaptures = (await request(app).get('/api/flow/captured')).body
    expect(afterCaptures.tokens.slice(0, captures.tokens.length)).toEqual(captures.tokens)
    expect(afterCaptures.tokens.slice(captures.tokens.length).map((token) => token.label)).toEqual(['Third-party exchange: external agent -> domain token'])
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

describe('Console data boundary cases', () => {
  it('bounds hostile values, handles malformed captures, and keeps nested sensitive keys redacted', () => {
    const data = buildConsoleData({
      source: 'mock', workspaceId: 'default', steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }],
      runs: [{ id: 'step-1', at: new Date().toISOString(), source: 'mock', stepId: 'sign-in', newTokens: [{ label: 'Sign in', raw: 'opaque-credential', decoded: { sub: 'jordan', session_id: 'discard-this' } }], result: { ok: true, step: 'sign-in', request: { headers: { Authorization: `Bearer ${RAW}` }, evidence: `<script>Bearer opaque-credential ${'x'.repeat(10000)}</script>` }, response: { access_token: RAW, nested: { client_secret: 'discard-this' } } } }],
    })
    const serialized = JSON.stringify(data)
    expect(serialized).not.toContain(RAW)
    expect(serialized).not.toContain('discard-this')
    expect(serialized).toContain('<redacted>')
    expect(serialized).toContain('<redacted-credential>')
    expect(serialized).not.toContain('opaque-credential')
    expect(data.tokens[0].claims.session_id).toBeUndefined()
    expect(data.tokens).toHaveLength(1)
    expect(data.trace[0].detail.request.evidence.length).toBeLessThanOrEqual(2000)
  })

  it('keeps Real pi.flow opening as awaiting-input and an HTTP-200 JSON-RPC error as refused', () => {
    const data = buildConsoleData({
      source: 'real', workspaceId: 'default',
      steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }, { id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }],
      runs: [
        { id: 'step-1', source: 'real', stepId: 'sign-in', result: { ok: true, step: 'sign-in', piFlow: { id: 'flow-stub', status: 'USERNAME_PASSWORD_REQUIRED' } } },
        { id: 'step-2', source: 'real', stepId: 'mcp-payouts', result: { ok: true, step: 'mcp-payouts', status: 200, response: { jsonrpc: '2.0', error: { message: 'Stub policy refusal' } }, gatewayTrace: [{ status: 200 }] } },
      ],
    })
    expect(data.hops.find((hop) => hop.id === 'sign-in').status).toBe('awaiting-input')
    expect(data.hops.find((hop) => hop.id === 'mcp-payouts')).toMatchObject({ status: 'refused', reason: 'Stub policy refusal' })
    expect(data.trace[1].status).toBe('refused')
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

  it('returns no execution for an unknown, foreign-mode or malformed journal entry', () => {
    const data = buildConsoleData({ source: 'mock', workspaceId: 'default', steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [] }], runs: [null, { source: 'real', stepId: 'sign-in', result: {} }, { source: 'mock', stepId: 'invented', result: {} }, { source: 'mock', stepId: 'sign-in', result: null }] })
    expect(data.hops[0].status).toBe('not-run')
    expect(data.trace).toEqual([])
    expect(data.tokens).toEqual([])
  })
})

describe('Real flow renewals with a fully stubbed PingOne client', () => {
  it('does not reuse prior-run descendants after a second completed sign-in', async () => {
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
      async specialistExchange() { calls.push('payouts'); return { status: 200, json: { access_token: `payouts-${++tokenCount}` } } },
    }
    let liveFetches = 0
    const realFlow = createRealFlow({ pingone, netguard: { fetchImpl: async () => { liveFetches++; throw new Error('not allowed in the stubbed test') } } })
    for (let n = 0; n < 2; n++) {
      expect((await realFlow.runStep('sign-in')).piFlow.id).toBe('flow-stub')
      expect((await realFlow.signInSubmit({ username: 'test', password: 'test' })).ok).toBe(true)
    }
    const stale = await realFlow.runStep('exchange-payouts')
    expect(stale.response.error).toBe('stale_run')
    expect((await realFlow.runStep('mcp-payouts')).response.error).toBe('stale_run')
    await realFlow.runStep('external-agent')
    await realFlow.runStep('third-party-exchange')
    expect((await realFlow.runStep('concierge-decides')).ok).toBe(true)
    expect((await realFlow.runStep('exchange-payouts')).status).toBe(200)
    expect(calls.filter((call) => typeof call === 'string')).toEqual(['sign-in', 'sign-in', 'external', 'third-party', 'payouts'])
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

describe('Console data: same adapter over stubbed Real steps', () => {
  beforeEach(() => {
    Object.assign(process.env, REAL_ENV, { DEMO_MODE: 'real' })
  })

  function fakeReal() {
    const captured = []
    const results = []
    return {
      captured,
      results,
      reset() { captured.length = 0; results.length = 0 },
      async signInSubmit() {
        captured.push({ hop: 1, label: 'Sign in', raw: RAW, decoded: { sub: 'user-7' }, changed: [] })
        return { ok: true, status: 200, response: { access_token: RAW, token_type: 'Bearer' } }
      },
      async runStep(step, overrides = {}) {
        if (step === 'sign-in') {
          results.push(step)
          return { ok: true, step, piFlow: { id: 'flow-stub', status: 'USERNAME_PASSWORD_REQUIRED' } }
        }
        const result = {
          'external-agent': { ok: true, step, external: { subject: RAW, actor: RAW }, response: { note: 'stubbed upstream' } },
          'third-party-exchange': { ok: true, step, status: 200, request: { headers: { Authorization: `Basic ${RAW}` } }, response: { access_token: RAW } },
          'concierge-decides': { ok: true, step, decision: { matched: true, specialist: 'meridian-payouts', tool: 'query_account_payouts' } },
          'exchange-payouts': { ok: true, step, status: 200, response: { access_token: RAW } },
          'mcp-payouts': { ok: true, step, status: 200, response: { jsonrpc: '2.0', result: { content: [] } }, gatewayTrace: [{ status: 200, trace: { source: 'real' } }] },
        }[step] ?? { ok: false, step, status: 404, error: 'unknown_step' }
        const refusals = {
          'person-token': { status: 401, error: 'missing_act_sub', reason: 'Privilege requires act.sub on this door; a person token cannot be used.' },
          'other-tool': { status: 403, error: 'tool_not_allowed', reason: "The policy lists only this specialist's tools, and take_guest_payment is not one." },
          'wrong-door': { status: 403, error: 'insufficient_scope', reason: 'The token is not scoped for this specialist door (aud meridian-payouts-rs).' },
        }
        const refusal = step === 'mcp-payouts' && (overrides.body?.token === '{token:person}' ? refusals['person-token'] : overrides.body?.tool === 'take_guest_payment' ? refusals['other-tool'] : overrides.body?.door === 'meridian-payments' ? refusals['wrong-door'] : null)
        results.push(step)
        return refusal ? { ok: true, step, refused: refusal, traceNote: 'Stubbed Real local claim pre-check; no gateway call.' } : result
      },
    }
  }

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

  it('keeps a stubbed Real upstream refusal in its own hop with no token invented', async () => {
    const realFlow = fakeReal()
    realFlow.runStep = async (step) => ({ ok: false, step, status: 403, response: { error: 'access_denied', error_description: 'Stub policy refused the exchange' } })
    app = createApp({ realFlow, runLogWrite: () => {}, runObsReaders: [] })
    await run({ step: 'third-party-exchange' })
    const data = (await consoleData()).body
    expect(data.hops.find((hop) => hop.id === 'third-party-exchange')).toMatchObject({ status: 'refused', reason: 'Stub policy refused the exchange' })
    expect(data.tokens).toEqual([])
    expect(data.trace.at(-1).detail.response.access_token).toBeUndefined()
  })
})

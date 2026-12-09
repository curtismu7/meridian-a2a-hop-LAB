import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { createCapture } from '../src/recordings/capture.mjs'
import { loadRecordings } from '../src/recordings/replay.mjs'
import { mockRun, mockRuns } from '../src/recordingSupport.js'
import { CONSOLE_PRESETS } from '../src/consoleActions.js'
import { checkMockText } from '../src/recordings/check-mock-text.mjs'

describe('configured deterministic Mock twins', () => {
  it('exports all concierge presets and keeps each turn scoped to its own execution', async () => {
    const runs = await mockRuns()
    expect(runs.map((run) => run.useCase)).toEqual(['recent-payouts', 'account-balance', 'guest-payment', 'no-specialist'])
    // Console projection records actual attempts, never synthetic not-run hops.
    expect(runs.filter((run) => ['recent-payouts', 'account-balance'].includes(run.useCase)).every((run) => run.hops.length === 6)).toBe(true)
    expect(runs.find((run) => run.useCase === 'no-specialist').hops).toHaveLength(4)
    expect(runs.find((run) => run.useCase === 'guest-payment').hops).toHaveLength(6)
    expect(runs.filter((run) => !['guest-payment', 'no-specialist'].includes(run.useCase)).every((run) => run.hops.filter((hop) => hop.n !== 7).length === 6)).toBe(true)
    expect(runs.find((run) => run.useCase === 'no-specialist').hops.filter((hop) => hop.n !== 7)).toHaveLength(4)
    expect(runs.find((run) => run.useCase === 'guest-payment').hops.filter((hop) => hop.verdict !== 'skip')).toHaveLength(6)
    expect(runs.filter((run) => run.useCase !== 'guest-payment').every((run) => run.outcome === 'RESULT')).toBe(true)
    expect(runs.find((run) => run.useCase === 'guest-payment')).toMatchObject({ outcome: 'DENY' })
  })

  it('applies the fixed third-party and door refusal overrides', async () => {
    for (const useCase of ['unknown-iss', 'actor-token-type-access', 'skip-concierge', 'other-specialist-tool', 'wrong-door']) {
      const run = await mockRun(useCase)
      expect(run.outcome, useCase).toBe('DENY')
      expect(run.hops.some((hop) => hop.verdict === 'deny'), useCase).toBe(true)
    }
  })

  it('reports the accepted no-actor variant without inventing a denial', async () => {
    const run = await mockRun('no-actor-token')
    expect(run.outcome).toBe('RESULT')
    expect(run.hops.some((hop) => hop.verdict === 'deny')).toBe(false)
    expect(run.hops.find((hop) => hop.n === 3)).toMatchObject({ verdict: 'ok', note: /accepted as expected.*token without act.*normal delegation chain is unchanged/i, response: { status: 200, body: { outcome: 'completed', variant: 'no-actor-token', variantOutcome: 'accepted', actClaimPresent: false, claims: { sub: 'jordan' }, experiment: { id: 'no-actor-token', exchangeAccepted: true, actClaimPresent: false, claims: { sub: 'jordan' } } } } })
    expect(run.hops.find((hop) => hop.n === 3).response.body.claims).not.toHaveProperty('act')
  })
})

const dirs = []
function fixture(recording, config = { realHosts: ['real.invalid'] }, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-recording-test-'))
  dirs.push(dir)
  if (recording) fs.writeFileSync(path.join(dir, 'recent-payouts.json'), typeof recording === 'string' ? recording : JSON.stringify(recording))
  fs.writeFileSync(path.join(dir, 'recordings.config.json'), JSON.stringify(config))
  const replay = loadRecordings({ dir, labVersion: '0.1.0', now: () => new Date('2026-12-08T12:00:00Z'), env })
  return { replay, params: config === undefined ? {} : { other: true } }
}
const hop = { n: 1, kind: 'sign-in', from: 'browser', to: 'idp', title: 'Sign in', label: 'Sign in', fact: 'done', note: 'Sign in', verdict: 'ok', request: {}, response: {}, source: 'recorded', recordedAt: '2026-12-01' }
const recording = (overrides = {}) => ({ format: 'recording/1', useCase: 'recent-payouts', params: {}, labVersion: '0.1.0', recordedAt: '2026-12-01', outcome: 'RESULT', hops: [hop], reply: 'The Mock reply is supplied by the preparation view.', ...overrides })

afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

describe('reviewed recording boundary', () => {
  it('replays only a matching current file; version, age, params, corruption and off fall back to Mock', () => {
    expect(fixture(recording()).replay.find('recent-payouts', {}).hops[0].source).toBe('recorded')
    for (const [rec, config, env] of [[recording({ labVersion: 'old' }), undefined, {}], [recording({ recordedAt: '2026-09-08' }), undefined, {}], ['not JSON', undefined, {}], [recording(), undefined, { MOCK_RECORDINGS: 'off' }]]) {
      const { replay, params } = fixture(rec, config, env)
      expect(replay.find('recent-payouts', params)).toBeNull()
      expect(replay.doctorChecks()[0].detail).toMatch(/Mock|ignored|off/)
    }
  })

  it('labels a valid matching recording and never matches a different preset or parameters', () => {
    const { replay } = fixture(recording())
    expect(replay.find('recent-payouts', {})).toMatchObject({ source: 'recorded', recordedAt: '2026-12-01' })
    expect(replay.find('recent-payouts', { other: true })).toBeNull()
    expect(replay.find('unknown-iss', {})).toBeNull()
    expect(replay.doctorChecks()[0].detail).toMatch(/replays/)
  })

  it('accepts no file unless Real hosts are configured for the reviewer validation', () => {
    expect(fixture(recording(), {}).replay.find('recent-payouts', {})).toBeNull()
    expect(fixture(recording(), {}).replay.doctorChecks()[0].detail).toMatch(/ignored/)
  })

  it('keeps capture closed while the pinned catalog prose fails the published Mock-text gate', async () => {
    const runs = await Promise.all(CONSOLE_PRESETS.map((preset) => mockRun(preset.id)))
    const rows = checkMockText(runs, { cast: [], realHosts: ['test.invalid'], extraClaims: [] })
    // Seven catalog request-secret rows and six successful-tool bearer-token
    // rows still block capture. Item 10's successful guest-payment action adds
    // two rows versus the former premature stop; capture remains closed.
    expect(runs.filter((run) => ['recent-payouts', 'account-balance'].includes(run.useCase)).every((run) => run.hops.length === 6)).toBe(true)
    expect(runs.find((run) => run.useCase === 'no-specialist').hops).toHaveLength(4)
    expect(runs.find((run) => run.useCase === 'guest-payment').hops).toHaveLength(6)
    // Keep capture closed; do not alter the vendored catalog to hide failures.
    expect(rows).toHaveLength(13)
    expect(rows.every((row) => /^recording\.hops\[(?:3|4|5|6)\]\.spec\.\[key\]$/.test(row.where))).toBe(true)
    expect(rows.every((row) => /credential/.test(row.rule))).toBe(true)
  })

  it('resolves the async deterministic twin before export and includes the current lab version', async () => {
    const previous = Object.fromEntries(['DEMO_MODE', 'MERIDIAN_PINGONE_ENV_ID', 'MERIDIAN_CONCIERGE_CLIENT_ID', 'MERIDIAN_CONCIERGE_CLIENT_SECRET'].map((key) => [key, process.env[key]]))
    Object.assign(process.env, { DEMO_MODE: 'real', MERIDIAN_PINGONE_ENV_ID: 'stub', MERIDIAN_CONCIERGE_CLIENT_ID: 'stub', MERIDIAN_CONCIERGE_CLIENT_SECRET: 'stub' })
    const captured = []
    const realFlow = {
      captured,
      reset() {},
      async signInSubmit() {
        captured.push({ label: 'Sign in', raw: 'stub-token', decoded: { sub: 'user-7' } })
        return { ok: true, status: 200, response: { access_token: 'stub-token' } }
      },
      async runStep(step, overrides) {
        const label = { 'third-party-exchange': 'Third-party exchange: external agent -> domain token', 'exchange-payouts': 'Exchange: concierge -> payouts' }[step]
        if (label) captured.push({ label, raw: 'stub-token', decoded: { sub: 'user-7', iss: 'https://test.invalid/env', aud: 'meridian-payouts', scope: 'payouts.read', act: { sub: 'meridian-concierge' } } })
        if (step === 'mcp-payouts') return { ok: true, step, refused: { status: 403, error: 'insufficient_scope', reason: 'This door is not valid for the selected specialist.' }, traceNote: 'Stubbed Real local claim pre-check; no gateway call.' }
        return { ok: true, step, status: 200, response: { access_token: 'stub-token' }, decision: step === 'concierge-decides' ? { matched: true, specialist: 'meridian-payouts', tool: 'query_account_payouts' } : undefined }
      },
    }
    try {
      // This twin intentionally has no pinned-catalog prose: this test proves
      // the async boundary and version, while the preceding test pins that gate.
      const mockTwin = vi.fn(async (useCase) => {
        const twin = await mockRun(useCase)
        for (const hop of twin.hops) delete hop.spec
        return twin
      })
      const app = createApp({ realFlow, mockTwin, runLogWrite: () => {}, runObsReaders: [], recordingConfig: { cast: [], realHosts: ['test.invalid'], extraClaims: [] }, replay: { find: () => null, doctorChecks: () => [] } })
      await request(app).post('/api/flow/sign-in-submit').send({ username: 'stub', password: 'stub' })
      const run = await request(app).post('/api/console-data/run').send({ presetId: 'wrong-door' })
      expect(run.status).toBe(200)
      const response = await request(app).post('/api/recordings/capture').send({ useCase: 'wrong-door' })
      expect(response.status).toBe(200)
      expect(mockTwin).toHaveBeenCalledWith('wrong-door')
      expect(JSON.parse(response.text)).toMatchObject({ labVersion: '0.1.0', outcome: 'DENY' })
    } finally {
      for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value
    }
  })

  it('cancels export preprocessing whose asynchronous twin resolves after a mode switch', async () => {
    const previous = Object.fromEntries(['DEMO_MODE', 'MERIDIAN_PINGONE_ENV_ID', 'MERIDIAN_CONCIERGE_CLIENT_ID', 'MERIDIAN_CONCIERGE_CLIENT_SECRET'].map((key) => [key, process.env[key]]))
    Object.assign(process.env, { DEMO_MODE: 'real', MERIDIAN_PINGONE_ENV_ID: 'stub', MERIDIAN_CONCIERGE_CLIENT_ID: 'stub', MERIDIAN_CONCIERGE_CLIENT_SECRET: 'stub' })
    const realFlow = {
      captured: [{ label: 'Sign in', raw: 'stub-token', decoded: {} }], reset() { this.captured.length = 0 },
      async signInSubmit() { return { ok: true, response: { access_token: 'stub-token' } } },
      async runStep() { throw new Error('mode switch must not execute a Real step') },
    }
    let releaseTwin
    const twinStarted = vi.fn()
    try {
      const app = createApp({ realFlow, mockTwin: async (useCase) => { twinStarted(useCase); await new Promise((resolve) => { releaseTwin = resolve }); return mockRun(useCase) }, runLogWrite: () => {}, runObsReaders: [], replay: { find: () => null, doctorChecks: () => [] } })
      const exporting = request(app).post('/api/recordings/capture').send({ useCase: 'recent-payouts' })
      exporting.then(() => {})
      await vi.waitFor(() => expect(twinStarted).toHaveBeenCalledWith('recent-payouts'))
      let switchSettled = false
      const switchArrived = vi.fn()
      const switching = request(app).post('/api/mode').send({ mode: 'mock' })
      switching._server.once('request', (req) => { if (req.url === '/api/mode') switchArrived() })
      switching.then(() => { switchSettled = true })
      await vi.waitFor(() => expect(switchArrived).toHaveBeenCalledOnce())
      expect(switchSettled).toBe(false)
      releaseTwin()
      expect((await exporting).status).toBe(409)
      expect((await exporting).body).toEqual({ error: 'execution_cancelled' })
      expect((await switching).status).toBe(200)
      expect(process.env.DEMO_MODE).toBe('mock')
    } finally {
      for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value
    }
  })

  it('cancels an export whose asynchronous twin resolves after Start over', async () => {
    const previous = Object.fromEntries(['DEMO_MODE', 'MERIDIAN_PINGONE_ENV_ID', 'MERIDIAN_CONCIERGE_CLIENT_ID', 'MERIDIAN_CONCIERGE_CLIENT_SECRET'].map((key) => [key, process.env[key]]))
    Object.assign(process.env, { DEMO_MODE: 'real', MERIDIAN_PINGONE_ENV_ID: 'stub', MERIDIAN_CONCIERGE_CLIENT_ID: 'stub', MERIDIAN_CONCIERGE_CLIENT_SECRET: 'stub' })
    const captured = []
    const realFlow = {
      captured, reset() { captured.length = 0 },
      async signInSubmit() { captured.push({ label: 'Sign in', raw: 'stub-token', decoded: { sub: 'user-7' } }); return { ok: true, status: 200, response: { access_token: 'stub-token' } } },
      async runStep(step) { return { ok: true, step, status: 200, response: { access_token: 'stub-token' }, decision: step === 'concierge-decides' ? { matched: true, specialist: 'meridian-payouts', tool: 'query_account_payouts' } : undefined } },
    }
    let releaseTwin
    const twinStarted = vi.fn()
    try {
      const app = createApp({ realFlow, mockTwin: async (useCase) => { twinStarted(useCase); await new Promise((resolve) => { releaseTwin = resolve }); return mockRun(useCase) }, runLogWrite: () => {}, runObsReaders: [], recordingConfig: { cast: [], realHosts: ['test.invalid'], extraClaims: [] }, replay: { find: () => null, doctorChecks: () => [] } })
      await request(app).post('/api/flow/sign-in-submit').send({ username: 'stub', password: 'stub' })
      expect((await request(app).post('/api/console-data/run').send({ presetId: 'recent-payouts' })).status).toBe(200)
      const exporting = request(app).post('/api/recordings/capture').send({ useCase: 'recent-payouts' })
      exporting.then(() => {})
      await vi.waitFor(() => expect(twinStarted).toHaveBeenCalledWith('recent-payouts'))
      let resetSettled = false
      const resetArrived = vi.fn()
      const resetting = request(app).post('/api/flow/reset')
      resetting._server.once('request', (req) => { if (req.url === '/api/flow/reset') resetArrived() })
      resetting.then(() => { resetSettled = true })
      await vi.waitFor(() => expect(resetArrived).toHaveBeenCalledOnce())
      expect(resetSettled).toBe(false)
      releaseTwin()
      expect((await exporting).status).toBe(409)
      expect((await exporting).body).toEqual({ error: 'execution_cancelled' })
      expect((await resetting).status).toBe(200)
    } finally {
      for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value
    }
  })

  it('capture is absent in Mock and hosted; explicit Real export is memory-only and clears', async () => {
    const mock = createCapture({ mode: () => 'mock' })
    expect((await mock.handle({ method: 'POST', body: { useCase: 'recent-payouts' } })).status).toBe(404)
    let mode = 'real'
    const raw = recording({ hops: [hop], format: undefined, useCase: undefined, recordedAt: undefined })
    const scrubRun = vi.fn()
    const real = createCapture({ mode: () => mode, hosted: () => false, scrub: { realHosts: ['real.invalid'], mock: recording } })
    expect(real.has('recent-payouts')).toBe(false)
    real.hold('recent-payouts', raw)
    expect((await real.handle({ method: 'POST', body: { useCase: 'recent-payouts' } })).status).toBe(200)
    real.clear()
    expect((await real.handle({ method: 'POST', body: { useCase: 'recent-payouts' } })).status).toBe(404)
    mode = 'mock'
    expect((await real.handle({ method: 'POST', body: { useCase: 'recent-payouts' } })).status).toBe(404)
    expect(scrubRun).not.toHaveBeenCalled() // this test deliberately does not create or export a recording
  })
})

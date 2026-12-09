import express from 'express'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createNetguard } from './netguard.js'
import { createWorkspaces, DEFAULT_WORKSPACE, WORKSPACE_HEADER } from './workspaces.js'
import { createFlow, ExperimentBoundaryError } from './flow/orchestrator.js'
import { createRealFlow } from './flow/realFlow.js'
import { shelfInfo } from './shelfLink.js';
import { createRunLog, observeStep, observeSignIn, buildRunRecord } from './runLog.js'
import { RunObsError } from './runObservability.js'
import { readersFromEnv } from './runObservabilityReaders.js'
import { buildConsoleData } from './consoleData.js'
import { runConsolePreset } from './consoleActions.js'
import { loadRecordings } from './recordings/replay.mjs'
import { createCapture } from './recordings/capture.mjs'
import recordingConfig from '../../recordings/recordings.config.json' with { type: 'json' }
import packageInfo from '../../package.json' with { type: 'json' }
import { mockRun, evidenceForTrace } from './recordingSupport.js'

// runLog / runLogWrite: the run's decision log and where its one-line-per-decision output goes (stdout by default). runObsReaders: the
// log readers for a Real record (readersFromEnv() by default: Elasticsearch with a read-only key, nothing else unless opted in).
// realFlow: replaces the Real flow (the tests inject a fake, since the real one needs a live PingOne tenant).
export function createApp({ runLog: injectedRunLog, runLogWrite, runObsReaders, flow: injectedMockFlow, realFlow: injectedRealFlow, recordingConfig: injectedRecordingConfig = recordingConfig, mockTwin = mockRun, replay = loadRecordings({ dir: path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../recordings'), labVersion: packageInfo.version }) } = {}) {
  const app = express()
  app.disable('x-powered-by')
  // DNS-rebinding defence, matching obo-lab-LAB's hostCheck: only Host counts, never X-Forwarded-Host.
  const loopbackHost = (host) => host === 'localhost' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host)
  const validHost = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i
  const extra = new Set(['meridian-a2a-hop.local.ping-devops.com'])
  for (const host of String(process.env.LAB_ALLOWED_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)) {
    if (validHost.test(host)) extra.add(host)
    else console.warn(`[meridian-a2a-hop] ignoring invalid LAB_ALLOWED_HOSTS entry: ${host}`)
  }
  app.use((req, res, next) => {
    const raw = String(req.headers.host || '').toLowerCase()
    const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(raw)
    const host = bracketed ? bracketed[1] : /^[^[\]]+(?::\d+)?$/.test(raw) ? raw.replace(/:\d+$/, '') : ''
    if ((bracketed ? host !== '::1' : !loopbackHost(host)) && (!validHost.test(host) || !extra.has(host))) {
      return res.status(403).json({ error: 'bad_host', message: 'Host must be loopback or on LAB_ALLOWED_HOSTS' })
    }
    next()
  })
  app.use(express.json({ limit: '256kb' }))

  const mode = () => (process.env.DEMO_MODE === 'real' ? 'real' : 'mock')

  const netguard = createNetguard({
    mode,
    liveOrigins: () => {
      const envId = process.env.MERIDIAN_PINGONE_ENV_ID
      const origins = []
      if (envId) origins.push(new URL(`https://auth.pingone.com/${envId}`).origin)
      for (const k of ['MERIDIAN_MCP_DOOR_PAYOUTS_URL', 'MERIDIAN_MCP_DOOR_PAYMENTS_URL']) {
        if (process.env[k]) origins.push(new URL(process.env[k]).origin)
      }
      return origins
    },
  })
  const flow = injectedMockFlow ?? createFlow()
  const realFlow = injectedRealFlow ?? createRealFlow({ netguard })
  const runLog = injectedRunLog ?? createRunLog({ write: runLogWrite })
  // The synchronous shared scrubber receives an already-built deterministic Mock
  // twin on every export request. It never invokes async lab execution itself.
  const recordingScrub = { ...injectedRecordingConfig, mock: null }
  const recordingCapture = createCapture({ mode, scrub: recordingScrub })
  let engineTail = Promise.resolve()
  let engineGeneration = 0
  // Retain only server-authorized preset IDs and journal correlation IDs. No prompt
  // text, credential or token is retained here; Reset invalidates the whole record.
  const presetRuns = { mock: [], real: [] }
  const rememberPreset = (source, workspaceId, presetId, journalIds, runId) => {
    if (workspaceId !== DEFAULT_WORKSPACE) return
    presetRuns[source] = [{ presetId, journalIds: journalIds.slice(0, 60).map((entry) => entry.id), runId }]
  }
  const retainedPresets = (source, workspaceId, runs) => {
    if (workspaceId !== DEFAULT_WORKSPACE) return []
    const retained = new Map((runs.entries || []).map((entry) => [entry.id, entry]))
    return presetRuns[source].filter((action) => action.runId === runs.runId && !runs.truncated && action.journalIds.every((id) => retained.has(id))).map(({ presetId, journalIds }) => ({ presetId, journalIds }))
  }
  const enqueue = (work, { cancel = false } = {}) => {
    const run = engineTail.then(async () => {
      // Read both generations when dequeued: an earlier reset may have arrived
      // after this request reached Express but before its I/O actually starts.
      const generation = engineGeneration
      return cancel && run.generation !== generation ? { cancelled: true } : work(() => generation === engineGeneration)
    })
    run.generation = engineGeneration
    engineTail = run.catch(() => {})
    return run
  }
  app.use('/api/recordings/capture', async (req, res, next) => {
    const prepared = await enqueue(async (current) => {
      try { recordingScrub.mock = req.body?.useCase ? await mockTwin(req.body.useCase) : null }
      catch { recordingScrub.mock = null }
      return current() ? { ready: true } : { cancelled: true }
    }, { cancel: true })
    if (prepared.cancelled) return res.status(409).json({ error: 'execution_cancelled' })
    next()
  })
  // Who the current run is about, read from the newest captured token's claims (never the token itself).
  const who = () => {
    const claims = (mode() === 'real' ? realFlow.captured : flow.captured).at(-1)?.decoded
    return { sub: claims?.sub, actor: claims?.act?.client_id || claims?.act?.sub }
  }
  const workspaces = createWorkspaces({
    build: (id) => ({ id }),
    reset: (ws) => {
      if (ws.id === DEFAULT_WORKSPACE) flow.reset()
      return ws
    },
  })
  // Workspace scoping middleware (rule 13): every /api/* route sees req.workspaceId.
  app.use('/api', (req, _res, next) => {
    try {
      req.workspaceId = req.get(WORKSPACE_HEADER) || DEFAULT_WORKSPACE
      workspaces.get(req.workspaceId)
      next()
    } catch (e) {
      next(e)
    }
  })

  app.get('/api/health', (_req, res) => {
    res.json({ app: 'demo-health/1', state: 'ready', mode: mode() })
  })

  app.get('/api/netguard/self-test', async (_req, res) => {
    res.json(await netguard.selfTest())
  })

  // The header "Shelf" button. Registered unconditionally: it used to sit inside the web-build check below, so it was missing whenever web/dist was absent.
  app.get('/api/shelf', (_req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json(shelfInfo())
  })

  app.get('/api/info', (_req, res) => {
    const realConfigured = Boolean(
      process.env.MERIDIAN_PINGONE_ENV_ID &&
        process.env.MERIDIAN_CONCIERGE_CLIENT_ID &&
        process.env.MERIDIAN_CONCIERGE_CLIENT_SECRET,
    )
    res.json({
      app: 'meridian-a2a-hop',
      mode: mode(),
      realAvailable: realConfigured,
      realConfigured,
      workspaceId: DEFAULT_WORKSPACE,
      demoUser: process.env.MERIDIAN_USER_USERNAME || '',
      banner:
        mode() === 'mock'
          ? 'Simulation: every issuer, door and tool on this page is local. Nothing leaves this machine.'
          : 'Real: exchanges hit your PingOne tenant; doors are the live Privilege gateway.',
    })
  })

  app.post('/api/mode', async (req, res) => {
    const want = req.body && req.body.mode
    if (want !== 'mock' && want !== 'real') {
      return res.status(400).json({ error: 'mode must be "mock" or "real"' })
    }
    const realConfigured = Boolean(
      process.env.MERIDIAN_PINGONE_ENV_ID &&
        process.env.MERIDIAN_CONCIERGE_CLIENT_ID &&
        process.env.MERIDIAN_CONCIERGE_CLIENT_SECRET,
    )
    if (want === 'real' && !realConfigured) {
      return res.status(409).json({ error: 'Real mode is not configured (set MERIDIAN_* in the shared env).' })
    }
    // A mode change is an engine reset boundary too: wait for outstanding I/O,
    // cancel queued work, then discard any state its late supplier just wrote.
    engineGeneration += 1
    await enqueue(() => {
      flow.reset()
      realFlow.reset()
      runLog.invalidateCredentials()
      recordingCapture.clear()
      presetRuns.mock = []
      presetRuns.real = []
      process.env.DEMO_MODE = want
    })
    res.json({ mode: mode() })
  })

  // ---- Flow routes ----
  app.get('/api/flow/steps', (_req, res) => res.json({ steps: flow.STEPS }))

  app.get('/api/flow/captured', (req, res) => {
    const active = mode() === 'real' ? realFlow.captured : flow.captured
    res.json({ tokens: active })
  })

  app.post('/api/flow/reset', async (req, res) => {
    // Mock keeps the main experiment boundary: another workspace cannot clear
    // the default one's held state. Real execution shares its engine in every
    // workspace, so any workspace's explicit Reset discards that engine and
    // the journals containing its now-unusable credentials.
    if (mode() === 'real' || req.workspaceId === DEFAULT_WORKSPACE) {
      engineGeneration += 1
      await enqueue(() => {
        flow.reset()
        realFlow.reset()
        runLog.reset()
        recordingCapture.clear()
        presetRuns.mock = []
        presetRuns.real = []
      })
    }
    res.json({ ok: true })
  })

  app.post('/api/flow/external-tokens', async (_req, res) => {
    const result = await enqueue(async (current) => {
      const tokens = await flow.mintExternalTokens()
      return current() ? tokens : { cancelled: true }
    }, { cancel: true })
    if (result.cancelled) return res.status(409).json({ error: 'execution_cancelled' })
    const { subject, actor } = result
    res.json({ subject, actor })
  })

  function recordSignIn({ source, result, workspaceId, before }) {
    const captured = source === 'real' ? realFlow.captured : flow.captured
    // recordStep owns generation boundaries equally for direct, HTTP and pi.flow sign-ins.
    return runLog.recordStep({ source, stepId: 'sign-in', result, workspaceId, newTokens: captured.filter((token) => !before.has(token)) })
  }

  async function executeStep({ source, step, overrides, workspaceId, current = () => true, startRun = false }) {
    if (!current()) return { cancelled: true }
    const before = new Set(source === 'real' ? realFlow.captured : flow.captured)
    const result = source === 'real' ? await realFlow.runStep(step, overrides) : await flow.runStep(step, overrides, { id: workspaceId })
    if (!current()) return { cancelled: true }
    // sentToken is only for observeStep's identity boundary. The journal and
    // every HTTP response get the same result without this raw bearer token.
    const { sentToken, ...publicResult } = result
    const entry = step === 'sign-in' ? recordSignIn({ source, result: publicResult, workspaceId, before })
      : runLog.recordStep({ source, stepId: step, result: publicResult, overrides, workspaceId, newTokens: (source === 'real' ? realFlow.captured : flow.captured).filter((token) => !before.has(token)), startRun })
    for (const e of observeStep({ source, stepId: step, result, who: who() })) runLog.record(e)
    return { ...publicResult, entry }
  }

  app.post('/api/flow/run', async (req, res) => {
    const { step, overrides } = req.body || {}
    let result
    try {
      result = await enqueue((current) => executeStep({ source: mode(), step, overrides, workspaceId: req.workspaceId, current }), { cancel: true })
    } catch (e) {
      if (!(e instanceof ExperimentBoundaryError)) throw e
      return res.status(e.status).json({ ok: false, step, status: e.status, variant: overrides.refusal, variantOutcome: 'unknown', outcome: 'The Mock experiment is available only in the default workspace. Its in-memory tokens are not workspace-scoped.', response: { error: e.code, error_description: e.message } })
    }
    if (result.cancelled) return res.status(409).json({ error: 'execution_cancelled' })
    const { entry, ...response } = result
    // The journal ID is correlation only. Classic retains richer local evidence
    // across Console restoration only while this exact execution remains latest.
    res.json({ ...response, journalId: entry.id })
  })

  // pi.flow native sign-in: the UI collects credentials and posts them here (real mode only).
  app.post('/api/flow/sign-in-submit', async (req, res) => {
    if (mode() !== 'real') return res.status(409).json({ error: 'sign-in-submit is a real-mode route' })
    const { username, password } = req.body || {}
    const source = mode()
    const outcome = await enqueue(async (current) => {
      const before = new Set(realFlow.captured)
      const result = await realFlow.signInSubmit({ username, password })
      if (!current()) return { cancelled: true }
      if (result.error !== 'no_flow') recordSignIn({ source, result, workspaceId: req.workspaceId, before })
      if (result.response?.access_token || (result.ok === false && typeof result.status === 'number')) for (const e of observeSignIn({ source, outcome: result, who: who() })) runLog.record(e)
      return result
    }, { cancel: true })
    if (outcome.cancelled) return res.status(409).json({ error: 'execution_cancelled' })
    res.json(outcome)
  })

  function consoleDataFor(req) {
    const source = mode()
    const runs = runLog.stepsForSource(source, req.workspaceId)
    return { ...buildConsoleData({
      source,
      workspaceId: req.workspaceId,
      steps: flow.STEPS,
      runs,
    }), presetRuns: retainedPresets(source, req.workspaceId, runs) }
  }

  // Console projection: never executes a hop. Raw tokens/credentials are redacted at this boundary.
  app.get('/api/console-data', (req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json(consoleDataFor(req))
  })

  app.get('/api/recordings', (_req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json({ checks: replay.doctorChecks(), captureAvailable: mode() === 'real' })
  })

  // Explicit owner capture/export only. Mock and hosted have no route; the raw run stays in memory.
  app.post('/api/recordings/capture', (req, res) => recordingCapture.route(req, res))

  app.post('/api/console-data/run', async (req, res) => {
    const useCase = req.body?.presetId
    const step = ['unknown-iss', 'actor-token-type-access', 'no-actor-token'].includes(useCase) ? 'third-party-exchange' : 'mcp-payouts'
    // A queued mode switch may change Mock/Real, so this boundary is checked
    // inside the exclusive callback before any prerequisite mutates the engine.
    // A single shared engine is mutated by only one operation at a time. Reset
    // increments the generation, cancelling queued work and suppressing late I/O.
    let execution
    try {
      execution = await enqueue(async (current) => {
      // The preset, engine and journal all stay in one mode for this whole action.
      const source = mode()
      const recorded = source === 'mock' ? replay.find(useCase, {}) : null
      const executionRuns = []
      const result = await runConsolePreset({
        source, id: useCase,
        runStep: async (step, overrides) => {
          if (!current()) return { ok: false, cancelled: true }
          if (recorded) return { ok: true, status: 200, recorded: true }
          const { entry, ...stepResult } = await executeStep({ source, step, overrides, workspaceId: req.workspaceId, current, startRun: source === 'mock' && executionRuns.length === 0 })
          if (entry) executionRuns.push(entry)
          return stepResult
        },
        // Mode changes invalidate journal credentials with the engine reset;
        // other preserved per-mode evidence may still supply this run's history.
        signedIn: () => runLog.signInFor(source, req.workspaceId),
        workspaceId: req.workspaceId,
      })
      if (!current()) return { cancelled: true }
      if (!result) return result
      const journalIds = executionRuns.map((entry) => entry.id)
      const data = buildConsoleData({ source, workspaceId: req.workspaceId, steps: flow.STEPS, runs: runLog.stepsForSource(source, req.workspaceId) })
      const response = { ...result, data: { ...data, presetRuns: [] }, journalIds }
      if (!result.pending && !result.reason && !recorded) {
        rememberPreset(source, req.workspaceId, useCase, executionRuns, data.runId)
        response.data.presetRuns = retainedPresets(source, req.workspaceId, runLog.stepsForSource(source, req.workspaceId))
      }
      if (recorded) {
        // A recording is a separate generation of evidence, not a caption over
        // any earlier live journal or token claims.
        response.data = { ...buildConsoleData({ source, workspaceId: req.workspaceId, steps: flow.STEPS, runs: [] }), trace: [], tokens: [] }
        response.recorded = { source: recorded.source, recordedAt: recorded.recordedAt, params: recorded.params, hops: recorded.hops }
      }
      const executionData = buildConsoleData({ source, workspaceId: req.workspaceId, steps: flow.STEPS, runs: executionRuns })
      if (source === 'real' && !result.pending && !result.reason) recordingCapture.hold(useCase, { params: {}, hops: evidenceForTrace(executionData, journalIds), outcome: executionData.trace.some((hop) => hop.status === 'refused') ? 'DENY' : 'RESULT', reply: 'Use the lab Mock reply; Real prose is not kept.', startedAt: executionData.trace[0]?.at, labVersion: packageInfo.version, inFlight: false })
      return response
      }, { cancel: true })
    } catch (e) {
      if (!(e instanceof ExperimentBoundaryError)) throw e
      return res.status(e.status).json({ ok: false, step, status: e.status, variant: useCase, variantOutcome: 'unknown', outcome: 'The Mock experiment is available only in the default workspace. Its in-memory tokens are not workspace-scoped.', response: { error: e.code, error_description: e.message } })
    }
    if (!execution) return res.status(404).json({ error: 'unknown_console_preset' })
    if (execution.cancelled) return res.status(409).json({ error: 'execution_cancelled' })
    res.set('Cache-Control', 'no-store')
    res.status(execution.pending ? 202 : 200).json(execution)
  })

  // Run observability (rule 27): what each layer left behind for the CURRENT run, in the current mode. Mock rows are simulated
  // (computed by the mock on this run); Real rows are the replies the lab received plus whatever the Elasticsearch reader found.
  app.get('/api/run-observability', async (_req, res) => {
    const source = mode()
    res.set('Cache-Control', 'no-store')
    const events = runLog.forSource(source)
    if (!events.length) return res.status(204).end() // no run yet in this mode: not an error, the page shows its empty state
    try {
      res.json(await buildRunRecord({ source, events, who: who(), readers: runObsReaders ?? readersFromEnv() }))
    } catch (e) {
      if (e instanceof RunObsError) return res.status(e.status).json({ error: e.code, message: e.message })
      res.status(500).json({ error: 'run_observability_failed', message: 'The run record could not be built.' })
    }
  })

  // Static hosting: the built web app, with the API routes taking precedence.
  const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist')
  if (existsSync(dist)) {
    app.use(express.static(dist))
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')))
  }

  return app
}

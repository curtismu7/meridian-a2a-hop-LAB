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

// runLog / runLogWrite: the run's decision log and where its one-line-per-decision output goes (stdout by default). runObsReaders: the
// log readers for a Real record (readersFromEnv() by default: Elasticsearch with a read-only key, nothing else unless opted in).
// realFlow: replaces the Real flow (the tests inject a fake, since the real one needs a live PingOne tenant).
export function createApp({ runLog: injectedRunLog, runLogWrite, runObsReaders, realFlow: injectedRealFlow } = {}) {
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
  const flow = createFlow()
  const realFlow = injectedRealFlow ?? createRealFlow({ netguard })
  const runLog = injectedRunLog ?? createRunLog({ write: runLogWrite })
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

  app.post('/api/mode', (req, res) => {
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
    process.env.DEMO_MODE = want
    res.json({ mode: mode() })
  })

  // ---- Flow routes ----
  app.get('/api/flow/steps', (_req, res) => res.json({ steps: flow.STEPS }))

  app.get('/api/flow/captured', (req, res) => {
    const active = mode() === 'real' ? realFlow.captured : flow.captured
    res.json({ tokens: active })
  })

  app.post('/api/flow/reset', (req, res) => {
    if (req.workspaceId === DEFAULT_WORKSPACE) {
      flow.reset()
      realFlow.reset()
      runLog.reset()
    }
    res.json({ ok: true })
  })

  app.post('/api/flow/external-tokens', async (_req, res) => {
    const { subject, actor } = await flow.mintExternalTokens()
    res.json({ subject, actor })
  })

  app.post('/api/flow/run', async (req, res) => {
    const { step, overrides } = req.body || {}
    const source = mode()
    let result
    try {
      result = source === 'real' ? await realFlow.runStep(step, overrides) : await flow.runStep(step, overrides, { id: req.workspaceId })
    } catch (e) {
      if (!(e instanceof ExperimentBoundaryError)) throw e
      return res.status(e.status).json({ ok: false, step, status: e.status, variant: overrides.refusal, variantOutcome: 'unknown', outcome: 'The Mock experiment is available only in the default workspace. Its in-memory tokens are not workspace-scoped.', response: { error: e.code, error_description: e.message } })
    }
    for (const e of observeStep({ source, stepId: step, result, who: who() })) runLog.record(e)
    res.json(result)
  })

  // pi.flow native sign-in: the UI collects credentials and posts them here (real mode only).
  app.post('/api/flow/sign-in-submit', async (req, res) => {
    if (mode() !== 'real') return res.status(409).json({ error: 'sign-in-submit is a real-mode route' })
    const { username, password } = req.body || {}
    const outcome = await realFlow.signInSubmit({ username, password })
    if (outcome.response?.access_token || (outcome.ok === false && typeof outcome.status === 'number')) for (const e of observeSignIn({ source: 'real', outcome, who: who() })) runLog.record(e)
    res.json(outcome)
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

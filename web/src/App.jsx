import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api.js'
import { getPresenter, setPresenter } from './presenter.js'
import { fillCast } from './cast.js'
import { loadDiagram, DIAGRAM_IDS } from './diagrams/index.js'
import DiagramView from './DiagramView.jsx'
import Hop from './Hop.jsx'
import SignInForm from './SignInForm.jsx'
import ModeBanner from './ModeBanner.jsx'
import CapturedTokens from './CapturedTokens.jsx'
import VerifyMark from "./components/VerifyMark.jsx";
import { applyFontSize } from './top-menu/TopMenu.jsx'
import ShellBar from './top-menu/ShellBar.jsx'
import RunObservability from './run-observability/RunObservability.jsx'
import { AIRLINE } from './brand/airlineBrand.js'
// Opened from Customer Agent LAB (UC2.5 routes here): strip + header Back only. This lab is one fixed walkthrough with no scenario or
// vertical to preselect, so nothing else changes.
import ReturnLink from "./return-link/ReturnLink.jsx";
import TalkTrackDialog from "./talk-track/TalkTrackDialog.jsx";
import FloatingDialog from './floating-dialog/FloatingDialog.jsx'
import PreparationView from './preparation/PreparationView.jsx'
import talkMd from "../../docs/talk-track.md?raw";

import fs from 'node:fs'
const LAB_VERSION = (() => { try { return JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version || null; } catch { return null; } })()

// Where this lab's run leaves logs and where they stream (rule 27); the README says the same.
const RUN_STREAMS = [
  { product: 'This lab (server)', lives: 'its container stdout: one [time] INFO line per decision, with the actor and the outcome, never a token', streams: 'the collector to demo-logs-<service> when one is set up, then a SIEM; Mock rows are never read from it' },
  { product: 'PingOne (sign-in, token exchange)', lives: 'the PingOne audit activity API (SaaS)', streams: 'not shipped or read by this lab; Real shows the reply the lab received as a response row' },
  { product: 'Privilege agent gateway (the doors)', lives: 'local: cyonproxy.log in its log volume; hosted: the SIEM index ping-siem-events-v2 and the console Activity Logs', streams: 'the collector to ping-logs-privilege-gateway; the Privilege SIEM export' },
  { product: 'Payouts MCP backend', lives: 'Mock: in-process stub with no log; Real: the MCP server container stdout', streams: 'the collector to demo-logs-<service>' },
]

const REREAD_MS = 5000
const EXECUTABLE = new Set(['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts', 'mcp-payouts'])
export const LAB_ID = '/meridian-a2a-hop/'

const THEME_KEY = "ma2a.theme";
function initialTheme() {
  try {
    const shared = JSON.parse(localStorage.getItem(`${LAB_ID}.theme`) || 'null')
    if (['light', 'dark', 'auto'].includes(shared)) return shared
    const t = localStorage.getItem(THEME_KEY); if (t === "light" || t === "dark") return t
  } catch { /* storage blocked */ }
  return "auto";
}


export default function App() {
  const [info, setInfo] = useState(null)
  const [theme, setTheme] = useState(initialTheme)
  const [fontStep, setFontStep] = useState(() => { try { const f = localStorage.getItem("ma2a.font"); return ["S", "M", "L"].includes(f) ? f : "M"; } catch { return "M"; } })

  useEffect(() => { if (theme === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme; }, [theme])
  useEffect(() => { applyFontSize(fontStep); try { localStorage.setItem("ma2a.font", fontStep); } catch { /* not remembered */ } }, [fontStep])

  const pickTheme = (next) => {
    try { if (next === "auto") localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, next); } catch { /* not remembered */ }
    setTheme(next)
  }
  const [steps, setSteps] = useState([])
  const stepsRef = useRef([])
  const consoleEvidenceRef = useRef(null)
  const evidenceGenerationRef = useRef(0)
  const modeRef = useRef(info?.mode || 'mock')
  modeRef.current = info?.mode || 'mock'
  stepsRef.current = steps
  const [tokens, setTokens] = useState([])
  const [state, setState] = useState({}) // stepId -> { request, response, refused, result }
  const [current, setCurrent] = useState('sign-in')
  const [presenter, setPresenterState] = useState(false)
  const [talkOpen, setTalkOpen] = useState(false);
  const [view, setView] = useState(() => window.location.hash === '#step-through' ? 'walkthrough' : 'preparation')
  const talkSteps = (() => {
    const steps = []; let n = 0;
    for (const line of talkMd.split("\n")) {
      const m = line.match(/^\d+\.\s+(?:"(.+?)"|\*\*(.+?)\.\*\*\s*(.*))$/);
      if (m) { n += 1; steps.push({ id: `s${n}`, title: (m[1] || m[2]).slice(0, 60), say: m[1] || m[3] }); }
    }
    return steps.length ? steps : [{ id: "s1", title: "Talk track", say: talkMd.slice(0, 600) }];
  })();
  const [error, setError] = useState(null)
  const [resetError, setResetError] = useState(null)
  const [piFlow, setPiFlow] = useState(null) // real-mode native flow state for the credential form
  const [signDialog, setSignDialog] = useState(false)
  const [obs, setObs] = useState(null) // the run observability record for the current mode (null = no run yet)
  const [hopTick, setHopTick] = useState(0) // bumped after every hop and every sign-in submit (a failed one records a refused row too)
  const [readTick, setReadTick] = useState(0) // bumped to re-read the record: the Re-read button and the one automatic re-read in Real
  const [obsBusy, setObsBusy] = useState(false)
  const [obsReadAt, setObsReadAt] = useState(null)
  const demoUser = info?.demoUser || ''

  useEffect(() => {
    const generation = evidenceGenerationRef.current
    api.info().then(({ body }) => {
      if (generation !== evidenceGenerationRef.current) return
      // Console restoration can beat both this reply and the catalog. Keep the
      // latest mode while applying any journal that is already available.
      modeRef.current = body.mode || 'mock'
      setInfo(body)
      if (consoleEvidenceRef.current) refreshClassic(consoleEvidenceRef.current)
    }).catch(() => {})
    api.steps().then(({ body }) => {
      const catalog = body.steps ?? []
      setSteps(catalog)
      if (generation !== evidenceGenerationRef.current) return
      // Do not repaint a mode's old journal after a switch/reset while this
      // initial catalog request was in flight. info may still be resolving, so
      // modeRef and the server-owned journal are the source of truth here.
      if (consoleEvidenceRef.current) refreshClassic(consoleEvidenceRef.current, catalog)
    }).catch(() => {})
    refreshCaptured()
    const on = getPresenter()
    setPresenter(on)
    setPresenterState(on)
  }, [])

  // Rule 27: re-read the run record after every hop, every sign-in submit, every Reset and every Mock/Real switch, and on demand.
  useEffect(() => {
    let live = true
    setObsBusy(true)
    api.runObservability()
      .then(({ status, body }) => {
        if (!live) return
        if (status === 200 && Array.isArray(body?.rows)) setObs(body)
        else if (status !== 204 && body?.error) setObs({ error: body.error, message: body.message })
        else setObs(null)
        setObsReadAt(new Date())
      })
      .catch(() => live && setObs({ error: 'unreachable', message: 'The run record could not be loaded.' }))
      .finally(() => live && setObsBusy(false))
    return () => { live = false }
  }, [state, info?.mode, hopTick, readTick])

  // Real only: a collector ships lines with a delay, so the hop just run reads "not logged" at first. Read once more about 5 s after it.
  useEffect(() => {
    if (info?.mode !== 'real' || hopTick === 0) return undefined
    const t = setTimeout(() => setReadTick((n) => n + 1), REREAD_MS)
    return () => clearTimeout(t)
  }, [hopTick, info?.mode])

  function refreshCaptured() {
    const generation = evidenceGenerationRef.current
    api.captured().then(({ body }) => {
      if (generation === evidenceGenerationRef.current) setTokens(body.tokens ?? [])
    }).catch(() => {})
  }

  function togglePresenter() {
    const next = !presenter
    setPresenter(next)
    setPresenterState(next)
  }

  async function switchMode(mode) {
    const res = await api.switchMode(mode)
    if (res.status === 200) {
      evidenceGenerationRef.current += 1
      modeRef.current = mode
      consoleEvidenceRef.current = null
      setInfo(await (await fetch('/api/info')).json())
      setState({})
      setCurrent('sign-in')
      setPiFlow(null)
      setSignDialog(true)
      refreshCaptured()
    } else setError(res.body.error || 'Mode switch refused')
  }

  async function send(step, refusalId) {
    const generation = evidenceGenerationRef.current
    setError(null)
    setResetError(null)
    const overrides = {}
    if (step.id === 'concierge-decides') overrides.intent = 'Show my recent payouts'
    if (['unknown-iss', 'actor-token-type-access', 'no-actor-token', 'skip-concierge'].includes(refusalId)) {
      // The server builds the fixed fault from captured state; the browser never supplies exchange fields.
      overrides.refusal = refusalId
    } else if (refusalId === 'other-specialist-tool') {
      overrides.body = { ...step.request.body, tool: 'take_guest_payment' }
    } else if (refusalId === 'wrong-door') {
      overrides.body = { ...step.request.body, door: 'meridian-payments' }
    }
    const res = await api.run(step.id, overrides)
    // A Classic response belongs to the journal generation that requested it.
    // Reset or mode change invalidates it in every mounted view, never reviving evidence.
    if (generation !== evidenceGenerationRef.current) return
    if (res.status !== 200) {
      setError(res.body?.error || 'Request failed')
      return
    }
    if (step.id === 'sign-in' && res.body.piFlow) {
      setPiFlow(res.body.piFlow) // real mode: show the credential form instead of advancing
      setSignDialog(true)
      setState((s) => ({ ...s, [step.id]: { ...res.body, request: res.body.request ?? step.request } }))
      return // the credential form completes this hop
    }
    const fullTrace = Array.isArray(res.body.gatewayTrace) && res.body.gatewayTrace.every((exchange) => typeof exchange?.trace?.request?.url === 'string')
    setState((s) => ({ ...s, [step.id]: { ...res.body, ...(Array.isArray(res.body.gatewayTrace) && !fullTrace ? { gatewayTrace: null } : {}), request: res.body.request ?? step.request } }))
    setHopTick((n) => n + 1)
    refreshCaptured()
    // Stay on a refused hop so the refusal is read; advance only when the hop went through.
    const wentThrough = !res.body.refused && !res.body.variant && !res.body.response?.next && (res.body.status === undefined || res.body.status < 400)
    const idx = steps.findIndex((s) => s.id === step.id)
    if (wentThrough && idx >= 0 && idx < steps.length - 1) setCurrent(steps[idx + 1].id)
  }

  async function startOver() {
    setError(null)
    setResetError(null)
    const generation = ++evidenceGenerationRef.current
    try {
      const reset = await api.reset()
      if (reset.status < 200 || reset.status >= 300) throw new Error(reset.body?.error || `Reset failed (${reset.status})`)
      if (generation !== evidenceGenerationRef.current) return false
      consoleEvidenceRef.current = null
      setState({})
      setTokens([])
      setCurrent('sign-in')
      setPiFlow(null)
      setSignDialog(true)
      setError(null)
      return true
    } catch (error) {
      if (generation === evidenceGenerationRef.current) setResetError(error.message)
      return false
    }
  }

  const mode = info?.mode || 'mock'
  // Step through shares Console's page-level sign-in lifecycle. Re-entering it
  // restores the pending flow's UI without replaying the turn. The selection
  // effect reprojects may legitimately leave a different Classic hop selected.
  useEffect(() => { setSignDialog(view === 'walkthrough') }, [view])
  // Every visible Reset goes through Preparation's generation guard before touching
  // the engine, including the header control while the walkthrough is selected.
  const preparationReset = useRef(null)
  // Map the demo's hop to the diagram's walkthrough step (null until the flow starts).
  const HOP_TO_DIAGRAM_STEP = {
    'sign-in': 0,
    'external-agent': 1,
    'third-party-exchange': 2,
    'concierge-decides': 3,
    'exchange-payouts': 3,
    'mcp-payouts': 5,
    'delegation-chain': 5,
  }
  const diagramStepIndex = state[current] != null ? (HOP_TO_DIAGRAM_STEP[current] ?? null) : null

  // Console Step and the editable seven-hop forms are two views of the same
  // server journal. This projection adds no evidence: only received replies.
  function refreshClassic(body, catalog = stepsRef.current) {
    if (!body || body.source !== modeRef.current) return
    // Only Step through owns this dialog. Console also projects its journal here
    // while it is the visible page (and while it is hidden); that must not put a
    // second, Classic modal over Console/Details or expose its credentials there.
    if (view === 'walkthrough' && body.hops?.some((hop) => hop.id === 'sign-in') && body.trace?.some((entry) => entry.hopId === 'sign-in' && entry.status === 'awaiting-input')) setSignDialog(true)
    // Console can restore before the catalog request resolves. Keep the actual
    // journal, then apply it once the editable seven-hop steps are available.
    consoleEvidenceRef.current = body
    const currentSteps = catalog
    if (!currentSteps.length) return
    const latest = new Map((body.hops || []).map((hop) => [hop.id, hop]))
    const newest = body.trace?.at(-1)
    if (newest?.hopId === 'sign-in' && newest.status === 'completed') setPiFlow(null)
    if (newest?.hopId === 'sign-in' && newest.status === 'awaiting-input') {
      // The fixed catalog names the first pi.flow input; the Console projection
      // deliberately carries no flow id, links or credentials.
      setPiFlow((current) => current || { status: 'USERNAME_PASSWORD_REQUIRED' })
    }
    setState((previous) => {
      const next = { ...previous }
      for (const id of EXECUTABLE) delete next[id]
      for (const step of currentSteps) {
        const executed = (body.trace || []).findLast((entry) => entry.hopId === step.id)
        if (!executed) continue
        const detail = executed.detail || {}
        const restored = {
          received: true, step: step.id, status: detail.response?.status ?? detail.status, journalId: executed.id,
          ok: executed.status === 'completed',
          response: step.id === 'concierge-decides' && detail.decision ? { ...detail.decision } : detail.response || {},
          ...(detail.request ? { request: { ...step.request, ...(typeof detail.request.method === 'string' ? { method: detail.request.method } : {}), body: Object.fromEntries(Object.entries(detail.request).filter(([key]) => key !== 'method')) } } : {}),
          ...(detail.decision ? { decision: detail.decision } : {}),
          ...(detail.result ? { result: detail.result } : {}),
          ...(detail.variant ? {
            variant: detail.variant, variantOutcome: detail.variantOutcome,
            ...(detail.variantClaims ? { variantClaims: detail.variantClaims } : {}),
            ...(typeof detail.actClaimPresent === 'boolean' ? { actClaimPresent: detail.actClaimPresent } : {}),
            ...(['lab', 'gateway'].includes(detail.variantChecker) ? { variantChecker: detail.variantChecker } : {}),
            ...(['claim', 'policy'].includes(detail.variantCheck) ? { variantCheck: detail.variantCheck } : {}),
            ...(typeof detail.note === 'string' ? { outcome: detail.note } : {}),
          } : {}),
          ...(detail.refused ? { refused: detail.refused } : {}),
          // Console evidence intentionally minimizes request/response bodies. The
          // vendored panel expects full envelopes, so do not render partial records
          // as exact gateway transcripts. Details still shows the safe decisions.
          ...(Array.isArray(detail.gatewayTrace) && detail.gatewayTrace.every((exchange) => typeof exchange?.trace?.request?.url === 'string') ? { gatewayTrace: detail.gatewayTrace } : {}),
          ...(typeof detail.note === 'string' ? { traceNote: detail.note } : {}),
        }
        // A redacted projection can add status to the same Classic execution, but
        // must not delete its fuller evidence. A different journal ID replaces it.
        if (detail.experiment) {
          const experiment = detail.experiment
          const outcome = experiment.exchangeAccepted ? 'accepted' : executed.status === 'refused' ? 'refused' : 'unknown'
          Object.assign(restored, {
            variant: experiment.id,
            variantOutcome: outcome,
            variantClaims: experiment.claims,
            actClaimPresent: experiment.actClaimPresent ?? undefined,
            outcome: executed.reason || 'The returned experiment evidence is shown in the redacted journal.',
          })
        }
        const retained = previous[step.id]
        const sameExecution = typeof executed.id === 'string' && retained?.journalId === executed.id
        next[step.id] = sameExecution
          ? { ...restored, ...retained, received: true, journalId: executed.id }
          : restored
      }
      return next
    })
    setCurrent((previous) => {
      // A pending sign-in has its own page-level UI. Refreshing its journal must
      // not undo the person's valid Classic-hop selection.
      if (newest?.hopId === 'sign-in' && newest.status === 'awaiting-input' && currentSteps.some((step) => step.id === previous)) return previous
      if (previous === 'sign-in' && !currentSteps.some((step) => step.id === previous)) return newest?.hopId || currentSteps[0].id
      const attempted = currentSteps.find((step) => step.id === newest?.hopId)
      if (attempted && newest.status !== 'completed') return attempted.id
      if (currentSteps.some((step) => step.id === previous && latest.get(step.id) && latest.get(step.id).status !== 'completed')) return previous
      return currentSteps.find((step) => EXECUTABLE.has(step.id) && latest.get(step.id)?.status === 'not-run')?.id || previous
    })
  }

  const [consoleHeader, setConsoleHeader] = useState({ view: 'console', extra: null })
  const onConsoleViewChange = useCallback((nextView, extra) => setConsoleHeader({ view: nextView, extra }), [])
  // The shared Console owns the same controlled header in Console and Details.
  const menu = useMemo(() => ({
    mode: { value: mode, onChange: switchMode, realAvailable: info ? info.realAvailable : null },
    theme: { value: theme, onChange: pickTheme },
    talkTrack: { active: talkOpen, onToggle: () => setTalkOpen((v) => !v) },
    fontSize: { value: fontStep, onChange: setFontStep },
    present: { active: presenter, onToggle: togglePresenter },
    help: { href: 'https://github.com/curtismu7/meridian-a2a-hop-LAB#readme' },
    version: LAB_VERSION,
    // Every visible header uses the mounted Console's current coordinated Reset.
    // Only before its first publication does the host perform a direct Reset.
    // StartOver owns the complete deny/clear transaction; no companion event.
    onReset: () => consoleHeader.extra?.onReset ? consoleHeader.extra.onReset() : startOver(),
    shelf: true,
    extra: { node: <><VerifyMark id="meridian-a2a-hop" /><ReturnLink app="meridian-a2a-hop" variant="header" /></>, sheet: <ReturnLink app="meridian-a2a-hop" variant="header" /> },
  }), [mode, info, theme, talkOpen, fontStep, presenter, consoleHeader.extra])
  const barProps = {
    ...menu,
    brand: { mark: AIRLINE.shortName, name: `${AIRLINE.name} · A2A, one hop at a time`, href: '#', logo: { src: './branding/ping-identity.svg', alt: `${AIRLINE.name} · A2A, one hop at a time; Ping Identity`, width: 138, height: 24 } },
    nav: { items: [{ id: 'agent', label: 'Console' }, { id: 'steps', label: 'Step through' }], current: view === 'preparation' ? 'agent' : 'steps', onSelect: (id) => {
      setView(id === 'steps' ? 'walkthrough' : 'preparation')
      if (id === 'agent' && window.location.hash === '#step-through') window.history.replaceState({}, '', '/')
    } },
  }
  // The visible external header must use the same coordinated Reset bridge as
  // Console's own shell (draft, held-call denial, then the generation-guarded
  // host reset), rather than starting a second host-only Reset operation.
  const consoleMenu = { ...menu, extra: { node: <>{menu.extra.node}{consoleHeader.extra?.node}</>, sheet: <>{menu.extra.sheet}{consoleHeader.extra?.sheet}</> } }
  const header = <ShellBar {...barProps} />

  return (
    <div className="app-root">
      {/* Off-canvas when unfocused, this is the first tab stop without introducing
          a visible row above the application header. */}
      <a href={view === 'preparation' ? '#preparation-main' : '#walkthrough-main'} className="shell-skip">Skip to content</a>
      {view === 'walkthrough' ? header : <ShellBar {...barProps} {...consoleMenu} brand={{ ...barProps.brand, mark: AIRLINE.shortName, name: `${AIRLINE.name} · A2A, one hop at a time`, logo: { src: './branding/ping-identity.svg', alt: 'Ping Identity', width: 138, height: 24 } }} />}
      {(error || (resetError && view === 'walkthrough')) && <div className="banner error" role="alert" data-testid={resetError ? "walkthrough-error" : undefined}>{resetError || error}</div>}
      <ReturnLink app="meridian-a2a-hop" />
      {view === 'walkthrough' && piFlow && !state['sign-in']?.response?.access_token && !signDialog && <div className="preparation-sign-in notice" data-tone="warn" role="status" data-testid="walkthrough-sign-in-notice"><p className="notice__body">Sign-in is required to continue this request.</p><button type="button" className="btn" onClick={() => setSignDialog(true)}>Continue sign-in</button></div>}
      <div className={`console-host console-host--${consoleHeader.view}`} hidden={view !== 'preparation'}>
      <PreparationView source={info?.mode || 'mock'} ready={info !== null} demoUser={demoUser} onReset={startOver} onEvidence={(body) => { if (body?.source !== mode) return; refreshClassic(body); setHopTick((n) => n + 1); refreshCaptured() }} resetRef={preparationReset} active={view === 'preparation'} onViewChange={onConsoleViewChange} onResetError={setResetError}
        shellBar={{ ...barProps, brand: { ...barProps.brand, mark: AIRLINE.shortName, name: `${AIRLINE.name} · A2A, one hop at a time`, logo: { src: './branding/ping-identity.svg', alt: 'Ping Identity', width: 138, height: 24 } } }} />
      </div>
      {view === 'preparation' && <ModeBanner source={mode} banner={info?.banner ? fillCast(info.banner) : undefined} />}
      <main hidden={view !== 'walkthrough'} className="page" id="walkthrough-main" tabIndex={-1}>
      <h1 className="sr-only">{`${AIRLINE.shortName} A2A, one hop at a time`}</h1>
      <p className="lede">
        Every hop is a token exchange and a call through a Privilege door. Each form is prefilled from the
        step before it; change any value before you send.
      </p>

      <DiagramView id={DIAGRAM_IDS[0]} stepIndex={diagramStepIndex} />

      <div className="columns">
        <nav className="stepnav" aria-label="Steps">
          {steps.map((s) => (
            <button key={s.id} type="button" className={`stepnav-item ${state[s.id] ? 'done' : ''} ${current === s.id ? 'current' : ''}`} onClick={() => setCurrent(s.id)}>
              {state[s.id] ? '✓' : s.n} · {fillCast(s.title)}
            </button>
          ))}
        </nav>

        <div className="main-pane">
          {signDialog && piFlow && !state['sign-in']?.response?.access_token && (
            <FloatingDialog isOpen onClose={() => setSignDialog(false)} title="Sign in to PingAir" closeLabel="Cancel sign-in" closeAriaLabel="Dismiss sign-in" defaultWidth={480} defaultHeight={null} storageKey="meridian-a2a-hop.pi-flow-dialog" singletonKey="meridian-a2a-hop.pi-flow" testId="pi-flow-dialog">
            <SignInForm
              source={mode}
              banner={info?.banner ? fillCast(info.banner) : undefined}
              simulation
              flowStatus={piFlow.status}
              demoUser={demoUser}
              onSubmit={async ({ username, password }) => {
                const generation = evidenceGenerationRef.current
                const res = await fetch('/api/flow/sign-in-submit', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ username, password }),
                })
                const body = await res.json()
                // Reset/Start over invalidates this Classic request, even before its JSON settles.
                if (generation !== evidenceGenerationRef.current) return
                setHopTick((n) => n + 1) // a failed sign-in records a refused person row: re-read the record either way
                if (body.ok && body.response?.access_token) {
                  setPiFlow(null)
                  setSignDialog(false)
                  setState((s) => ({ ...s, 'sign-in': { ok: true, response: body.response, status: 200 } }))
                  refreshCaptured()
                  setCurrent('external-agent')
                } else {
                  setError(body.response?.error_description || body.flow?.message || body.error || 'Sign-in failed')
                }
              }}
            />
            </FloatingDialog>
          )}
          {steps
            .filter((s) => s.id === current)
            .map((s) => (
              <Hop key={s.id} step={s} state={state[s.id]} onSend={send} />
            ))}
          {current === 'delegation-chain' && <DelegationChain tokens={tokens} />}
        </div>
        <CapturedTokens tokens={tokens} />
      </div>
      <div className="run-obs-slot">
        {mode === 'real' && (
          <div className="run-obs-tools">
            <button type="button" className="run-obs-reread" data-testid="ro-reread" disabled={obsBusy} onClick={() => setReadTick((n) => n + 1)}>Re-read logs</button>
            <span className="run-obs-note" data-testid="ro-read-note">
              {obsReadAt ? `Read at ${obsReadAt.toLocaleTimeString()}. ` : ''}A collector ships lines with a delay: the hop just run may read "not logged" until it has. The page reads again about 5 seconds after each hop. "Not found (partial search)" means the search was cut, so absence is not proof.
            </span>
          </div>
        )}
        <RunObservability record={obs} source={mode} streams={RUN_STREAMS} />
      </div>
      </main>
      <TalkTrackDialog isOpen={talkOpen} onClose={() => setTalkOpen(false)} talk={talkSteps} />
    </div>
  )
}

function DelegationChain({ tokens }) {
  return (
    <section className="hop" data-testid="delegation-chain">
      <h2>Every token, side by side</h2>
      <table>
        <thead>
          <tr>
            <th>Hop</th>
            <th>sub</th>
            <th>act</th>
            <th>aud</th>
            <th>scope</th>
            <th>changed</th>
          </tr>
        </thead>
        <tbody>
          {tokens.map((t) => (
            <tr key={t.hop}>
              <td>{t.hop}</td>
              <td>{t.decoded?.sub}</td>
              <td>{t.decoded?.act?.sub || '—'}</td>
              <td>{t.decoded?.aud}</td>
              <td>{t.decoded?.scope || '—'}</td>
              <td>{t.changed?.join(', ') || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

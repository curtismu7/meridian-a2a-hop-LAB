import { useEffect, useMemo, useState } from 'react'
import { api } from './api.js'
import ChatPanel from './chat-agent/ChatPanel.jsx'
import { getPresenter, setPresenter } from './presenter.js'
import { fillCast } from './cast.js'
import { loadDiagram, DIAGRAM_IDS } from './diagrams/index.js'
import DiagramView from './DiagramView.jsx'
import Hop from './Hop.jsx'
import SignInForm from './SignInForm.jsx'
import CapturedTokens from './CapturedTokens.jsx'
import ShelfLink from "./components/ShelfLink.jsx";
import VerifyMark from "./components/VerifyMark.jsx";
import TopMenu, { applyFontSize } from './top-menu/TopMenu.jsx'
import RunObservability from './run-observability/RunObservability.jsx'
// Opened from Customer Agent LAB (UC2.5 routes here): strip + header Back only. This lab is one fixed walkthrough with no scenario or
// vertical to preselect, so nothing else changes.
import ReturnLink from "./return-link/ReturnLink.jsx";
import TalkTrackDialog from "./talk-track/TalkTrackDialog.jsx";
import talkMd from "../../docs/talk-track.md?raw";

import fs from 'node:fs'
const LAB_VERSION = (() => { try { return JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version || null; } catch { return null; } })()

// The chat panel's session, shared by the chat-agent kit (rule 31). Starters in the visitor's words;
// the note says what Mock does here (this lab's Real chat needs the owner's key in the env).
const CHAT_STARTERS = [
  'Show my recent payouts',
  'Pay someone $40',
  'What if the agent comes from an unregistered platform?',
  'What if the exchange has no actor token?',
  'What if the concierge skips the exchange?',
  'Pay through the wrong door',
]
const CHAT_NOTE = {
  mock: 'SIMULATED agent. No model is called: it reads your message and runs the same hop walkthrough the buttons run — same exchanges, same door — then reports what each hop decided.',
  real: 'REAL agent. Each message calls the model through the Anthropic API (billed to the key in this lab\'s env); every hop it reports comes from this lab\'s real machinery.',
}
// The kit's onSend spreads its return into the agent message: adapt the API's { status, body } to
// { text, ok, error, steps } — an error status renders as a chat error line, never a thrown promise.
async function chatSend(message, ctx) {
  const res = await api.chat(message)
  if (res.status !== 200) return { error: true, text: res.body?.message || res.body?.error || `The chat failed (HTTP ${res.status}).` }
  // The hops the chat just ran changed the flow: refresh the captured tokens and the run record,
  // the same refresh the Hop buttons trigger, so the panels never lag the chat.
  ctx?.onHopsRan?.()
  return { text: res.body.reply ?? '', ok: res.body.ok, steps: res.body.steps }
}

// Where this lab's run leaves logs and where they stream (rule 27); the README says the same.
const RUN_STREAMS = [
  { product: 'This lab (server)', lives: 'its container stdout: one [time] INFO line per decision, with the actor and the outcome, never a token', streams: 'the collector to demo-logs-<service> when one is set up, then a SIEM; Mock rows are never read from it' },
  { product: 'PingOne (sign-in, token exchange)', lives: 'the PingOne audit activity API (SaaS)', streams: 'not shipped or read by this lab; Real shows the reply the lab received as a response row' },
  { product: 'Privilege agent gateway (the doors)', lives: 'local: cyonproxy.log in its log volume; hosted: the SIEM index ping-siem-events-v2 and the console Activity Logs', streams: 'the collector to ping-logs-privilege-gateway; the Privilege SIEM export' },
  { product: 'Payouts MCP backend', lives: 'Mock: in-process stub with no log; Real: the MCP server container stdout', streams: 'the collector to demo-logs-<service>' },
]

const REREAD_MS = 5000

const THEME_KEY = "ma2a.theme";
function initialTheme() {
  try { const t = localStorage.getItem(THEME_KEY); if (t === "light" || t === "dark") return t; } catch { /* storage blocked */ }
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
  const [tokens, setTokens] = useState([])
  const [state, setState] = useState({}) // stepId -> { request, response, refused, result }
  const [current, setCurrent] = useState('sign-in')
  const [presenter, setPresenterState] = useState(false)
  const [talkOpen, setTalkOpen] = useState(false);
  const talkSteps = (() => {
    const steps = []; let n = 0;
    for (const line of talkMd.split("\n")) {
      const m = line.match(/^\d+\.\s+(?:"(.+?)"|\*\*(.+?)\.\*\*\s*(.*))$/);
      if (m) { n += 1; steps.push({ id: `s${n}`, title: (m[1] || m[2]).slice(0, 60), say: m[1] || m[3] }); }
    }
    return steps.length ? steps : [{ id: "s1", title: "Talk track", say: talkMd.slice(0, 600) }];
  })();
  const [error, setError] = useState(null)
  const [piFlow, setPiFlow] = useState(null) // real-mode native flow state for the credential form
  const [obs, setObs] = useState(null) // the run observability record for the current mode (null = no run yet)
  const [hopTick, setHopTick] = useState(0) // bumped after every hop and every sign-in submit (a failed one records a refused row too)
  const [readTick, setReadTick] = useState(0) // bumped to re-read the record: the Re-read button and the one automatic re-read in Real
  const [obsBusy, setObsBusy] = useState(false)
  const [obsReadAt, setObsReadAt] = useState(null)
  const demoUser = info?.demoUser || ''

  useEffect(() => {
    api.info().then(({ body }) => setInfo(body)).catch(() => {})
    api.steps().then(({ body }) => setSteps(body.steps ?? [])).catch(() => {})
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
    api.captured().then(({ body }) => setTokens(body.tokens ?? [])).catch(() => {})
  }

  function togglePresenter() {
    const next = !presenter
    setPresenter(next)
    setPresenterState(next)
  }

  async function switchMode(mode) {
    const res = await api.switchMode(mode)
    if (res.status === 200) setInfo(await (await fetch('/api/info')).json())
    else setError(res.body.error || 'Mode switch refused')
  }

  async function send(step, refusalId) {
    setError(null)
    const overrides = {}
    if (step.id === 'concierge-decides') overrides.intent = 'Show my recent payouts'
    if (refusalId === 'actor-token-type-access') {
      overrides.request = { ...step.request, body: { ...step.request.body, actor_token_type: 'urn:ietf:params:oauth:token-type:access_token' } }
    } else if (refusalId === 'no-actor-token') {
      const body = { ...step.request.body }
      delete body.actor_token
      delete body.actor_token_type
      overrides.request = { ...step.request, body }
    } else if (refusalId === 'other-specialist-tool') {
      overrides.body = { ...step.request.body, tool: 'take_guest_payment' }
    } else if (refusalId === 'wrong-door') {
      overrides.body = { ...step.request.body, door: 'meridian-payments' }
    } else if (refusalId === 'skip-concierge') {
      // Present the person's own token at the payouts door (never exchanged): 401 required act.sub.
      overrides.body = { ...step.request.body, token: '{token:person}' }
    }
    const res = await api.run(step.id, overrides)
    if (res.status !== 200) {
      setError(res.body?.error || 'Request failed')
      return
    }
    if (step.id === 'sign-in' && res.body.piFlow) {
      setPiFlow(res.body.piFlow) // real mode: show the credential form instead of advancing
      setState((s) => ({ ...s, [step.id]: { ...res.body, request: res.body.request ?? step.request } }))
      return // the credential form completes this hop
    }
    setState((s) => ({ ...s, [step.id]: { ...res.body, request: res.body.request ?? step.request } }))
    setHopTick((n) => n + 1)
    refreshCaptured()
    // Stay on a refused hop so the refusal is read; advance only when the hop went through.
    const wentThrough = !res.body.refused && (res.body.status === undefined || res.body.status < 400)
    const idx = steps.findIndex((s) => s.id === step.id)
    if (wentThrough && idx >= 0 && idx < steps.length - 1) setCurrent(steps[idx + 1].id)
  }

  async function startOver() {
    await api.reset()
    setState({})
    setTokens([])
    setCurrent('sign-in')
    setError(null)
  }

  const mode = info?.mode || 'mock'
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

  return (
    <div className="shell">
      <header className="shell-bar">
        <span className="shell-brand">
          <span className="shell-logo" aria-hidden="true">wpt</span>
          <h1>Meridian Pay A2A, one hop at a time</h1>
          <span className={mode === 'real' ? 'shell-badge shell-badge--real' : 'shell-badge'} data-testid="mode-badge">
            {mode === 'real' ? 'Real' : 'Mock'}
          </span>
        </span>
        <nav className="shell-nav" aria-label="Pages">
          <a href="#main" aria-current="page">Hop walkthrough</a>
        </nav>
        <span className="shell-who" data-testid="who">
          {tokens.length > 0 ? `${fillCast('Jordan Ellis')} · signed in` : 'not signed in'}
        </span>
        <TopMenu
          mode={{ value: mode, onChange: switchMode, realAvailable: info ? info.realAvailable : null }}
          theme={{ value: theme, onChange: pickTheme }}
          talkTrack={{ active: talkOpen, onToggle: () => setTalkOpen((v) => !v) }}
          fontSize={{ value: fontStep, onChange: setFontStep }}
          present={{ active: presenter, onToggle: togglePresenter }}
          help={{ href: 'https://github.com/curtismu7/meridian-a2a-hop-LAB#readme' }}
          version={LAB_VERSION}
          onReset={startOver}
        >
          <ShelfLink />
          <VerifyMark id="meridian-a2a-hop" />
          <ReturnLink app="meridian-a2a-hop" variant="header" />
        </TopMenu>
      </header>

      <main className="page" id="main" tabIndex={-1}>
      <section className="banner simulation">{fillCast(info?.banner || 'Simulation: every issuer, door and tool on this page is local. Nothing leaves this machine.')}</section>
      <ReturnLink app="meridian-a2a-hop" />
      {error && (
        <div className="banner error" role="alert">
          {error}
        </div>
      )}

      {/* Rule 31: the chat is the lab's front door — the first thing in main, above the walkthrough. */}
      <ChatPanel
        mode={info?.mode === 'real' ? 'real' : 'mock'}
        starters={CHAT_STARTERS}
        note={CHAT_NOTE}
        onSend={(message) => chatSend(message, { onHopsRan: () => { refreshCaptured(); setHopTick((n) => n + 1) } })}
      />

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
          <CapturedTokens tokens={tokens} />
        </nav>

        <div className="main-pane">
          {current === 'sign-in' && piFlow && !state['sign-in']?.response?.access_token && (
            <SignInForm
              flowStatus={piFlow.status}
              demoUser={demoUser}
              onSubmit={async ({ username, password }) => {
                const res = await fetch('/api/flow/sign-in-submit', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ username, password }),
                })
                const body = await res.json()
                setHopTick((n) => n + 1) // a failed sign-in records a refused person row: re-read the record either way
                if (body.ok && body.response?.access_token) {
                  setPiFlow(null)
                  setState((s) => ({ ...s, 'sign-in': { ok: true, response: body.response, status: 200 } }))
                  refreshCaptured()
                  setCurrent('external-agent')
                } else {
                  setError(body.flow?.message || body.error || 'Sign-in failed')
                }
              }}
            />
          )}
          {steps
            .filter((s) => s.id === current)
            .map((s) => (
              <Hop key={s.id} step={s} state={state[s.id]} onSend={send} />
            ))}
          {current === 'delegation-chain' && <DelegationChain tokens={tokens} />}
        </div>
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
        <TalkTrackDialog isOpen={talkOpen} onClose={() => setTalkOpen(false)} talk={talkSteps} />

      </main>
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

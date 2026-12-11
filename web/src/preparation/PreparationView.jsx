import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import ConsoleViews, { nextConsoleStep } from '../agent-run/ConsoleViews.jsx'
import AgentColumn from '../agent-run/AgentColumn.jsx'
import EvidenceColumn from '../agent-run/EvidenceColumn.jsx'
import useRevealedHops from '../agent-run/useRevealedHops.js'
import { nowOf } from '../agent-run/nowLine.js'
import { governanceOf } from '../agent-run/governance.js'
import RecordingBadge from '../recordings/RecordingBadge.jsx'
import { Json } from '../components/JsonPane.jsx'
import SignInForm from '../SignInForm.jsx'
import FloatingDialog from '../floating-dialog/FloatingDialog.jsx'
import { api } from '../api.js'
import { cast, fillCast } from '../cast.js'
import { loadDiagram } from '../diagrams/index.js'
import './preparation.css'

import { evidenceForTrace, recordedEvidence, replyForAction, presetsOf, reportedTraceIds, currentTraceIds, restoredTurns } from './evidence.js'

const safeConsoleTokens = (entries) => (Array.isArray(entries) ? entries : []).map((entry) => ({ ...entry, tokens: Array.isArray(entry?.tokens) ? entry.tokens.filter((token) => token?.redacted === true && token?.raw === null).slice(0, 20) : [] }))

const EMPTY = { source: 'mock', hops: [], trace: [], promptCategories: [], tokens: [] }
const lastKey = (id) => `turn-${id + 1}`

// Pure action boundary (separately testable): finding no recording preserves made-up Mock behavior.
export function createPreparationStore() {
  return {
    async send(text, { data = EMPTY, recorded } = {}) {
      const preset = presetsOf(data).find((item) => item.text === text)
      if (!preset) return { local: true, text: 'I can only run the advertised prompts in this preparation. Choose one from All prompts, then Send. I cannot interpret or execute other free text.', hops: [] }
      if (recorded?.run?.source === 'recorded') return { recorded: recorded.run, hops: recordedEvidence(recorded.run), text: replyForAction({ ok: true }, data, recorded.run).text }
      const response = await api.runConsolePreset(preset.id).catch(() => ({ status: 0, body: {} }))
      const body = response.body || {}
      const result = response.status === 200 || response.status === 202 ? body : { ok: false, reason: body.error || `http-${response.status}` }
      const journalIds = Array.isArray(body.journalIds) ? body.journalIds.filter((id) => typeof id === 'string').slice(0, 60) : []
      const recordedHops = body.recorded?.source === 'recorded' ? recordedEvidence(body.recorded) : null
      const activeRecord = body.recorded?.source === 'recorded' ? body.recorded : null
      const labData = body.data || data
      const safeTrace = activeRecord ? [] : safeConsoleTokens(labData.trace)
      return { ...result, data: activeRecord ? { ...labData, trace: [], tokens: [] } : labData, recorded: activeRecord, hops: recordedHops || evidenceForTrace(labData, reportedTraceIds(safeTrace, journalIds), safeTrace), ...replyForAction(result, labData, activeRecord, journalIds), status: response.status }
    },
  }
}


export default function PreparationView({ source = 'mock', demoUser = '', ready = true, onReset, onEvidence, resetRef, active = true, shellBar = {}, onViewChange, onResetError }) {
  const [data, setData] = useState({ ...EMPTY, source })
  const [turns, setTurns] = useState([])
  const [draft, setDraft] = useState('')
  const [history, setHistory] = useState([])
  const [run, setRun] = useState({ hops: [], key: 'empty', recording: null })
  const [selected, setSelected] = useState(null)
  const [restoration, setRestoration] = useState(null)
  const [waiting, setWaiting] = useState(false)
  const [signDialog, setSignDialog] = useState(true)
  const [signBusy, setSignBusy] = useState(false)
  const [error, setError] = useState('')
  const [captureBusy, setCaptureBusy] = useState(false)
  const [captureMessage, setCaptureMessage] = useState('')
  const viewRef = useRef(null)
  const generation = useRef(0)
  const dataRef = useRef(data)
  const onEvidenceRef = useRef(onEvidence)
  onEvidenceRef.current = onEvidence
  const onResetErrorRef = useRef(onResetError)
  onResetErrorRef.current = onResetError
  const draftRef = useRef(draft)
  const draftEvent = useRef(0)
  const sequence = useRef(0)
  const sending = useRef(false)
  dataRef.current = data
  draftRef.current = draft
  const updateDraft = (value) => { draftEvent.current += 1; draftRef.current = value; setDraft(value) }
  const live = useRevealedHops({ hops: run.hops, runKey: run.key, animate: run.key !== 'restored' })
  const stepAvailable = nextConsoleStep({ hops: run.hops, live })

  useEffect(() => {
    const token = ++generation.current
    sending.current = false
    setData({ ...EMPTY, source }); setTurns([]); setRestoration(null); updateDraft(''); setHistory([]); setRun({ hops: [], key: 'empty', recording: null }); setWaiting(false); setSignDialog(true); setSignBusy(false); setError(''); setCaptureBusy(false); setCaptureMessage('')
    restore().then(() => {}).catch(() => {})
    function restore() {
      return api.consoleData().then(({ status, body }) => {
        if (generation.current !== token || status !== 200 || body?.source !== source) return
        const enriched = { ...body, trace: safeConsoleTokens(body?.trace) }
        setData(enriched)
        setTurns(restoredTurns(enriched))
        // Existing completed evidence is restored without replaying a turn. No automatic prompt runs after mode change or load.
        const ids = currentTraceIds(enriched)
        const hops = evidenceForTrace(enriched, ids, enriched.trace)
        setRun({ hops, key: 'restored', recording: null })
        setRestoration(hops.length ? { runKey: 'restored', text: 'Restored run: recorded evidence kept; no hop was replayed.' } : null)
        // Restoring a pending flow is not a new sign-in request. Keep it on this
        // page's Continue control rather than replaying a preset or opening a
        // modal beneath Step through while Console is inactive.
        if (enriched.trace?.some((entry) => entry.hopId === 'sign-in' && entry.status === 'awaiting-input')) {
          setWaiting(true)
          setSignDialog(false)
        }
        // A fresh visit begins at the request guide, not a scroll position saved
        // after a previous prompt click. Restored evidence never replays a turn.
        window.scrollTo({ top: 0, behavior: 'instant' })
        onEvidenceRef.current?.(enriched)
      })
    }
    return () => { generation.current += 1 }
  }, [source])

  useEffect(() => { const lastRun = [...live.shown].reverse().find((hop) => hop.verdict !== 'skip'); if (lastRun) setSelected(lastRun.n) }, [live.revealed, run.key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const done = live.done || live.skipped || live.revealed >= run.hops.length
    if (done) setTurns((items) => items.map((turn) => turn.working && turn.runKey === run.key ? { ...turn, working: false } : turn))
  }, [live.done, live.skipped, live.revealed, run.hops.length, run.key])

  const picker = useMemo(() => ({
    label: 'All prompts', fillInput: true,
    groups: (data.promptCategories || []).map((group) => ({
      label: group.title,
      items: (group.prompts || []).map((preset) => ({ id: preset.id, text: preset.text || preset.label || preset.intent })),
    })),
  }), [data.promptCategories])

  async function submit(value = draftRef.current) {
    const said = typeof value === 'string' ? value.trim() : ''
    if (sending.current || !said || turns.some((turn) => turn.working) || !ready) return
    sending.current = true
    updateDraft(said)
    const token = ++generation.current
    const id = ++sequence.current
    const preset = presetsOf(dataRef.current).find((item) => item.text === said)
    if (!preset) {
      setTurns((items) => [...items, { id: lastKey(id), you: said, who: 'Agent', text: 'I can only run the advertised prompts in this preparation. Choose one from All prompts, then Send. I cannot interpret or execute other free text.', steps: [] }])
      setHistory((items) => [...items, said])
      sending.current = false
      return
    }
    setError(''); onResetErrorRef.current?.(''); setWaiting(false); setHistory((items) => [...items, said])
    setTurns((items) => [...items, { id: lastKey(id), you: said, working: true, steps: [], runKey: `action-${id}` }])
    try {
      const result = await createPreparationStore().send(said, { data: dataRef.current })
      if (generation.current === token) {
        if (result.data?.source === source) { setData(result.data); onEvidenceRef.current?.(result.data) }
        const hops = result.hops || []
        const key = `action-${id}`
        setRun({ hops, key, recording: result.recorded || null })
        setTurns((items) => items.map((turn) => turn.id === lastKey(id) ? { ...turn, who: result.who || 'Agent', text: result.text, outcome: result.outcome, working: live.playing, runKey: key, steps: hops, governance: governanceOf(hops) } : turn))
        if (result.pending || result.reason === 'awaiting-sign-in') { setWaiting(true); setSignDialog(true) }
      }
    } catch (e) {
      if (import.meta.env.MODE === 'test') console.error('Preparation action failed:', e)
      if (generation.current === token) setTurns((items) => items.map((turn) => turn.id === lastKey(id) ? { ...turn, working: false, text: 'The lab could not complete the request. No new result is claimed.', steps: [] } : turn))
    } finally {
      if (generation.current === token) sending.current = false
    }
  }

  // The shared composer.step reveals an existing hop via live.stepForward().
  // The mounted AgentColumn owns callback/event delivery and operation identity.
  // The host starts the requested generation without a second lifecycle guard.
  function startOver() {
    return startOverOnce()
  }

  async function startOverOnce() {
    const token = ++generation.current
    const resetDraftEvent = draftEvent.current
    // Reset returns the same mounted Console to its first viewport. The shorter
    // graph must not reveal an arbitrary middle scroll offset from the old run.
    ;(viewRef.current?.querySelector('main') || viewRef.current)?.focus({ preventScroll: true })
    window.scrollTo({ top: 0, behavior: 'instant' })
    // Invalidate late replies now, but do not claim a reset before the shared
    // server operation succeeds. Console, Details and Classic clear together.
    const wasWaiting = waiting
    // Awaiting sign-in is not a running submission. Release its obsolete turn
    // now, but retain the credential form if the server reset does not succeed.
    setTurns((items) => wasWaiting ? items.map((turn) => turn.working ? { ...turn, working: false } : turn) : items)
    sending.current = false; setSignBusy(false); setCaptureBusy(false); setCaptureMessage('')
    try {
      const reset = await onReset?.()
      // The host reports HTTP failures explicitly; a false result preserves
      // every mounted view just like its rejected legacy callback did.
      if (reset === false) throw new Error('reset unavailable')
      // A later Reset owns completion. The shared composer preserves its draft
      // only for an explicit false, not for a superseded callback's undefined.
      if (generation.current !== token) return false
      setTurns([]); setRestoration(null)
      // Typing while Reset waits for the server is a new draft, not the draft
      // to clear at activation. Do not overwrite a later edit on completion.
      if (draftEvent.current === resetDraftEvent) { draftRef.current = ''; setDraft('') }
      setHistory([]); setError(''); onResetErrorRef.current?.(''); setSelected(null)
      setData({ ...EMPTY, source }); setRun({ hops: [], key: `reset-${token}`, recording: null })
      setWaiting(false)
      onEvidenceRef.current?.({ ...EMPTY, source })
      // The server reset succeeded. A failed catalog read must not pretend that
      // preserved conversation/evidence exists, nor undo the successful reset.
      try {
        const { status, body } = await api.consoleData()
        if (generation.current === token && status === 200 && body?.source === source) {
          const refreshed = { ...body, trace: safeConsoleTokens(body.trace) }
          setData(refreshed)
          onEvidenceRef.current?.(refreshed)
        }
      } catch { /* The empty reset is authoritative; the next action retries the catalog. */ }
      return true
    } catch {
      if (generation.current === token) {
        sending.current = false
        setWaiting(wasWaiting)
        const failure = 'The lab reset did not complete; your conversation and evidence are preserved.'
        setError(failure)
        onResetErrorRef.current?.(failure)
        setTurns((items) => items.map((turn) => turn.working ? { ...turn, working: false, text: 'The request was cancelled by the failed reset. No new result is claimed.' } : turn))
      }
      return false
    }
  }

  // App keeps this controller mounted across Step through. Restore Console only
  // after a real hidden -> active return: an initial +details=1 mount is a deep
  // link, not a tab return. Keep one agent, one conversation and one run.
  const activeRef = useRef(active)
  activeRef.current = active
  const wasActive = useRef(active)
  useEffect(() => {
    const returned = active && !wasActive.current
    wasActive.current = active
    if (!returned) {
      // Preparation stays mounted for Step through, but its body-portaled modal
      // must not cover that other page. FloatingDialog closes its popup too.
      if (!active) { setSignDialog(false); setSignBusy(false) }
      return
    }
    const token = ++generation.current
    // This tab owns every operation it started. Returning invalidates late
    // replies and releases their locks; a fresh prompt/export/sign-in may start.
    sending.current = false
    setSignBusy(false)
    setCaptureBusy(false)
    setCaptureMessage('')
    setTurns((items) => items.map((turn) => turn.working ? { ...turn, working: false, text: turn.text || 'The previous request was cancelled by leaving this tab. No new result is claimed.' } : turn))
    void api.consoleData().then(({ status, body }) => {
      if (generation.current !== token || status !== 200 || body?.source !== source) return
      const enriched = { ...body, trace: safeConsoleTokens(body.trace) }
      setData(enriched)
      setRun({ hops: evidenceForTrace(enriched, currentTraceIds(enriched), enriched.trace), key: `refreshed-${token}`, recording: null })
      // Completion may have happened in Step through while Console was hidden.
      // Derive both directions from the fresh journal, not just pending -> true.
      setWaiting(Boolean(enriched.trace?.some((entry) => entry.hopId === 'sign-in' && entry.status === 'awaiting-input')))
      onEvidenceRef.current?.(enriched)
    }).catch(() => {})
    if (!viewRef.current?.querySelector('[data-testid=agent-evidence-main]')) return
    const control = [...viewRef.current.querySelectorAll('[data-testid=extra-view-switch]')]
      .find((element) => element.textContent === 'Console view')
    control?.click()
  }, [active, source])

  useEffect(() => {
    if (!resetRef) return undefined
    resetRef.current = startOver
    return () => { if (resetRef.current === startOver) resetRef.current = null }
  })

  async function signIn({ username, password }) {
    const token = ++generation.current
    setSignBusy(true); setError('')
    const response = await api.signInSubmit({ username, password }).catch(() => ({ status: 0, body: {} }))
    if (generation.current !== token) return
    const body = response.body || {}
    if (response.status === 200 && body.ok && body.response?.access_token) {
      const latest = await api.consoleData().catch(() => ({ status: 0, body: {} }))
      if (generation.current !== token) return
      if (latest.status === 200 && latest.body?.source === 'real') {
        const refreshed = { ...latest.body, trace: safeConsoleTokens(latest.body.trace) }
        setData(refreshed)
        onEvidenceRef.current?.(refreshed)
        setRun({ hops: evidenceForTrace(refreshed, currentTraceIds(refreshed), refreshed.trace), key: `signed-in-${token}`, recording: null })
      }
      setWaiting(false)
      setSignDialog(false)
      setTurns((items) => [...items, { id: `sign-in-${token}`, you: null, who: 'Agent', text: 'Sign-in completed. Send the prompt again to run its remaining steps; the original turn was not replayed.', steps: [] }])
    } else setError(body.flow?.message || body.error || 'Sign-in did not complete. Your original prompt has not been replayed.')
    setSignBusy(false)
  }

  async function saveRecording() {
    const preset = presetsOf(data).find((item) => item.text === turns.filter((turn) => turn.you).at(-1)?.you)
    if (!preset || captureBusy || live.playing) return
    const token = ++generation.current
    setCaptureBusy(true); setCaptureMessage('')
    const { status, body } = await api.saveRecording(preset.id).catch(() => ({ status: 0, body: {} }))
    if (generation.current !== token) return
    if (status !== 200 || typeof body !== 'string') {
      setCaptureMessage(typeof body?.error === 'string' ? body.error : 'The recording could not be exported. No file was saved.')
    } else {
      const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
      const anchor = document.createElement('a')
      anchor.href = url; anchor.download = `${preset.id}.json`; anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 0)
      setCaptureMessage('Scrubbed recording downloaded. Review it and commit it only through a reviewed PR; no live recording was written by this lab.')
    }
    setCaptureBusy(false)
  }

  const pending = turns.some((turn) => turn.working)
  const finished = live.done || live.skipped || live.revealed >= run.hops.length
  const chatTurns = turns.map((turn) => turn.runKey === 'restored' && run.key === 'restored'
    ? { ...turn, working: false, steps: live.shown }
    : turn.runKey === run.key ? finished
    ? { ...turn, working: pending, steps: live.shown }
    : { ...turn, working: true, steps: live.shown, text: undefined, outcome: undefined, governance: undefined }
    : turn)
  const refused = run.hops.some((hop) => hop.verdict === 'deny')
  const status = pending || live.playing ? 'running' : waiting ? 'waiting' : refused ? 'refused' : run.hops.length ? 'done' : 'ready'
  const decision = waiting || !live.done || run.recording ? null : turns.at(-1)?.outcome === 'DENY'
    ? { outcome: 'DENY', text: turns.at(-1).text }
    : (() => {
      const last = run.hops.find((hop) => hop.decision)
      return last?.decision ? { outcome: last.decision.outcome, text: last.decision.reasons.join(' ') } : null
    })()
  const headerExtra = <>
    {run.recording ? <RecordingBadge recordedAt={run.recording.recordedAt} /> : <span className="rec-badge" data-testid="made-up-badge">{source === 'mock' ? 'Made-up Mock data until a reviewed recording exists' : 'Real responses; redacted evidence'}</span>}
    {source === 'real' && presetsOf(data).some((preset) => preset.text === turns.filter((turn) => turn.you).at(-1)?.you) && live.done && !turns.at(-1)?.working && <button type="button" onClick={saveRecording} disabled={captureBusy} data-testid="save-recording">{captureBusy ? 'Exporting…' : 'Save as recording'}</button>}
    {captureMessage && <span role="status">{captureMessage}</span>}
  </>
  // Identity interaction belongs to the page, never to the Agent's conversation or
  // its movable native window. The pending Continue control follows the same page
  // across Console and Details without submitting another preset.
  const signInPanel = waiting ? <div className="preparation-sign-in notice" data-tone="warn" role="status" data-testid="preparation-sign-in">
    {signDialog ? <FloatingDialog isOpen onClose={() => setSignDialog(false)} title="Sign in to PingAir" closeLabel="Cancel sign-in" closeAriaLabel="Dismiss sign-in" defaultWidth={480} defaultHeight={null} storageKey="meridian-a2a-hop.pi-flow-dialog" singletonKey="meridian-a2a-hop.pi-flow" testId="pi-flow-dialog">
      <SignInForm key="preparation-real-sign-in" flowStatus={signBusy ? 'submitting' : 'inputRequired'} demoUser={demoUser} onSubmit={signIn} />
      <p>After signing in, send the prompt again. The original turn is not replayed.</p>
    </FloatingDialog> : <><p className="notice__body">Sign-in is required to continue this request.</p><button type="button" className="btn" onClick={() => setSignDialog(true)}>Continue sign-in</button></>}
  </div> : null
  const agent = <AgentColumn
    agent={{ initials: 'PA', name: cast.agent, actingFor: cast.person }}
    status={status} now={nowOf(live)} starter={{ title: 'Welcome to Ping Air Agent, how can I help?', blurb: 'Choose a supported prompt from All prompts to fill and send it at once. Typing your own prompt still needs Send; edited or unknown text is not executed.' }}
    turns={chatTurns} live={live} excludeFromViewSwitcher onStartOver={startOver}
    composer={{ kind: 'chat', value: draft, onChange: updateDraft, onSubmit: submit, running: pending || !ready, history, inputId: 'preparation-composer', maxLength: 300, placeholder: 'Choose a preset to send, or type and Send', step: { disabled: !stepAvailable, title: stepAvailable ? 'Reveal the next reported hop' : 'No further reported hop to reveal', onStep: live.stepForward } }}
    picker={picker}
  />
  const evidence = <EvidenceColumn
    hops={run.hops} shown={live.shown} started={run.hops.length > 0} selected={selected} onSelect={setSelected} onCloseDetail={() => setSelected(null)}
    decision={decision} working={pending || live.playing} runKey={run.key} onReplay={live.replay} onSkip={live.skip} saveTurns={turns.filter((turn) => turn.runKey === run.key)}
    JsonView={Json} real={source === 'real'} active={active} starterCast={[{ id: 'person', label: cast.person }, { id: 'external-agent', label: cast.platform }, { id: 'issuer', label: 'Northbridge identity issuer' }, { id: 'concierge', label: cast.agent }, { id: 'payouts-specialist', label: 'PingAir payouts specialist' }, { id: 'privilege-door', label: 'Privilege door' }]} headerExtra={headerExtra}
  />

  // One mounted AgentColumn owner and the kit's native prompt/reveal contracts.
  const prompts = presetsOf(data).map((preset) => ({ id: preset.id, text: preset.text, used: history.includes(preset.text), category: data.promptCategories.find((category) => category.prompts?.some((item) => item.id === preset.id))?.title }))
  useLayoutEffect(() => {
    if (active) (viewRef.current?.querySelector('main') || viewRef.current)?.focus({ preventScroll: true })
  }, [active])
  useLayoutEffect(() => {
    const section = viewRef.current
    const frame = section?.querySelector('[data-ca-view]')
    if (!section || !frame) return
    // Keep one landmark while the vendored Console owns its own <main>.
    const syncMain = () => {
      const details = frame.dataset.caView === 'details'
      if (details) {
        section.setAttribute('role', 'main')
        section.setAttribute('aria-label', 'Agent and evidence')
      } else {
        section.removeAttribute('role')
        section.setAttribute('aria-label', 'Payouts concierge Console')
      }
    }
    syncMain()
    const observer = new MutationObserver(syncMain)
    observer.observe(frame, { attributes: true, attributeFilter: ['data-ca-view'] })
    return () => observer.disconnect()
  }, [])

  // Reuse diagram-studio's supplied actors, geometry and descriptions. The server
  // names the same roles in its evidence; keep those joined hops, without adding
  // unrun payments/speculative graph routes. Unknown evidence remains visible.
  const graph = useMemo(() => {
    const studio = loadDiagram('mh-delegation-chain')
    const actors = {
      jordan: cast.person,
      external: cast.platform,
      as: 'Northbridge identity issuer',
      concierge: cast.agent,
      'payouts-mcp': 'PingAir payouts specialist',
      'payouts-door': 'Privilege door',
    }
    const nodes = studio.nodes.filter((node) => actors[node.id]).map((node) => ({
      ...node, label: actors[node.id], sub: node.sub.map(fillCast),
    }))
    return { nodes, edges: [], steps: studio.steps }
  }, [])
  const intro = {
    title: 'PingAir payouts concierge',
    summary: 'Choose a listed payout request and inspect the recorded decision, requests and redacted tokens.',
    steps: [
      { label: 'Choose a request', text: 'A preset fills and sends at once; edited text requires Send.' },
      { label: 'Follow the chain', text: 'Console summarizes the recorded decision and each reported step.' },
      { label: 'Inspect the exchanges', text: 'Step through keeps the editable forms and raw educational tokens.' },
      { label: 'Review or reset', text: 'Open Activity, Tokens or Details, or use Start over.' },
    ],
    apis: [
      { term: 'Fixed Console actions · https://agent.example/a2a', description: 'Server-authorized catalog entries only; no natural-language execution or implied permission. Illustrative host; the lab calls its own loopback API.' },
      { term: 'RFC 8693 token exchange · https://issuer.example/as/token', description: 'The seven-step walkthrough shows actor and subject claims across the delegated chain. Illustrative host, not an outbound endpoint.' },
      { term: 'Privilege doors · https://gateway.example/mcp', description: 'Only a reported door check may claim a decision; local fallback and unreachable-door outcomes stay distinct. Illustrative host, not a tenant endpoint.' },
    ],
    step: (hop) => hop.note,
  }
  const consoleShellBar = { ...shellBar, resetStartOver: true }
  return <section ref={viewRef} id="preparation-main" tabIndex={-1} aria-label="Payouts concierge Console" data-testid="preparation-view">
    {signInPanel}
    {restoration?.runKey === run.key && <div className="notice restored-run-note" data-tone="info" role="status" aria-label="Restored run" data-testid="restored-run-note"><p className="notice__body">{restoration.text}</p></div>}
    {error && <div className="banner error" role="alert">{error}</div>}
    <ConsoleViews externalHeader={Boolean(onViewChange)} onViewChange={onViewChange} labId="/meridian-a2a-hop/" shellBar={consoleShellBar} prompts={prompts} usedPrompts={history} busy={pending || live.playing || !ready} agent={agent}
      // The shell and layout share the same generation-guarded callback; Console
      // invokes it through the mounted AgentColumn's complete Reset transaction.
    layoutProps={{ evidence, labId: '/meridian-a2a-hop/', onStartOver: () => resetRef?.current?.() }}
      details={(slot) => <div className="ca-page" data-testid="agent-evidence-main">{slot}</div>}
      run={{ hops: run.hops, shown: live.shown, live, selected, onSelect: setSelected, runKey: run.key, JsonView: Json, decision, mode: source }} graph={graph} intro={intro} poppyFlow={false} />
  </section>
}

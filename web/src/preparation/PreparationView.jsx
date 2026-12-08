import { useEffect, useMemo, useRef, useState } from 'react'
import ConsoleViews from '../agent-run/ConsoleViews.jsx'
import AgentColumn from '../agent-run/AgentColumn.jsx'
import EvidenceColumn from '../agent-run/EvidenceColumn.jsx'
import useRevealedHops from '../agent-run/useRevealedHops.js'
import { nowOf } from '../agent-run/nowLine.js'
import { governanceOf } from '../agent-run/governance.js'
import RecordingBadge from '../recordings/RecordingBadge.jsx'
import { Json } from '../components/JsonPane.jsx'
import SignInForm from '../SignInForm.jsx'
import { api } from '../api.js'
import { cast } from '../cast.js'
import { ACTORS } from '../evidence/lanes.js'
import './preparation.css'

import { evidenceForTrace, recordedEvidence, replyForAction, presetsOf } from './evidence.js'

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
      return { ...result, data: activeRecord ? { ...labData, trace: [], tokens: [] } : labData, recorded: activeRecord, hops: recordedHops || evidenceForTrace(labData, journalIds, safeTrace), ...replyForAction(result, labData, activeRecord, journalIds), status: response.status }
    },
  }
}

const EXECUTABLE = new Set(['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts', 'mcp-payouts'])

const nextExecutable = (hops) => {
  const next = (Array.isArray(hops) ? hops : []).find((hop) => EXECUTABLE.has(hop?.id) && hop.status !== 'completed')
  // Never skip a refused, unclear or awaiting-input prerequisite to run a later hop.
  return next?.status === 'not-run' ? next : null
}

export default function PreparationView({ source = 'mock', demoUser = '', ready = true, onReset, onEvidence, resetRef, active = true, shellBar = {} }) {
  const [data, setData] = useState({ ...EMPTY, source })
  const [turns, setTurns] = useState([])
  const [draft, setDraft] = useState('')
  const [history, setHistory] = useState([])
  const [run, setRun] = useState({ hops: [], key: 'empty', recording: null })
  const [selected, setSelected] = useState(null)
  const [waiting, setWaiting] = useState(false)
  const [signBusy, setSignBusy] = useState(false)
  const [error, setError] = useState('')
  const [captureBusy, setCaptureBusy] = useState(false)
  const [captureMessage, setCaptureMessage] = useState('')
  const viewRef = useRef(null)
  const generation = useRef(0)
  const dataRef = useRef(data)
  const onEvidenceRef = useRef(onEvidence)
  onEvidenceRef.current = onEvidence
  const draftRef = useRef(draft)
  const sequence = useRef(0)
  const sending = useRef(false)
  const stepping = useRef(false)
  const [stepBusy, setStepBusy] = useState(false)
  const selectedPreset = useRef(null)
  const historyRef = useRef(history)
  const turnsRef = useRef(turns)
  historyRef.current = history
  turnsRef.current = turns
  dataRef.current = data
  draftRef.current = draft
  const updateDraft = (value) => { draftRef.current = value; setDraft(value) }

  const live = useRevealedHops({ hops: run.hops, runKey: run.key, animate: run.key !== 'restored' })

  useEffect(() => {
    const token = ++generation.current
    sending.current = false
    stepping.current = false
    setStepBusy(false)
    setData({ ...EMPTY, source }); setTurns([]); updateDraft(''); setHistory([]); setRun({ hops: [], key: 'empty', recording: null }); setWaiting(false); setSignBusy(false); setError(''); setCaptureBusy(false); setCaptureMessage('')
    restore().then(() => {}).catch(() => {})
    function restore() {
      return api.consoleData().then(({ status, body }) => {
        if (generation.current !== token || status !== 200 || body?.source !== source) return
        const enriched = { ...body, trace: safeConsoleTokens(body?.trace) }
        setData(enriched)
        // Existing completed evidence is restored without replaying a turn. No automatic prompt runs after mode change or load.
        const ids = (enriched.trace || []).map((entry) => entry.id)
        const hops = evidenceForTrace(enriched, ids, enriched.trace)
        setRun({ hops, key: 'restored', recording: null })
        if (hops.length) setTurns([{ id: 'restored', you: null, who: 'Agent', text: 'Restored this run’s recorded evidence. No hop was replayed.', steps: hops, runKey: 'restored' }])
        onEvidenceRef.current?.(enriched)
      })
    }
    return () => { generation.current += 1 }
  }, [source])

  useEffect(() => { if (live.last) setSelected(live.last.n) }, [live.revealed, run.key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!live.playing) setTurns((items) => items.map((turn) => turn.working && turn.runKey === run.key ? { ...turn, working: false } : turn)) }, [live.playing, run.key])

  const suggestions = useMemo(() => ({
    label: 'All prompts',
    items: presetsOf(data).map((preset) => ({ id: preset.id, text: preset.text })),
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
    setError(''); setWaiting(false); setHistory((items) => [...items, said])
    setTurns((items) => [...items, { id: lastKey(id), you: said, working: true, steps: [], runKey: `action-${id}` }])
    try {
      const result = await createPreparationStore().send(said, { data: dataRef.current })
      if (generation.current === token) {
        if (result.data?.source === source) { setData(result.data); onEvidenceRef.current?.(result.data) }
        const hops = result.hops || []
        const key = `action-${id}`
        setRun({ hops, key, recording: result.recorded || null })
        setTurns((items) => items.map((turn) => turn.id === lastKey(id) ? { ...turn, who: result.who || 'Agent', text: result.text, outcome: result.outcome, working: live.playing, runKey: key, steps: hops, governance: governanceOf(hops) } : turn))
        if (result.pending || result.reason === 'awaiting-sign-in') setWaiting(true)
      }
    } catch (e) {
      if (import.meta.env.MODE === 'test') console.error('Preparation action failed:', e)
      if (generation.current === token) setTurns((items) => items.map((turn) => turn.id === lastKey(id) ? { ...turn, working: false, text: 'The lab could not complete the request. No new result is claimed.', steps: [] } : turn))
    } finally {
      if (generation.current === token) sending.current = false
    }
  }

  async function step() {
    if (stepping.current || sending.current || turnsRef.current.some((turn) => turn.working) || !ready) return
    const next = nextExecutable(dataRef.current.hops)
    if (!next) return
    stepping.current = true
    setStepBusy(true); setError('')
    const token = ++generation.current
    const id = ++sequence.current
    try {
      const overrides = next.id === 'concierge-decides' ? { intent: 'Show my recent payouts' } : undefined
      const result = await api.run(next.id, overrides).catch(() => ({ status: 0, body: {} }))
      if (generation.current !== token) return
      if (result.status !== 200 || result.body?.ok === false || result.body?.refused || result.body?.status >= 400) {
        // The server may have received a refusal or an unclear upstream reply.
        // Refresh both views, but never turn that reported reply into a success.
        const latest = await api.consoleData().catch(() => ({ status: 0, body: {} }))
        if (generation.current !== token) return
        if (latest.status === 200 && latest.body?.source === source && latest.body.trace?.some((entry) => entry.hopId === next.id)) {
          const enriched = { ...latest.body, trace: safeConsoleTokens(latest.body.trace) }
          const key = `step-${id}`
          const hops = evidenceForTrace(enriched, enriched.trace.map((entry) => entry.id), enriched.trace)
          setData(enriched); onEvidenceRef.current?.(enriched)
          setRun({ hops, key, recording: null })
          setTurns((items) => [...items, { id: lastKey(id), you: null, who: 'Agent', text: `${next.title} did not complete. The reported failure is in this execution’s evidence.`, steps: hops, runKey: key }])
        }
        setError('The next hop did not complete. No new result is claimed; Step through shows the received failure.')
        return
      }
      const latest = await api.consoleData().catch(() => ({ status: 0, body: {} }))
      if (generation.current !== token) return
      if (latest.status !== 200 || latest.body?.source !== source || !latest.body.trace?.some((entry) => entry.hopId === next.id)) {
        setError('The refreshed evidence did not contain this hop. No new result is claimed.')
        return
      }
      const enriched = { ...latest.body, trace: safeConsoleTokens(latest.body.trace) }
      const key = `step-${id}`
      const hops = evidenceForTrace(enriched, (enriched.trace || []).map((entry) => entry.id), enriched.trace)
      setData(enriched); onEvidenceRef.current?.(enriched); setRun({ hops, key, recording: null })
      const executed = hops.find((hop) => hop.traceId && enriched.trace.find((entry) => entry.id === hop.traceId && entry.hopId === next.id))
      const outcome = executed?.verdict === 'ok' ? 'completed' : executed?.verdict === 'deny' ? 'was refused' : 'did not complete'
      if (executed?.noCall) setWaiting(true)
      setTurns((items) => [...items, { id: lastKey(id), you: null, who: 'Agent', text: `${next.title} ${outcome}. The actual request and redacted evidence are below.`, outcome: executed?.verdict === 'deny' ? 'DENY' : undefined, steps: hops, runKey: key }])
    } finally {
      // The own-generation guard prevents a stale reply releasing a newer lock;
      // inactivity does not retain a lock after this operation has settled.
      if (generation.current === token) { stepping.current = false; setStepBusy(false) }
    }
  }

  async function startOver() {
    const token = ++generation.current
    sending.current = false
    stepping.current = false
    setStepBusy(false)
    setTurns([]); updateDraft(''); setHistory([]); setWaiting(false); setSignBusy(false); setError(''); setSelected(null); setCaptureBusy(false); setCaptureMessage('')
    setData({ ...EMPTY, source }); setRun({ hops: [], key: `reset-${token}`, recording: null })
    try {
      await onReset?.()
      if (generation.current !== token) return
      onEvidenceRef.current?.({ ...EMPTY, source })
      // Reset clears the journal, not the fixed prompt catalog that enables the next turn.
      const { status, body } = await api.consoleData()
      if (generation.current === token && status === 200 && body?.source === source) {
        setData({ ...body, trace: safeConsoleTokens(body.trace) })
      onEvidenceRef.current?.({ ...body, trace: safeConsoleTokens(body.trace) })
      }
    } catch {
      if (generation.current === token) setError('The local conversation is clear, but the lab reset did not complete.')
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
    if (!returned) return
    const token = generation.current
    // Tab navigation is not an execution boundary. Issued server work retains
    // its lock and its same-generation result; releasing it would let another
    // click queue the same hop. Refresh can wait until that work settles so it
    // cannot compare a halfway-written request with older journal entries.
    if (!stepping.current && !sending.current && !turnsRef.current.some((turn) => turn.working)) {
      void api.consoleData().then(({ status, body }) => {
      if (generation.current !== token || status !== 200 || body?.source !== source) return
      const enriched = { ...body, trace: safeConsoleTokens(body.trace) }
      setData(enriched)
        setRun({ hops: evidenceForTrace(enriched, (enriched.trace || []).map((entry) => entry.id), enriched.trace), key: `refreshed-${token}`, recording: null })
        onEvidenceRef.current?.(enriched)
      }).catch(() => {})
    }
    if (!viewRef.current?.querySelector('[data-testid=agent-evidence-main]')) return
    const control = [...viewRef.current.querySelectorAll('[data-testid=extra-view-switch]')]
      .find((element) => element.textContent === 'Console view')
    control?.click()
  }, [active])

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
        setRun({ hops: evidenceForTrace(refreshed, (refreshed.trace || []).map((entry) => entry.id), refreshed.trace), key: `signed-in-${token}`, recording: null })
      }
      setWaiting(false)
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
  const chatTurns = turns.map((turn) => turn.runKey === run.key ? live.done
    ? { ...turn, working: pending, steps: live.shown }
    : { ...turn, working: true, steps: live.shown, text: undefined, outcome: undefined, governance: undefined }
    : turn)
  // Console keeps every execution in Trace, but its one status/decision is the
  // newest reported one, not an older door refusal from another execution.
  const latest = live.shown.findLast((hop) => hop.traceId && hop.verdict !== 'skip')
    || turns.findLast((turn) => Array.isArray(turn.steps) && turn.steps.length && turn.runKey === run.key)?.steps?.findLast((hop) => hop.traceId && hop.verdict !== 'skip')
  const refused = latest?.verdict === 'deny'
  const status = pending || live.playing ? 'running' : waiting ? 'waiting' : refused ? 'refused' : run.hops.length ? 'done' : 'ready'
  const decision = waiting || !live.done || run.recording ? null : latest?.verdict === 'deny'
    ? latest.decision ? { outcome: latest.decision.outcome, text: latest.decision.reasons.join(' ') } : { outcome: 'DENY', text: latest.note || 'The lab reported a refusal.' }
    : latest?.decision ? { outcome: latest.decision.outcome, text: latest.decision.reasons.join(' ') } : null
  const headerExtra = <>
    {run.recording ? <RecordingBadge recordedAt={run.recording.recordedAt} /> : <span className="rec-badge" data-testid="made-up-badge">{source === 'mock' ? 'Made-up Mock data until a reviewed recording exists' : 'Real responses; redacted evidence'}</span>}
    {source === 'real' && presetsOf(data).some((preset) => preset.text === turns.filter((turn) => turn.you).at(-1)?.you) && live.done && !turns.at(-1)?.working && <button type="button" onClick={saveRecording} disabled={captureBusy} data-testid="save-recording">{captureBusy ? 'Exporting…' : 'Save as recording'}</button>}
    {captureMessage && <span role="status">{captureMessage}</span>}
  </>
  const signInPanel = waiting ? <div data-testid="preparation-sign-in"><SignInForm flowStatus={signBusy ? 'submitting' : 'inputRequired'} demoUser={demoUser} onSubmit={signIn} /><p>After signing in, send the prompt again. The original turn is not replayed.</p></div> : null
  const agent = <AgentColumn
    agent={{ initials: 'PA', name: cast.agent, actingFor: cast.person }}
    status={status} now={nowOf(live)} starter={{ title: 'Ask the concierge', blurb: 'Choose a supported prompt from All prompts to fill and send it at once. Typing your own prompt still needs Send; edited or unknown text is not executed.' }}
    turns={chatTurns} live={live} panel={signInPanel} onStartOver={startOver}
    composer={{ kind: 'chat', value: draft, onChange: updateDraft, onSubmit: submit, running: pending || stepBusy || !ready, suggestions, history, inputId: 'preparation-composer', maxLength: 300, placeholder: 'Choose a preset to send, or type and Send' }}
  />
  const evidence = <EvidenceColumn
    hops={run.hops} shown={live.shown} started={run.hops.length > 0} selected={selected} onSelect={setSelected} onCloseDetail={() => setSelected(null)}
    decision={decision} working={pending || live.playing} runKey={run.key} onReplay={live.replay} onSkip={live.skip} saveTurns={turns.filter((turn) => turn.runKey === run.key)}
    JsonView={Json} real={source === 'real'} active={active} starterCast={['browser', 'idp', 'a2a', 'agent', 'gateway', 'mcp']} headerExtra={headerExtra}
    /* Exactly the five shared evidence views; token claims arrive redacted from the server projection. */
    flowControls={false}
  />

  // The kit has no preset onSelect/used props yet: annotate its existing buttons
  // after every history/category change without editing or replacing those controls.
  useEffect(() => {
    const root = viewRef.current
    const used = historyRef.current
    const annotate = () => {
      dataRef.current = data
      for (const button of root?.querySelectorAll('[data-testid^="console-prompt-"]') || []) {
        const id = button.getAttribute('data-testid').slice('console-prompt-'.length)
        const preset = presetsOf(dataRef.current).find((item) => item.id === id)
        button.setAttribute('aria-pressed', used.includes(preset?.text) ? 'true' : 'false')
      }
      // The pinned kit reveals previous entries. This lab executes the next
      // existing hop instead, so its control must advertise that boundary.
      const next = !stepBusy && !pending && !live.playing && nextExecutable(dataRef.current.hops)
      for (const button of root?.querySelectorAll('.console-step') || []) {
        // setAttribute() queues another mutation even for an identical value.
        // Avoid feeding this observer its own writes forever.
        const disabled = next ? null : 'true'
        if (button.getAttribute('aria-disabled') !== disabled) {
          if (next) button.removeAttribute('aria-disabled')
          else button.setAttribute('aria-disabled', 'true')
        }
        const title = stepBusy ? 'Executing the next hop and refreshing this run’s evidence' : next ? 'Execute the next hop and refresh this run’s evidence' : pending || live.playing ? 'Wait for the current turn to finish' : 'Every available hop has run'
        if (button.title !== title) button.title = title
      }
    }
    annotate()
    const observer = new MutationObserver(annotate)
    if (root) observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-disabled'] })
    return () => observer.disconnect()
  }, [history, data, stepBusy, pending, live.playing])
  useEffect(() => {
    const root = viewRef.current
    if (!root) return undefined
    const select = (event) => {
      // The pinned kit's Step button only reveals entries. At this lab-owned
      // boundary it executes the next existing hop through /api/flow/run.
      const stepButton = event.target.closest?.('.console-step')
      if (stepButton && root.contains(stepButton)) {
        if (stepButton.getAttribute('aria-disabled') === 'true') {
          event.preventDefault()
          event.stopPropagation()
          return
        }
        // Lab-owned action: no shared-kit change and no preset execution.
        event.preventDefault()
        event.stopPropagation()
        void step()
        return
      }
      const control = event.target.closest?.('[data-testid^="console-prompt-"], [data-testid="prompt-suggestions"], [data-testid="preparation-composer"]')
      if (!control || !root.contains(control)) return
      if (['prompt-suggestions', 'preparation-composer'].includes(control.getAttribute('data-testid'))) {
        if (event.type !== 'change') return
        const preset = presetsOf(dataRef.current).find((item) => item.id === selectedPreset.current)
        selectedPreset.current = null
        if (preset) void submit(preset.text)
        return
      }
      const id = control.getAttribute('data-testid').slice('console-prompt-'.length)
      const preset = presetsOf(dataRef.current).find((item) => item.id === id)
      if (preset) void submit(preset.text)
    }
    const choose = (event) => {
      const control = event.target.closest?.('[data-testid="prompt-suggestions"], [data-testid="preparation-composer"]')
      selectedPreset.current = control?.value || null
    }
    root.addEventListener('click', select, true)
    root.addEventListener('change', select)
    root.addEventListener('change', choose, true)
    return () => { root.removeEventListener('click', select, true); root.removeEventListener('change', select); root.removeEventListener('change', choose, true) }
  })
  const prompts = presetsOf(data).map((preset) => ({ id: preset.id, text: preset.text, used: history.includes(preset.text), category: data.promptCategories.find((category) => category.prompts?.some((item) => item.id === preset.id))?.title }))
  const intro = {
    title: 'PingAir payouts concierge',
    summary: 'Ask the concierge about payouts. The agent chooses only a listed fixed action; the decision shown here is the one recorded by the run. Choose Step through for the full seven-hop token-exchange walkthrough.',
    steps: [
      { label: 'Choose an advertised request', text: 'A preset fills the composer and sends at once. Typing your own prompt still needs Send; edited text is refused without a call.' },
      { label: 'Follow the reported chain', text: 'Console summarizes the decision. Details exposes each reported request, result and redacted token claim.' },
      { label: 'Inspect every exchange', text: 'Step through retains the editable protocol forms, raw educational tokens, delegation chain and run observability.' },
      { label: 'Review or start again', text: 'Expand Activity for Request and Response, inspect Active Tokens with the shared viewer, or use Start over to clear the conversation and run.' },
    ],
    apis: [
      { term: 'Fixed Console actions · https://agent.example/a2a', description: 'Server-authorized catalog entries only; no natural-language execution or implied permission. Illustrative host; the lab calls its own loopback API.' },
      { term: 'RFC 8693 token exchange · https://issuer.example/as/token', description: 'The seven-step walkthrough shows actor and subject claims across the delegated chain. Illustrative host, not an outbound endpoint.' },
      { term: 'Privilege doors · https://gateway.example/mcp', description: 'Only a reported door check may claim a decision; local fallback and unreachable-door outcomes stay distinct. Illustrative host, not a tenant endpoint.' },
    ],
    step: (hop) => hop.note,
  }
  return <section ref={viewRef} aria-label="Payouts concierge Console" data-testid="preparation-view">
    {error && <div className="banner error" role="alert">{error}</div>}
    <ConsoleViews labId="/meridian-a2a-hop/" shellBar={shellBar} prompts={prompts} busy={pending || live.playing || !ready} onAsk={updateDraft} agent={agent}
      layoutProps={{ evidence, onStartOver: startOver, labId: '/meridian-a2a-hop/' }}
      details={(slot) => <main className="ca-page" aria-label="Agent and evidence" data-testid="agent-evidence-main">{slot}</main>}
      run={{ hops: run.hops, shown: live.shown, live, selected, onSelect: setSelected, runKey: run.key, JsonView: Json, decision, mode: source }} intro={intro} />
  </section>
}

// Run observability (rule 27), the lab's own half. The shared collector (runObservability.js, vendored byte for byte) is never edited.
//
//   1. createRunLog keeps the decisions THIS lab made on the current run (in memory) and writes each one as ONE timestamped stdout line:
//      actor and outcome, never a token. That line is what a collector can ship and the Real record can read back.
//   2. observeStep turns what a step actually returned into those decisions. Mock: from what the in-process issuer, door and backend
//      computed (doors.checkDoorDetailed via the gateway trace). Real: only what the lab holds as an API response (PingOne's answer, the
//      door's HTTP status). Nothing is added that the step did not compute or receive.
//   3. buildRunRecord hands them to the shared collector: Mock rows are `simulated`; Real rows are `response` plus whatever the
//      Elasticsearch reader finds `logged` (never invented, `not-logged` when absent).
//
// Wording of the stdout lines: `[<iso>] INFO: meridian-a2a-hop decision layer=<layer> ... actor=<who> result=<passed|stopped|unclear|no-reply> mode=<mode>`.
// The family's MCP-server matchers read a `[time] INFO|WARN:` line for words such as token, audience, scope, served and refused, denied,
// forbidden, unauthorized, insufficient, invalid, failed, expired, mismatch, rejected, not allowed, so the lab's own lines use none of them
// (result=stopped, never refused or rejected): NO shared matcher reads these lines, so one can never become a `logged` row on the wrong layer. They are for a collector and a SIEM; the page's Real `logged` rows come only from the products' logs.
// A test runs every line through the shared classify() for every product and expects null.
import { createRunObservability } from './runObservability.js'
import { readersFromEnv } from './runObservabilityReaders.js'
import { noActorEvidence } from './flow/noActor.js'

const CAP = 200
const STEP_CAP = 100
const text = (v, n = 240) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').slice(0, n)
// A value that goes INTO a stdout line: only safe characters survive, so a claim cannot add a fake key=value pair, a quote or a newline.
export const lineValue = (v, n = 80) => String(v ?? '').replace(/[^A-Za-z0-9._:/@-]+/g, '_').slice(0, n) || 'unknown'
const RESULT = { allowed: 'passed', refused: 'stopped', info: 'unclear', blocked: 'stopped' }
const bounded = (v, n = 4096) => { try { return JSON.stringify(v).slice(0, n) } catch { return '<unserialisable>' } }

export function createRunLog({ write = (line) => process.stdout.write(`${line}\n`), clock = () => Date.now() } = {}) {
  let events = []
  let activeRuns = new Map()
  let seq = 0

  function record(e) {
    const at = new Date(clock()).toISOString()
    const ev = { ...e, at, id: ++seq }
    events.push(ev)
    if (events.length > CAP) events = events.slice(-CAP)
    // INFO for everything the lab decided or was told; WARN only for a real error (an event sets level: 'WARN').
    write(`[${at}] ${ev.level === 'WARN' ? 'WARN' : 'INFO'}: meridian-a2a-hop decision ${ev.line} actor=${lineValue(ev.actor)} result=${ev.result || RESULT[ev.outcome] || 'unclear'} mode=${lineValue(ev.source, 8)}`)
    return ev
  }

  return {
    record,
    recordStep({ source, stepId, result, overrides = {}, workspaceId = 'default', newTokens = [], startRun = false }) {
      if (result.error === 'no_flow') return null
      const key = `${source}:${workspaceId}`
      const completedSignIn = stepId === 'sign-in' && result.ok === true && (source === 'mock' ? result.status === 200 : Boolean(result.response?.access_token))
      let group = activeRuns.get(key)
      if (stepId === 'sign-in' && !completedSignIn) {
        // A failed replacement keeps only the still-valid person credential and
        // the descendants made with it. Older attempts and unrelated leading
        // steps are not another generation of this restored run.
        const good = group?.entries.findLast((run) => run.stepId === 'sign-in' && run.result.ok === true && (run.result.status === 200 || run.result.response?.access_token))
        group = good
          ? { ...group, entries: group.entries.slice(group.entries.indexOf(good)).filter((run) => run.stepId !== 'sign-in' || run === good) }
          : { runId: `run-${++seq}`, entries: [] }
      }
      if (startRun && source === 'mock') {
        // Each Console preset restores as its own execution. Keep a person
        // credential the engine still uses, never an earlier refusal's descendants.
        const person = group?.entries.findLast((run) => run.stepId === 'sign-in' && run.result.response?.access_token)
        group = { runId: `run-${++seq}`, entries: person ? [person] : [] }
      } else if (completedSignIn || result.renewsChain) {
        // A completed person sign-in starts a fresh generation. A new external generation
        // keeps only its valid person phase. Failed/waiting attempts keep actual evidence.
        const entries = completedSignIn ? [] : group?.entries.filter((run) => run.stepId === 'sign-in' && run.result.response?.access_token) ?? []
        group = { runId: `run-${++seq}`, entries }
      } else {
        // A replacement attempt supersedes only unfinished sign-ins, in either mode.
        // It never erases the completed credential which downstream execution still holds.
        if (stepId === 'sign-in' && !completedSignIn) {
          group = { ...group, entries: group?.entries.filter((run) => run.stepId !== 'sign-in' || run.result.response?.access_token) ?? [] }
        }
        group = group ?? { runId: `run-${++seq}`, entries: [] }
      }
      activeRuns.set(key, group)

      group.entries.push({ id: `step-${++seq}`, runId: group.runId, source, stepId, result, overrides, workspaceId, newTokens: [...newTokens], at: new Date(clock()).toISOString() })
      if (group.entries.length > STEP_CAP) {
        // Drop this group's old descendant evidence, never another mode/workspace.
        // Carry only a completed person credential which the engine still holds.
        const person = group.entries.findLast((run) => run.stepId === 'sign-in' && run.result.response?.access_token)
        activeRuns.set(key, { runId: `run-${++seq}`, entries: person ? [person] : [], truncated: true })
        return null
      }
      return group.entries.at(-1)
    },
    forSource: (source) => events.filter((e) => e.source === source),
    stepsForSource: (source, workspaceId = 'default') => ({ ...activeRuns.get(`${source}:${workspaceId}`), entries: activeRuns.get(`${source}:${workspaceId}`)?.entries ?? [] }),
    signInFor: (source, workspaceId = 'default') => activeRuns.get(`${source}:${workspaceId}`)?.entries.some((run) => run.stepId === 'sign-in' && run.result.response?.access_token) ?? false,
    invalidateCredentials: () => {
      // A mode reset clears the engines, not the per-mode evidence journals.
      // A later journal hit must not bypass sign-in or claim an old token.
      for (const [key, group] of activeRuns) {
        // Keep only the invalidated person reply. Every descendant depended on
        // credentials which the engine no longer has, in either mode.
        const signIns = group.entries.filter((run) => run.stepId === 'sign-in')
        const valid = signIns.findLast((run) => run.result.response?.access_token)
        const entries = (valid ? [valid] : signIns.slice(-1))
          .map((run) => run.result.response?.access_token ? { ...run, result: { ...run.result, response: { ...run.result.response, access_token: null } }, newTokens: [] } : { ...run, newTokens: [] })
        activeRuns.set(key, { ...group, entries })
      }
    },
    reset: () => { events = []; activeRuns = new Map() },
  }
}

// ---- Step results -> decisions ---------------------------------------------------------------------------------------------------
const doorDecisions = (result) => result?.gatewayTrace?.[0]?.trace?.decisions ?? []

// The run's own ids (sub, actor) stay out of `detail`: the shared masker shortens a declared id there and its size budget reads a shortened
// string as a cut, which would show a false "excerpt was cut" notice. They are in the row message and the stdout line.
// The lab's own status/error text goes into a row message only as a string, bounded; an object error is kept (bounded) in detail.
const errorParts = (error) => (typeof error === 'string' ? { text: text(error, 120), detail: { error: text(error, 120) } }
  : error === undefined || error === null ? { text: null, detail: {} }
    : { text: 'a structured error object (see detail)', detail: { errorBody: bounded(error) } })

// Is a door reply with HTTP 200 a success? Only a usable JSON-RPC answer with a result that is not a tool error. A JSON-RPC `error`
// or `result.isError` is a failure; a body that was not parsed or has no result is not usable: `info`, never `allowed`.
export function doorReplyOutcome(status, body) {
  if (status === 401 || status === 403) return 'refused'
  if (status !== 200) return 'info'
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'info'
  if (body.error !== undefined && body.error !== null) return 'refused'
  if (body.result === undefined) return 'info'
  return body.result && body.result.isError === true ? 'refused' : 'allowed'
}

// who: { sub, actor } read from the newest captured token (a decoded claim set, never the token). An accepted variant is not captured;
// its row instead uses the claims from that reply's own token, never a previous hop's identity.
function claimsOf(raw) {
  return noActorEvidence(raw).variantClaims ?? null
}

export function observeStep({ source, stepId, result, who = {} }) {
  const out = []
  const noActorReply = result?.variant === 'no-actor-token' && result?.variantOutcome === 'accepted'
  const heldReply = result?.variant === 'skip-concierge'
  // Mock normally redacts its token from the reply; its validated claim evidence is supplied separately.
  const variantClaims = (noActorReply || heldReply) && result.variantClaims !== undefined
    ? result.variantClaims
    : result?.variantOutcome === 'accepted' ? claimsOf(result.response?.access_token) : null
  // A variant without valid claims cannot inherit an identity from the previous, unrelated token.
  const subject = variantClaims?.sub ?? ((noActorReply || heldReply) ? 'unknown' : who.sub)
  // When this token has no act claim there is no actor: never inherit one from the previous hop.
  const variantActor = variantClaims ? variantClaims.act?.client_id || variantClaims.act?.sub || null : (noActorReply || heldReply) ? null : who.actor
  const actor = (variantClaims || noActorReply || heldReply) && !variantActor ? 'unknown' : variantActor || subject || 'unknown'
  const base = { source, actor, sub: subject }
  if (!result || typeof result !== 'object') return out

  if (stepId === 'sign-in' && source === 'mock' && typeof result.status === 'number') {
    const ok = result.status === 200
    const upstreamError = result.status === 408 || result.status === 429 || result.status >= 500
    out.push({ ...base, layer: 'person', outcome: ok ? 'allowed' : upstreamError ? 'info' : 'refused', level: result.status >= 500 ? 'WARN' : undefined, product: 'lab mock issuer', actor: who.sub || 'unknown',
      line: `sign-in layer=person status=${lineValue(result.status, 4)}`,
      message: ok ? `Mock sign-in of ${text(who.sub, 60)}: the mock issuer issued a person token` : upstreamError ? `Mock sign-in failed upstream (HTTP ${result.status}). No refusal was reported` : `Mock sign-in was rejected (HTTP ${result.status})`,
      detail: { status: result.status } })
  }

  if ((stepId === 'third-party-exchange' || stepId === 'exchange-payouts') && typeof result.status === 'number' && !['no_person_token', 'no_payouts_token', 'stale_run', 'missing_external_tokens', 'expired_external_tokens', 'unsupported_real_override'].includes(result.response?.error)) {
    const variantOutcome = source === 'real' ? result.variantOutcome : null
    const transportError = source === 'real' && ['exchange_unreachable', 'signin_unreachable'].includes(result.response?.error)
    const upstreamError = transportError || result.status === 408 || result.status === 429 || result.status >= 500
    const ok = variantOutcome ? variantOutcome === 'accepted' : result.status < 400
    const outcome = variantOutcome ? variantOutcome === 'accepted' ? 'allowed' : variantOutcome === 'refused' ? 'refused' : 'info' : upstreamError ? 'info' : ok ? 'allowed' : 'refused'
    const skipped = result.variant === 'skip-concierge'
    const what = stepId === 'third-party-exchange' ? 'external agent to a domain token' : skipped ? 'person to the payouts specialist, skipping the concierge actor' : 'concierge to the payouts specialist'
    const err = errorParts(result.response?.error)
    const noActor = result.variant === 'no-actor-token'
    const actVariant = noActor || result.variant === 'skip-concierge'
    // Presence was measured on the unfiltered payload. The display allow-list
    // may drop an opaque actor object or one beyond its bounded key window.
    const actClaimPresent = actVariant ? (typeof result.actClaimPresent === 'boolean' ? result.actClaimPresent : noActorEvidence(result.response?.access_token).actClaimPresent ?? null) : null
    const issued = noActor && actClaimPresent === false
      ? `Exchange ${what}: accepted as expected; the returned token has no act claim, so no agent identity is recorded for ${text(subject, 60)}. Consumers that need it must require act.sub`
      : noActor && actClaimPresent === true ? `Exchange ${what}: accepted, but the returned token unexpectedly contains act`
        : noActor ? `Exchange ${what}: accepted, but its returned claims could not be decoded; act absence could not be established`
          : skipped ? source === 'mock' ? `Exchange ${what}: issued for ${text(subject, 60)}; the mock simulation accepted as expected and the delegated-access check is at the next door Send` : `Exchange ${what}: issued for ${text(subject, 60)}; PingOne acceptance is expected and the delegated-access check is at the next door Send` : `Exchange ${what}: issued, acting for ${text(subject, 60)}`
    // Keep 5xx as WARN; the outcome itself distinguishes measured upstream failure.
    out.push({ ...base, layer: 'agent', outcome, level: result.status >= 500 ? 'WARN' : undefined, product: source === 'mock' ? 'lab mock issuer' : 'PingOne token endpoint',
      line: `exchange layer=agent step=${lineValue(stepId)} status=${lineValue(result.status, 4)} act=${actVariant ? actClaimPresent === true ? 'present' : actClaimPresent === false ? 'absent' : 'unknown' : 'unchanged'}`,
      message: outcome === 'info' ? `Exchange ${what}: could not test ${variantOutcome ? 'the variant ' : ''}(${err.text || `HTTP ${result.status}`})` : ok ? issued : `Exchange ${what} was rejected: ${err.text || `HTTP ${result.status}`}`,
      detail: { step: stepId, status: result.status, ...err.detail, ...(actVariant ? { actClaimPresent } : {}), ...(variantClaims ? { user: subject, ...(variantActor ? { agent: actor } : {}) } : {}) } })
  }

  if (stepId === 'mcp-payouts') {
    if (source === 'mock') {
      const decisions = doorDecisions(result)
      const failed = decisions.find((d) => d.outcome === 'fail')
      const doorFailed = failed && failed.id !== 'backend'
      const passed = decisions.filter((d) => d.outcome === 'pass').length
      if (doorFailed) {
        const status = result.refused?.status
        const unknownHeldToken = result.variantOutcome === 'unknown' && result.variantChecker === 'lab'
        out.push({ ...base, layer: 'gateway', outcome: unknownHeldToken ? 'info' : 'refused', product: 'lab mock Privilege door',
          line: `door layer=gateway check=${decisions.indexOf(failed) + 1} status=${lineValue(status, 4)}`,
          message: result.variant === 'skip-concierge' ? unknownHeldToken ? "The Mock lab's own claim check could not decode the held token: required act.sub presence is unknown, not established as missing. No real Privilege gateway was called" : "The Mock lab's own claim check refused the actor-less token: required act.sub is missing. No real Privilege gateway was called" : result.variant ? `The Mock lab's simulated local claim check refused ${result.variant} (HTTP ${status}, ${text(result.refused?.error, 60)}); no real Privilege gateway answered` : `The mock door refused: check "${failed.id}" failed (HTTP ${status}, ${text(result.refused?.error, 60)})`,
          detail: { check: failed.id, status, error: result.refused?.error, checksPassed: passed, ...(result.variant === 'skip-concierge' && Object.hasOwn(result, 'actClaimPresent') ? { actClaimPresent: result.actClaimPresent ?? null } : {}) } })
      } else if (decisions.length) {
        out.push({ ...base, layer: 'gateway', outcome: 'allowed', product: 'lab mock Privilege door',
          line: `door layer=gateway checks=${passed}`,
          message: `The mock door let the call through: ${passed} checks passed`,
          detail: { checksPassed: passed } })
        const tool = result.gatewayTrace?.[0]?.trace?.request?.body?.tool
        if (failed) {
          out.push({ ...base, layer: 'resource', outcome: 'refused', product: 'lab mock payouts backend',
            line: `backend layer=resource call=${lineValue(tool, 60)}`,
            message: `The payouts backend refused the call: ${text(failed.evidence, 160)}`,
            detail: { tool, status: result.refused?.status } })
        } else if (result.result?.status === 200) {
          const n = Array.isArray(result.result.payouts) ? result.result.payouts.length : 0
          out.push({ ...base, layer: 'resource', outcome: 'allowed', product: 'lab mock payouts backend',
            line: `backend layer=resource call=${lineValue(tool, 60)} rows=${n}`,
            message: `The payouts backend served ${text(tool, 60)}: ${n} rows`,
            detail: { tool, rows: n } })
        }
      }
    } else {
      // Attribute the token actually sent: an ordinary retained payouts token
      // can be older than the newest sign-in captured in the shared engine.
      // The actor-less claim set likewise belongs to this one door call only;
      // neither token is appended to the normal captured chain here.
      const sent = Object.hasOwn(result, 'sentToken')
      const doorClaims = result.variant === 'skip-concierge' ? result.variantClaims : sent ? claimsOf(result.sentToken) : null
      const eventBase = result.variant === 'skip-concierge' || sent ? { ...base, sub: doorClaims?.sub ?? 'unknown', actor: doorClaims?.act?.client_id || doorClaims?.act?.sub || 'unknown' } : base
      const ex = result.gatewayTrace?.[0]
      if (ex && typeof ex.status === 'number') {
        const outcome = result.variantOutcome === 'unknown' ? 'info' : doorReplyOutcome(ex.status, result.response)
        const why = outcome === 'refused' && ex.status === 200 ? ' with an error in its answer' : outcome === 'info' && result.variantOutcome === 'unknown' ? ', but it did not establish an allow or refusal for this experiment' : outcome === 'info' && ex.status === 200 ? ', but the answer could not be read as a tool result' : outcome === 'info' ? '. No reported permit or refusal' : ''
        out.push({ ...eventBase, layer: 'gateway', outcome, level: ex.status >= 500 ? 'WARN' : undefined, product: 'Privilege door reply',
          line: `door layer=gateway reply status=${lineValue(ex.status, 4)}`,
          message: `The Privilege gateway replied HTTP ${ex.status}${why} to the ${result.variant === 'skip-concierge' ? 'actor-less token call' : 'door call'}. This is the reply the lab received, not a gateway log line`,
          detail: { status: ex.status } })
      } else if (ex) {
        out.push({ ...eventBase, layer: 'gateway', outcome: 'info', level: 'WARN', result: 'no-reply', product: 'Privilege door reply',
          line: 'door layer=gateway reply=none',
          message: `The call to the Privilege gateway did not complete${result.variant === 'skip-concierge' ? ' with the actor-less token' : ''}, so there is no reply to show`,
          detail: {} })
      } else if (result.traceNote) {
        // The lab's own claim check, or the local-backends fallback: nothing reached the gateway, so no layer owns this decision.
        out.push({ ...eventBase, layer: null, outcome: result.variantOutcome === 'unknown' ? 'info' : result.refused ? 'refused' : 'allowed', product: 'lab', line: 'check layer=none', message: text(result.traceNote, 280), detail: {} })
      }
    }
  }
  return out
}

// Real sign-in finishes in /api/flow/sign-in-submit (PingOne's answer), not in the step reply.
export function observeSignIn({ source, outcome, who = {} }) {
  if (source !== 'real') return []
  const ok = outcome?.ok === true
  const upstreamError = outcome?.response?.error === 'signin_unreachable' || outcome?.status === 408 || outcome?.status === 429 || outcome?.status >= 500
  return [{ source, sub: who.sub, actor: who.sub || 'unknown', layer: 'person', outcome: ok ? 'allowed' : upstreamError ? 'info' : 'refused', level: outcome?.status >= 500 ? 'WARN' : undefined, product: 'PingOne sign-in reply',
    line: `sign-in layer=person status=${lineValue(outcome?.status ?? 'none', 4)}`,
    message: ok ? 'PingOne accepted the sign-in and the code exchange answered with a token. This is a reply the lab received, not an audit entry' : `PingOne did not complete the sign-in (HTTP ${outcome?.status ?? 'unknown'})`,
    detail: { status: outcome?.status } }]
}

// ---- The record ------------------------------------------------------------------------------------------------------------------
const NO_AUTHORIZE = 'This lab does not call PingOne Authorize, so there is no Authorize decision to show.'
const NO_PRIVILEGE_MOCK = "The lab mock has one simulated door that reports on the gateway layer; it has no separate Privilege policy, AI Guard or approval event."
const NOT_YET = {
  person: 'The sign-in step has not run in this mode yet.',
  agent: 'No token exchange has run in this mode yet.',
  gateway: 'The door step has not run in this mode yet.',
  resource: "The payouts backend was not reached on this run: the door step has not run, or the door refused first.",
}

const pick = (events, layer) => events.filter((e) => e.layer === layer).map((e) => ({ at: e.at, product: e.product, outcome: e.outcome, message: e.message, detail: e.detail }))

export async function buildRunRecord({ source, events, who = {}, readers = readersFromEnv(), clock = () => Date.now() }) {
  const obs = createRunObservability({ readers, clock })
  const first = events[0]?.at
  const labNote = [...events].reverse().find((e) => e.layer === null)
  let layers
  if (source === 'mock') {
    layers = [
      { layer: 'person', simulated: pick(events, 'person'), reason: NOT_YET.person },
      { layer: 'agent', simulated: pick(events, 'agent'), reason: NOT_YET.agent },
      { layer: 'authorize', simulated: [], reason: NO_AUTHORIZE },
      { layer: 'privilege', simulated: [], reason: NO_PRIVILEGE_MOCK },
      { layer: 'gateway', simulated: pick(events, 'gateway'), reason: NOT_YET.gateway },
      { layer: 'resource', simulated: pick(events, 'resource'), reason: NOT_YET.resource },
    ]
  } else {
    layers = [
      { layer: 'person', products: [], responses: pick(events, 'person'), reason: 'PingOne sign-in is in the PingOne audit activity API, which this panel does not read yet. The reply the lab received is shown as a response row, never as logged.' },
      { layer: 'agent', products: ['privilege-gateway'], responses: pick(events, 'agent') },
      { layer: 'authorize', products: [], reason: NO_AUTHORIZE },
      { layer: 'privilege', products: ['privilege-siem', 'privilege-gateway'] },
      { layer: 'gateway', products: ['privilege-gateway'], responses: pick(events, 'gateway') },
      { layer: 'resource', products: ['mcp-server'] },
    ]
  }
  const record = await obs.collectRun({
    runId: `run-${Date.parse(first) || clock()}`,
    startedAt: first,
    endedAt: new Date(clock()).toISOString(),
    correlation: { sub: who.sub, actClientId: who.actor },
    layers,
    source,
  })
  // A decision the lab made before anything reached the gateway belongs to no layer: say so where the gateway would be.
  if (labNote && record.coverage.gateway !== 'response') {
    record.reasons.gateway = `${labNote.message} ${record.reasons.gateway ?? ''}`.trim()
  }
  return record
}

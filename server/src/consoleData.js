// ConsoleViews data adapter: project this run's actual step replies and captured tokens.
// Nothing runs here. Raw tokens and request credentials are deliberately redacted for Console;
// the existing Details token display keeps its educational raw-token behavior.
import { stepById } from './flow/steps.js'
import { consolePromptCategories } from './consoleActions.js'

export const PROMPT_CATEGORIES = consolePromptCategories('mock').filter((category) => category.id === 'concierge-intents')

export const REFUSAL_PROMPTS = consolePromptCategories('mock')[1].prompts

const JWT = /eyJ[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{1,8192}\.[A-Za-z0-9_-]{0,4096}/g
const boundedText = (value, max = 500) => typeof value === 'string' ? value.replace(JWT, '<redacted-jwt>').replace(/(?:Basic|Bearer|DPoP)\s+[A-Za-z0-9._~+/=-]{1,8192}/gi, '<redacted-credential>').replace(/[\r\n\u2028\u2029]+/g, ' ').slice(0, max) : null
const secretKey = /(?:token|secret|password|assertion|cookie|authorization|api.?key|private.?key|code.?verifier|client.?assertion)/i
const claimKey = /^(?:sub|act|aud|scope|client_id|iss|exp|iat|nbf|jti|agent_id|azp|sid|nonce)$/

// Deep copy only inert, bounded JSON. Signature-like fields and credential-bearing containers never cross the boundary.
function safeJson(value, key = '', depth = 0) {
  if (depth > 8 || value === undefined || typeof value === 'function' || typeof value === 'symbol') return undefined
  if (secretKey.test(key)) return '<redacted>'
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') return boundedText(value, 2000)
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => safeJson(item, '', depth + 1)).filter((item) => item !== undefined)
  if (typeof value === 'object') {
    const out = {}
    for (const [childKey, childValue] of Object.entries(value).slice(0, 100)) {
      if (childKey === '__proto__' || childKey === 'constructor' || childKey === 'prototype') continue
      const safe = safeJson(childValue, childKey, depth + 1)
      if (safe !== undefined) out[childKey] = secretKey.test(childKey) ? '<redacted>' : safe
    }
    return out
  }
  return undefined
}

function tokenHopId(label) {
  if (label === 'Sign in') return 'sign-in'
  if (label?.startsWith('Third-party exchange:')) return 'third-party-exchange'
  if (label === 'Exchange: concierge -> payouts') return 'exchange-payouts'
  return null
}

export function consoleTokens(captured, source) {
  return (Array.isArray(captured) ? captured : []).slice(0, 20).map((token, index) => {
    const claims = {}
    for (const [key, value] of Object.entries(token?.decoded ?? {})) {
      if (claimKey.test(key)) {
        const safe = safeJson(value, key)
        if (safe !== undefined) claims[key] = safe
      }
    }
    return {
      id: `captured-${index + 1}`,
      hopId: tokenHopId(token?.label),
      label: boundedText(token?.label || 'Captured token', 200) || 'Captured token',
      role: tokenHopId(token?.label) === 'sign-in' ? 'person' : tokenHopId(token?.label) === 'third-party-exchange' ? 'external-agent-domain' : tokenHopId(token?.label) === 'exchange-payouts' ? 'payouts-specialist' : 'captured',
      source,
      redacted: true,
      raw: null,
      claims,
      changed: (Array.isArray(token?.changed) ? token.changed : []).filter((key) => claimKey.test(key)).slice(0, 10),
    }
  })
}

const LOCAL_PRECHECK = 'This lab\'s own claim check refused the call before anything was sent to the gateway, so the gateway did nothing here.'
const LOCAL_BACKENDS = 'No door URL is set, so the lab answered from its local backends and nothing was sent to the gateway.'
const REASONS = {
  missing_act_sub: 'Privilege requires act.sub on this door; a person token cannot be used.',
  tool_not_allowed: 'Privilege refuses: the policy lists only this specialist\'s tools, and the requested tool is not one.',
  insufficient_scope: 'Privilege refuses: the token is not scoped for this specialist door (required aud meridian-payouts-rs).',
  unknown_issuer: 'Unknown issuer: no trusted-issuer row is registered for this token.',
  invalid_grant: 'The authorization server refused this exchange; the issuer, grant or subject token was not accepted.',
  invalid_actor_token_type: 'The actor_token_type access_token is refused; a third-party actor token must be JWT.',
  invalid_request: 'The token exchange request is not valid for this hop.',
  stale_run: 'A new sign-in started. Repeat the previous hops before using its downstream tokens.',
  no_person_token: 'Sign in first; this hop has no valid person token for the current run.',
  no_payouts_token: 'Exchange for payouts first; this hop has no valid specialist token for the current run.',
  door_unreachable: 'The door could not be reached, so no tool result was returned.',
}

// Console is a deliberately narrow projection, not a sanitized copy of an upstream
// body. Only this adapter writes strings or nested objects into the public feed.
function refusalReason(result) {
  const code = result?.refused?.error ?? result?.response?.error ?? result?.error
  if (code === 'invalid_request' && typeof result?.response?.error_description === 'string') {
    if (result.response.error_description.includes('access_token is refused')) return REASONS.invalid_actor_token_type
    if (result.response.error_description.includes('actor_token is required')) return 'The actor_token is required for a third-party exchange.'
  }
  if (typeof code === 'string' && REASONS[code]) return REASONS[code]
  if (result?.step === 'sign-in') return `Sign-in was refused (HTTP ${Number.isInteger(result.status) ? result.status : 'unknown'}).`
  if (result?.step === 'third-party-exchange' || result?.step === 'exchange-payouts') {
    return `The token exchange was refused (HTTP ${Number.isInteger(result.status) ? result.status : 'unknown'}).`
  }
  if (result?.step === 'mcp-payouts') return 'The lab or door refused this tool call.'
  return `The step returned HTTP ${Number.isInteger(result?.status) ? result.status : 'error'}.`
}

export function consoleOutcome(result) {
  if (result?.piFlow || result?.needsMore) return 'awaiting-input'
  const mcp = result?.step === 'mcp-payouts'
  if (result?.refused || result?.ok === false || (typeof result?.status === 'number' && result.status >= 400)) return 'refused'
  if (mcp && result?.gatewayTrace?.length) {
    const exchange = result.gatewayTrace[0]
    if (exchange?.trace?.response === null || exchange?.status === null) return 'unclear'
    if (exchange?.status === 200) {
      if (result.response?.error !== undefined || result.response?.result?.isError === true) return 'refused'
      if (exchange.trace?.source === 'real' && (!result.response || typeof result.response !== 'object' || result.response.result === undefined)) return 'unclear'
    }
  }
  return 'completed'
}

export function consoleReason(result) {
  const outcome = consoleOutcome(result)
  if (outcome === 'refused') return result?.step === 'mcp-payouts' && Array.isArray(result.gatewayTrace) && result.status === 200
    ? 'The door returned an error for this tool call.' : refusalReason(result)
  if (outcome === 'unclear') return result?.ok === false ? 'The call to the door did not complete.' : 'The door replied HTTP 200, but its response was not a readable JSON-RPC tool result.'
  return null
}

const safeDecision = (decision) => ({
  id: typeof decision?.id === 'string' ? decision.id.slice(0, 50) : 'unknown',
  label: typeof decision?.label === 'string' ? decision.label.slice(0, 120) : 'Gateway check',
  outcome: ['pass', 'fail', 'skipped', 'info'].includes(decision?.outcome) ? decision.outcome : 'info',
  basis: ['checked', 'inferred', 'observed'].includes(decision?.basis) ? decision.basis : 'observed',
})

function safeTrace(exchange) {
  return {
    step: exchange?.step ?? null,
    status: Number.isInteger(exchange?.status) ? exchange.status : null,
    trace: {
      source: exchange?.trace?.source === 'real' ? 'real' : 'mock',
      request: { method: 'POST' },
      response: exchange?.trace?.response === null ? null : { status: Number.isInteger(exchange?.trace?.response?.status) ? exchange.trace.response.status : exchange?.status ?? null },
      decisions: Array.isArray(exchange?.trace?.decisions) ? exchange.trace.decisions.slice(0, 20).map(safeDecision) : [],
    },
  }
}

// Every trace/hop field is selected explicitly. Even a hostile or malformed
// upstream response cannot introduce pi.flow state, free text or a secret.
export function consoleDetail(result) {
  const detail = {}
  if (Number.isInteger(result?.status)) detail.status = result.status
  if (result?.decision) detail.decision = {
    matched: result.decision.matched === true,
    specialist: ['meridian-payouts', 'meridian-payments'].includes(result.decision.specialist) ? result.decision.specialist : null,
    tool: ['query_account_payouts', 'take_guest_payment'].includes(result.decision.tool) ? result.decision.tool : null,
  }
  if (result?.refused) detail.refused = {
    status: Number.isInteger(result.refused.status) ? result.refused.status : null,
    error: typeof result.refused.error === 'string' && /^[a-z][a-z0-9_]{0,60}$/.test(result.refused.error) ? result.refused.error : 'refused',
  }
  if (result?.result) detail.result = {
    status: Number.isInteger(result.result.status) ? result.result.status : null,
    rows: Array.isArray(result.result.payouts) ? result.result.payouts.length : 0,
  }
  if (Array.isArray(result?.gatewayTrace)) detail.gatewayTrace = result.gatewayTrace.slice(0, 10).map(safeTrace)
  if (result?.step === 'mcp-payouts') {
    detail.gatewayContacted = Array.isArray(result.gatewayTrace) && result.gatewayTrace.length > 0
    detail.resultSource = detail.gatewayContacted ? 'gateway' : result.refused ? 'lab-pre-check' : 'local-backends'
    if (!detail.gatewayContacted) detail.note = result.refused ? LOCAL_PRECHECK : LOCAL_BACKENDS
  }
  return detail
}

export function buildConsoleData({ source, workspaceId, steps, runs }) {
  const latest = new Map()
  const trace = []
  const outcomes = new Map()
  const tokenRuns = new Map()
  const journal = (Array.isArray(runs) ? runs : runs?.entries ?? []).filter((run) => run && run.source === source && (!run.workspaceId || run.workspaceId === workspaceId) && stepById(run.stepId) && run.result && typeof run.result === 'object')
  const currentRun = journal
  const runId = runs?.runId ?? currentRun[0]?.runId ?? null
  const truncated = runs?.truncated === true
  // Capture snapshots belong to this exact execution, never a label lookup in a shared ledger.
  for (const run of currentRun) {
    const successfulSignIn = run.stepId === 'sign-in' && run.result.response?.access_token
    const currentSignIn = latest.get('sign-in')
    if (successfulSignIn || (run.stepId === 'sign-in' && !currentSignIn?.result.response?.access_token)) latest.set('sign-in', run)
    if (run.stepId !== 'sign-in') latest.set(run.stepId, run)
    // Atomic captures keep a new sign-in from mixing this hop journal with old tokens.
    for (const token of Array.isArray(run.newTokens) ? run.newTokens : []) {
      const hopId = tokenHopId(token?.label)
      if (token && typeof token === 'object' && hopId) tokenRuns.set(hopId, { runId: run.id, ...token })
    }
    const outcome = consoleOutcome(run.result)
    const detail = consoleDetail(run.result)
    const reason = consoleReason(run.result)
    outcomes.set(run.id, { outcome, detail, reason })
    trace.push({
      id: run.id,
      at: run.at,
      hopId: run.stepId,
      status: outcome,
      detail,
      ...(reason ? { reason } : {}),
    })
  }
  const hops = steps.map((step) => {
    const run = latest.get(step.id)
    const current = run ? outcomes.get(run.id) : null
    return {
      id: step.id,
      n: step.n,
      title: step.title,
      actors: [...step.actors],
      status: current?.outcome ?? 'not-run',
      outcome: step.id === 'concierge-decides' && run?.result.decision?.matched === false ? 'no-specialist' : current?.outcome,
      reason: current?.reason ?? null,
      ...(current?.detail ? { detail: current.detail } : {}),
    }
  })
  const tokens = consoleTokens([...tokenRuns.values()], source)
  return {
    source,
    workspaceId,
    runId,
    truncated,
    hops,
    promptCategories: consolePromptCategories(source),
    tokens,
    tokenMessage: tokens.length ? 'Raw token material is redacted in Console; the existing Details view retains its educational token display.' : 'No tokens have been captured in this mode yet.',
    trace,
  }
}

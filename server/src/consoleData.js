// ConsoleViews data adapter: project this run's actual step replies and captured tokens.
// Nothing runs here. Raw tokens and request credentials are deliberately redacted for Console;
// the existing Details token display keeps its educational raw-token behavior.
import { stepById } from './flow/steps.js'
import { consolePromptCategories } from './consoleActions.js'
import { doorReplyOutcome } from './runLog.js'

export const PROMPT_CATEGORIES = consolePromptCategories('mock').filter((category) => category.id === 'concierge-intents')

export const REFUSAL_PROMPTS = consolePromptCategories('mock')[1].prompts

const JWT = /eyJ[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{1,8192}\.[A-Za-z0-9_-]{0,4096}/g
const boundedText = (value, max = 500) => typeof value === 'string' ? value.replace(JWT, '<redacted-jwt>').replace(/(?:Basic|Bearer|DPoP)\s+[A-Za-z0-9._~+/=-]{1,8192}/gi, '<redacted-credential>').replace(/[\r\n\u2028\u2029]+/g, ' ').slice(0, max) : null
const claimKey = /^(?:sub|act|aud|scope|client_id|iss|exp|iat|nbf|agent_id)$/

// A typed allow-list, not a deep copy. Values and keys which happen to contain
// credentials or secrets never get a chance to cross this token boundary.
function claimString(value, max = 200) {
  return typeof value === 'string' ? value.slice(0, max) : undefined
}
function issuerClaim(value) {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? `${url.origin}${url.pathname}`.slice(0, 200) : undefined
  } catch { return undefined }
}
function claimValue(key, value) {
  if (key === 'aud') {
    const audiences = (Array.isArray(value) ? value : [value]).map((item) => claimString(item)).filter((item) => item !== undefined).slice(0, 20)
    if (!audiences.length) return undefined
    return Array.isArray(value) ? audiences : audiences[0]
  }
  if (key === 'sub' || key === 'client_id' || key === 'agent_id' || key === 'scope') return claimString(value, key === 'scope' ? 500 : 200)
  if (key === 'iss') return issuerClaim(value)
  if (['exp', 'iat', 'nbf'].includes(key)) return typeof value === 'number' && Number.isFinite(value) ? value : undefined
  if (key === 'act' && value && typeof value === 'object' && !Array.isArray(value)) {
    const actor = {}
    for (const name of ['sub', 'client_id']) {
      const item = name === 'sub' && value.sub === null ? null : claimString(value[name])
      if (item !== undefined) actor[name] = item
    }
    return Object.keys(actor).length ? actor : undefined
  }
  return undefined
}

function tokenHopId(label) {
  if (label === 'Sign in') return 'sign-in'
  if (label?.startsWith('Third-party exchange:')) return 'third-party-exchange'
  if (label === 'Exchange: concierge -> payouts') return 'exchange-payouts'
  return null
}

function safeClaims(decoded) {
  const claims = {}
  for (const [key, value] of Object.entries(decoded ?? {}).slice(0, 20)) {
    if (claimKey.test(key)) {
      const safe = claimValue(key, value)
      if (safe !== undefined) claims[key] = safe
    }
  }
  return claims
}

export function consoleTokens(captured, source) {
  return (Array.isArray(captured) ? captured : []).slice(0, 20).map((token, index) => {
    const claims = safeClaims(token?.decoded)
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
const LOCAL_GUARD = 'The lab stopped this call before contacting a door: its required token is missing or belongs to an earlier run.'
const LOCAL_BACKENDS = 'No door URL is set, so the lab answered from its local backends and nothing was sent to the gateway.'
const EXPERIMENT_UNKNOWN = 'The hop was not executed: this Mock experiment and its retained token belong only to the default workspace.'
const REASONS = {
  missing_act_sub: 'This lab\'s claim check refuses a person token here: the selected door requires act.sub.',
  tool_not_allowed: 'This lab\'s claim check refuses the requested tool: it is not in the selected specialist policy.',
  insufficient_scope: 'This lab\'s claim check refuses the token: its scope is not valid for the selected specialist door.',
  not_scoped_for_specialist: 'This lab\'s claim check refuses the token: it was issued to a different client for this door.',
  door_missing_act_sub: 'The door requires act.sub; a person token cannot be used for this tool call.',
  door_tool_not_allowed: 'The door refused the requested tool because it is not in this specialist\'s policy.',
  door_insufficient_scope: 'The door refused the token because its scope is not valid for this specialist door.',
  door_not_scoped_for_specialist: 'The door refused the token because it was issued to a different client for this door.',
  unknown_issuer: 'Unknown issuer: no trusted-issuer row is registered for this token.',
  invalid_grant: 'The authorization server refused this exchange; the issuer, grant or subject token was not accepted.',
  invalid_actor_token_type: 'The actor_token_type access_token is refused; a third-party actor token must be JWT.',
  stale_run: 'A new sign-in started. Repeat the previous hops before using its downstream tokens.',
  no_person_token: 'Sign in first; this hop has no valid person token for the current run.',
  no_payouts_token: 'Exchange for payouts first; this hop has no valid specialist token for the current run.',
  door_unreachable: 'The door could not be reached, so no tool result was returned.',
}

// Console is a deliberately narrow projection, not a sanitized copy of an upstream
// body. Only this adapter writes strings or nested objects into the public feed.
function isLocalGuard(result) {
  return ['stale_run', 'no_payouts_token'].includes(result?.response?.error ?? result?.error)
}

function refusalReason(result) {
  const code = result?.refused?.error ?? result?.response?.error ?? result?.error
  if (code === 'invalid_request' && typeof result?.response?.error_description === 'string') {
    if (result.step === 'third-party-exchange' && (result.variant === 'actor-token-type-access' || /must be .*jwt|access_token is refused/i.test(result.response.error_description))) return REASONS.invalid_actor_token_type
    if (result.step === 'third-party-exchange' && result.variant === 'unknown-iss') return 'The authorization server refused this exchange: its issuer is not registered as a trusted issuer.'
    if (result.response.error_description.includes('actor_token is required')) return 'The actor_token is required for a third-party exchange.'
    if (result.response.error_description.includes('Trusted Issuer')) return REASONS.unknown_issuer
    if (result.variant === 'unknown-iss') return REASONS.invalid_grant
  }
  if (typeof code === 'string' && REASONS[result?.refused && result.gatewayTrace?.length ? `door_${code}` : code]) return REASONS[result?.refused && result.gatewayTrace?.length ? `door_${code}` : code]
  if (result?.step === 'sign-in') return `Sign-in was refused (HTTP ${Number.isInteger(result.status) ? result.status : 'unknown'}).`
  if (result?.step === 'third-party-exchange' || result?.step === 'exchange-payouts') {
    return `The token exchange was refused (HTTP ${Number.isInteger(result.status) ? result.status : 'unknown'}).`
  }
  if (result?.step === 'mcp-payouts') return 'The lab or door refused this tool call.'
  return `The step returned HTTP ${Number.isInteger(result?.status) ? result.status : 'error'}.`
}

const acceptedExperiment = (result) => ['no-actor-token', 'skip-concierge'].includes(result?.variant)
  && result.step === (result.variant === 'no-actor-token' ? 'third-party-exchange' : 'exchange-payouts')
  && result.variantOutcome === 'accepted' && Number.isInteger(result.status) && result.status >= 200 && result.status < 300
export function consoleOutcome(result) {
  if (result?.piFlow || result?.needsMore) return 'awaiting-input'
  if (acceptedExperiment(result)) return 'completed'
  // A named Real variant can be answered with an OAuth/server failure that the
  // upstream adapter explicitly could not establish as a refusal. Never replace
  // that measured outcome with a generic HTTP status inference.
  // The local-backend variant reply explicitly could not test the live door.
  if (result?.step === 'mcp-payouts' && result.variantOutcome === 'unknown') return 'unclear'
  if (['third-party-exchange', 'exchange-payouts'].includes(result?.step) && result.variantOutcome === 'unknown') return 'unclear'
  // Mode changes deliberately null the credential while retaining this reply.
  // Without its token, the old sign-in is not a valid current generation.
  if (result?.step === 'sign-in' && result.ok === true && result.status === 200 && !result.response?.access_token) return 'unclear'
  if (result?.step === 'mcp-payouts' && (result.trace?.source === 'real' || result.gatewayTrace?.[0]?.trace?.source === 'real')) {
    const exchange = result.gatewayTrace[0]
    if (!exchange || exchange.trace?.response === null || exchange?.status === null || typeof exchange?.status !== 'number') return 'unclear'
    return { allowed: 'completed', refused: 'refused', info: 'unclear' }[doorReplyOutcome(exchange.status, result.response)]
  }
  if (upstreamFailure(result.status)) return 'unclear'
  if (result?.variant && (result.variantOutcome === 'unknown' || result.response?.error === 'experiment_workspace_unsupported' || result.response?.error === 'superseded_experiment')) return 'unclear'
  if (result?.response?.error === 'experiment_workspace_unsupported' || result?.response?.error === 'superseded_experiment') return 'unclear'
  if (result?.step === 'third-party-exchange' && result?.variant === 'unknown-iss') return 'refused'
  if (result?.step === 'mcp-payouts' && result?.response?.error === 'door_unreachable') return 'unclear'
  if (result?.refused || result?.ok === false || (typeof result?.status === 'number' && result.status >= 400)) return 'refused'
  return 'completed'
}

export function consoleReason(result) {
  const outcome = consoleOutcome(result)
  if (acceptedExperiment(result)) {
    const actorName = result.variant === 'no-actor-token' ? 'Accepted actor-less exchange' : 'Skipped concierge delegation'
    if (result.actClaimPresent === false) return `${actorName}: ${result.step === 'third-party-exchange' ? 'The exchange was accepted as expected and the returned token has no act claim. No agent identity is recorded in this token; a consumer that needs one must require act.sub. Nothing was sent to a door. The normal captured chain is unchanged.' : 'The exchange was accepted and issued an actor-less token as expected. The one-shot normal Send of Step 6 uses it for the next door check; the ordinary chain is unchanged.'}`
    if (result.actClaimPresent === true) return `${actorName}: the exchange was accepted, but the returned token unexpectedly contains act. Inspect its claims; nothing was sent to a door, and no permit or refusal was established.`
    return `${actorName}: the exchange was accepted, but its returned claims could not be decoded. Act absence is not established; nothing was sent to a door.`
  }
  if (result?.response?.error === 'experiment_workspace_unsupported') return EXPERIMENT_UNKNOWN
  if (result?.response?.error === 'superseded_experiment') return 'Another exchange or Start over replaced this experiment; this result is not current run evidence. No permit or refusal was established.'
  if (result?.step === 'mcp-payouts' && result?.variant === 'skip-concierge' && result?.variantOutcome === 'unknown' && result?.result && !result.gatewayTrace?.length && !result.refused) return `The local backend returned ${Array.isArray(result.result.payouts) ? result.result.payouts.length : 0} result rows for the actor-less token. Nothing was sent to a door, so no Privilege permit or refusal was established.`
  if (result?.step === 'mcp-payouts' && result?.variantOutcome === 'unknown' && result?.variantChecker === 'lab') return boundedText(result.outcome)
  if (['third-party-exchange', 'exchange-payouts'].includes(result?.step) && result.variantOutcome === 'unknown' && typeof result.outcome === 'string' && /could not test/i.test(result.outcome)) return boundedText(result.outcome)
  if (result?.variantOutcome === 'unknown') return 'This experiment could not be tested from the current run state. No upstream permit or refusal was reported.'
  if (outcome === 'refused') {
    if (isLocalGuard(result)) return LOCAL_GUARD
    const exchange = result?.step === 'mcp-payouts' && result.gatewayTrace?.[0]
    if (exchange?.trace?.source === 'real') return exchange.status === 200 ? 'The door returned an error for this tool call.' : 'The door refused this tool call.'
    if (result?.step === 'mcp-payouts' && result.variantOutcome === 'refused') return boundedText(result.outcome ?? refusalReason(result))
    if (result?.step === 'mcp-payouts' && result.variantChecker === 'lab' && typeof result.outcome === 'string') return boundedText(result.outcome)
    return refusalReason(result)
  }
  if (outcome === 'completed' && typeof result?.outcome === 'string') return boundedText(result.outcome)
  if (outcome === 'unclear') {
    if (result?.step === 'mcp-payouts' && result.variantOutcome === 'unknown' && result.variantChecker === 'lab' && typeof result.outcome === 'string') return boundedText(result.outcome)
    if (result?.step === 'mcp-payouts' && result.variantOutcome === 'unknown' && !result.gatewayTrace) return 'The lab answered from its local backends; nothing was sent to the gateway, so the skip-concierge door result is unclear.'
    if (['third-party-exchange', 'exchange-payouts'].includes(result?.step) && result.variantOutcome === 'unknown') return 'Could not establish whether this exchange was refused; no acceptance or refusal was reported.'
    if (result?.gatewayTrace?.[0] && (result.gatewayTrace[0].trace?.response === null || typeof result.gatewayTrace[0].status !== 'number')) return 'The call to the door did not complete, so there is no reply to show.'
    if (upstreamFailure(result.status) || upstreamFailure(result.gatewayTrace?.[0]?.status)) {
      if (result?.step === 'mcp-payouts') return `The door was unavailable or busy (HTTP ${Number.isInteger(result.gatewayTrace?.[0]?.status) ? result.gatewayTrace[0].status : result.status}). No permit or refusal was reported.`
      return `${result?.step === 'sign-in' ? 'Sign-in' : 'The upstream token exchange'} failed (HTTP ${Number.isInteger(result.status) ? result.status : 'unknown'}); this was not a reported refusal.`
    }
    if (result?.step === 'mcp-payouts' && Number.isInteger(result.gatewayTrace?.[0]?.status)) return boundedText(result.variantOutcome === 'unknown' && typeof result.outcome === 'string' ? result.outcome : `The door returned HTTP ${result.gatewayTrace[0].status}; no permit or refusal was reported.`)
    if (result?.step === 'mcp-payouts') return 'The door reply was not a readable, successful JSON-RPC tool result.'
  }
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
  if (['unknown-iss', 'actor-token-type-access', 'no-actor-token', 'skip-concierge', 'other-specialist-tool', 'wrong-door'].includes(result?.variant) && ['accepted', 'allowed', 'refused', 'unknown'].includes(result.variantOutcome)) {
    // Returned experiment claims are evidence, not a capture of the normal
    // chain. Reuse the token allow-list and never project the raw response.
    detail.variant = result.variant
    detail.variantOutcome = result.variantOutcome
    if (['lab', 'gateway'].includes(result.variantChecker)) detail.variantChecker = result.variantChecker
    if (['claim', 'policy'].includes(result.variantCheck)) detail.variantCheck = result.variantCheck
    detail.actClaimPresent = typeof result.actClaimPresent === 'boolean' ? result.actClaimPresent : null
    if (result.variantClaims && typeof result.variantClaims === 'object' && !Array.isArray(result.variantClaims)) detail.variantClaims = safeClaims(result.variantClaims)
    if (typeof result.outcome === 'string') detail.note = boundedText(result.outcome)
  }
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
  if (['no-actor-token', 'skip-concierge'].includes(result?.variant) && ['third-party-exchange', 'exchange-payouts'].includes(result.step)) {
    // Only this experiment's decoded, allow-listed claims; never its raw token.
    detail.experiment = {
      id: result.variant,
      exchangeAccepted: result.variantOutcome === 'accepted',
      actClaimPresent: typeof result.actClaimPresent === 'boolean' ? result.actClaimPresent : null,
      claims: consoleTokens([{ label: result.step === 'exchange-payouts' ? 'Exchange: concierge -> payouts' : 'Third-party exchange: experiment', decoded: result.variantClaims }], 'mock')[0].claims,
    }
  }
  if (result?.step === 'mcp-payouts') {
    const exchange = Array.isArray(result.gatewayTrace) ? result.gatewayTrace[0] : null
    detail.gatewayContacted = Boolean(exchange && typeof exchange.status === 'number' && exchange.trace?.response !== null)
    detail.resultSource = detail.gatewayContacted ? 'gateway' : result.refused ? 'lab-pre-check' : isLocalGuard(result) ? 'lab-guard' : exchange ? 'door-unreachable' : result.result ? 'local-backends' : 'lab-guard'
    if (!detail.gatewayContacted && detail.resultSource === 'lab-pre-check' && result.variantOutcome === 'unknown') detail.note = boundedText(result.outcome ?? result.traceNote) ?? 'The lab could not evaluate its local check; nothing was sent to the gateway.'
    else if (!detail.gatewayContacted) detail.note = { 'lab-pre-check': LOCAL_PRECHECK, 'lab-guard': LOCAL_GUARD, 'door-unreachable': REASONS.door_unreachable, 'local-backends': LOCAL_BACKENDS }[detail.resultSource]
  }
  return detail
}

const upstreamFailure = (status) => Number.isInteger(status) && (status === 408 || status === 429 || status >= 500)

const statusReply = (result) => Number.isInteger(result.status) && result.status >= 100 && result.status <= 599 ? { status: result.status } : {}

// Public descriptions of the exchange the lab really makes, reconstructed from a fixed
// allowlist. Neither the Console wrapper action nor the gateway trace is an unguarded
// request/response source; upstream URLs, credentials and prose stay out of this path.
const exchangeShape = (specialist, source) => ({
  method: 'POST',
  grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
  subject_token_type: specialist ? 'urn:ietf:params:oauth:token-type:access_token' : 'urn:ietf:params:oauth:token-type:jwt',
  subject_token: '<redacted>',
  // Mock's specialist exchange is person -> resource without an external actor.
  ...(specialist && source === 'mock' ? {} : { actor_token_type: 'urn:ietf:params:oauth:token-type:jwt', actor_token: '<redacted>' }),
  ...(source === 'mock' ? { audience: specialist ? 'meridian-payouts-rs' : 'meridian-concierge' } : {}),
  scope: specialist ? 'mp:payouts' : 'mp:concierge',
})

function safeArguments(value, tool) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return tool === 'query_account_payouts' ? { pageSize: 5 } : {}
  if (tool === 'take_guest_payment') return typeof value.amount === 'number' && Number.isFinite(value.amount) ? { amount: value.amount, currency: 'USD' } : {}
  const size = typeof value.pageSize === 'number' && Number.isInteger(value.pageSize) && value.pageSize >= 1 && value.pageSize <= 20 ? value.pageSize : 5
  return { pageSize: size }
}

function consoleRequest(stepId, source, result, overrides = {}) {
  if (stepId === 'sign-in') return source === 'mock'
    ? { method: 'POST', grant_type: 'password', redacted: true }
    : result.piFlow
      ? { method: 'GET', purpose: 'Open pi.flow sign-in' }
      : Object.hasOwn(result, 'response') && result.step !== 'sign-in'
        // The terminal signInSubmit route owns the code exchange. Its reply
        // has no runStep tag, whether exchangeCode accepted or refused it.
        ? { method: 'POST', grant_type: 'authorization_code', flow: 'pi.flow', redacted: true }
        : { method: 'POST', purpose: 'pi.flow interaction; authorization-code exchange not reached', redacted: true }
  if (stepId === 'external-agent') return { method: 'LOCAL', purpose: 'Platform-signed external agent tokens' }
  if (stepId === 'third-party-exchange') {
    const request = exchangeShape(false, source)
    // Named variants are built server-side; project their actual actor fields,
    // never the browser body's placeholders or a token value.
    if (result.variant === 'no-actor-token' || (source === 'real' && overrides.refusal === 'no-actor-token')) {
      delete request.actor_token
      delete request.actor_token_type
    } else if (result.variant === 'actor-token-type-access' || (source === 'real' && overrides.refusal === 'actor-token-type-access')) {
      request.actor_token_type = 'urn:ietf:params:oauth:token-type:access_token'
    } else if (overrides.request?.body) {
      const body = overrides.request.body
      const tokenTypes = ['urn:ietf:params:oauth:token-type:access_token', 'urn:ietf:params:oauth:token-type:jwt']
      if (tokenTypes.includes(body.subject_token_type)) request.subject_token_type = body.subject_token_type
      if (Object.hasOwn(body, 'subject_token')) request.subject_token = typeof body.subject_token === 'string' ? '<redacted>' : null
      if (body.actor_token_type === undefined) delete request.actor_token_type
      else if (tokenTypes.includes(body.actor_token_type)) request.actor_token_type = body.actor_token_type
      if (body.actor_token === undefined) delete request.actor_token
      else request.actor_token = typeof body.actor_token === 'string' ? '<redacted>' : null
      if (['meridian-concierge', 'meridian-payouts'].includes(body.audience)) request.audience = body.audience
    }
    return request
  }
  if (stepId === 'exchange-payouts') {
    const request = exchangeShape(true, source)
    if (result.variant === 'skip-concierge' || (source === 'real' && result.actorTokenPresent !== true)) {
      delete request.actor_token
      delete request.actor_token_type
    }
    return request
  }
  if (stepId === 'concierge-decides') {
    const intent = overrides.intent
    return { method: 'LOCAL', purpose: 'Deterministic concierge routing', intent: ['Show my recent payouts', 'Check my account balance', 'Take a guest payment', 'Where is my booking?'].includes(intent) ? intent : 'Show my recent payouts' }
  }
  if (stepId === 'mcp-payouts') {
    const tool = result?.request?.body?.tool && ['query_account_payouts', 'take_guest_payment'].includes(result.request.body.tool) ? result.request.body.tool : overrides.body?.tool && ['query_account_payouts', 'take_guest_payment'].includes(overrides.body.tool) ? overrides.body.tool : ['query_account_payouts', 'take_guest_payment'].includes(overrides.tool) ? overrides.tool : result?.decision?.tool && ['query_account_payouts', 'take_guest_payment'].includes(result.decision.tool) ? result.decision.tool : 'query_account_payouts'
    const args = result?.request?.body?.arguments && typeof result.request.body.arguments === 'object' && !Array.isArray(result.request.body.arguments)
    ? safeArguments(result.request.body.arguments, tool)
    : tool === 'take_guest_payment' && overrides.body?.arguments && typeof overrides.body.arguments === 'object' && !Array.isArray(overrides.body.arguments)
      ? safeArguments(overrides.body.arguments, tool)
      : safeArguments(overrides.arguments, tool)
    const requestedDoor = result?.request?.body?.door ?? overrides.body?.door
    const door = result?.variant === 'wrong-door' || (source === 'real' && requestedDoor === 'meridian-payments') ? 'meridian-payments' : 'meridian-payouts'
    return { method: 'POST', door, tool, arguments: args }
  }
  return null
}

export function buildConsoleData({ source, workspaceId, steps, runs }) {
  const latest = new Map()
  const trace = []
  const outcomes = new Map()
  const tokenRuns = new Map()
  const tokenOwners = new Map()
  const currentRun = (Array.isArray(runs) ? runs : runs?.entries ?? []).filter((run) => run && run.source === source && (!run.workspaceId || run.workspaceId === workspaceId) && stepById(run.stepId) && run.result && typeof run.result === 'object')
  // recordStep owns the generation boundary. Do not manufacture one from an
  // old reply: a mode-invalidated sign-in and a fresh empty group are both explicit.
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
      if (token && typeof token === 'object' && hopId) {
        tokenRuns.set(run.id, [...(tokenRuns.get(run.id) || []), token])
        tokenOwners.set(hopId, run.id)
      }
    }
    const outcome = consoleOutcome(run.result)
    const detail = consoleDetail(run.result)
    const request = consoleRequest(run.stepId, source, run.result, run.overrides)
    let reply = statusReply(run.result)
    if (run.result.step === 'mcp-payouts') {
      const gateway = run.result.gatewayTrace?.[0]
      const status = detail.gatewayContacted ? gateway?.status : source === 'mock' ? run.result.refused?.status ?? run.result.result?.status : null
      reply = Number.isInteger(status) ? { status } : {}
    }
    if (run.stepId === 'concierge-decides') reply = {}
    if (request) detail.request = request
    if (run.stepId === 'external-agent' && source === 'real') detail.renewsChain = run.result.renewsChain === true
    if (Object.keys(reply).length) detail.response = { ...reply, ...(run.stepId === 'external-agent' && source === 'real' ? { renewedGeneration: run.result.renewsChain === true } : {}) }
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
  const captured = [...tokenOwners.values()].map((id) => tokenRuns.get(id).at(-1))
  const tokens = consoleTokens(captured, source)
  const executions = new Map()
  for (const entry of trace) {
    // This token belongs to this exact journal execution, not whichever later
    // token happens to occupy the active slot for the same hop.
    const exact = consoleTokens((tokenRuns.get(entry.id) || []).slice(0, 20), source).map((token) => ({ ...token, id: `${entry.id}-${token.hopId}` }))
    executions.set(entry.id, exact)
    entry.tokens = exact
  }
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

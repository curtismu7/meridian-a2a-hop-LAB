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

export function consoleReason(result) {
  if (result?.refused) return boundedText(result.refused.reason || result.refused.error_description || result.refused.error?.message || result.refused.error) || 'The step refused the request.'
  if (result?.step === 'mcp-payouts' && typeof result.status === 'number') {
    const exchange = Array.isArray(result.gatewayTrace) ? result.gatewayTrace[0] : null
    if (exchange && (result.response?.error || result.response?.result?.isError === true)) return boundedText(result.response?.error?.message || result.response?.error || 'The door reported a tool error.')
    if (exchange?.status === 401 || exchange?.status === 403) return boundedText(result.response?.error_description || result.response?.error?.message || result.response?.error) || `The door refused with HTTP ${exchange.status}.`
  }
  if (result?.ok === false || (typeof result?.status === 'number' && result.status >= 400)) {
    return boundedText(result.response?.error_description || result.response?.error?.message || result.response?.error || result.error) || `The step returned HTTP ${result.status ?? 'error'}.`
  }
  return null
}

export function buildConsoleData({ source, workspaceId, steps, runs }) {
  const latest = new Map()
  const trace = []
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
    trace.push({
      id: run.id,
      at: run.at,
      hopId: run.stepId,
      status: consoleReason(run.result) ? 'refused' : (run.result.piFlow || run.result.needsMore) ? 'awaiting-input' : 'completed',
      detail: safeJson(run.result) ?? {},
    })
  }
  const hops = steps.map((step) => {
    const run = latest.get(step.id)
    const reason = run ? consoleReason(run.result) : null
    return {
      id: step.id,
      n: step.n,
      title: step.title,
      actors: [...step.actors],
      status: run ? reason ? 'refused' : (run.result.piFlow || run.result.needsMore) ? 'awaiting-input' : 'completed' : 'not-run',
      outcome: step.id === 'concierge-decides' && run?.result.decision?.matched === false ? 'no-specialist' : undefined,
      reason,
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

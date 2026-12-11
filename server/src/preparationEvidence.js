import { enrichHop } from './vendor/hopDetail.mjs'
import catalog from './vendor/hop-catalog.json' with { type: 'json' }
import { safeClaims } from './tokenClaims.js'

// Lab-owned adapter: the redacted Console journal to the published demo-hop/1 views.
// This module is server-owned so the recording scrubber and the web bundle use the
// same pure projection without the production image needing frontend source.
const OUTCOMES = new Set(['completed', 'refused', 'unclear', 'awaiting-input'])
const KINDS = { 'sign-in': 'sign-in', 'external-agent': 'live-actor-token', 'third-party-exchange': 'actor-token', 'concierge-decides': 'llm-plan', 'exchange-payouts': 'token-exchange', 'mcp-payouts': 'tool-dispatched' }
// Same domain actors as the supported Console graph. Arbitrary lane labels are
// part of demo-hop/1; unlike the earlier routing-only projection this records
// the actual specialist-to-door call rather than inventing a Page actor.
// Evidence uses the supplied graph's IDs: the graph, lane colours and generic
// Details can join these records without a browser-only display-name translation.
const ACTORS = { 'sign-in': ['jordan', 'as'], 'external-agent': ['external', 'as'], 'third-party-exchange': ['external', 'as'], 'concierge-decides': ['external', 'concierge'], 'exchange-payouts': ['concierge', 'as'], 'mcp-payouts': ['payouts-mcp', 'payouts-door'] }
const ACTOR_NAMES = { jordan: { label: 'Jordan Ellis', article: '' }, external: { label: 'Northbridge Agents', article: '' }, as: { label: 'Northbridge identity issuer', article: '' }, concierge: { label: 'PingAir concierge', article: '' }, 'payouts-mcp': { label: 'PingAir payouts specialist', article: '' }, 'payments-mcp': { label: 'PingAir payments specialist', article: '' }, 'payouts-door': { label: 'Privilege door', article: '' } }
const SOURCE_LABELS = { gateway: 'Privilege door', 'lab-pre-check': 'This lab, before gateway contact', 'lab-guard': 'This lab guard, before any door call', 'door-unreachable': 'No responder: the door was unreachable', 'local-backends': 'This lab local backend; no gateway call' }
// The raw compact JWT is withheld. Preserve that fact rather than presenting a
// null header or inventing an algorithm that the redacted evidence did not show.
const redactedHeader = { alg: 'withheld', typ: 'redacted-token-evidence', status: 'Header withheld with the redacted token; no signing algorithm is reported.' }
const decodedToken = (token) => ({ raw: null, redacted: true, header: { ...redactedHeader }, payload: safeClaims(token.claims) })
const text = (value, max = 500) => typeof value === 'string' ? value.slice(0, max) : null
const int = (value) => Number.isInteger(value) && value >= 100 && value <= 599 ? value : null

// Prerequisites belong to the whole fixed-preset action, not to a different preset that ends at this hop.
const locale = (data, hopId) => {
  const staticHop = (Array.isArray(data?.hops) ? data.hops : []).find((hop) => hop?.id === hopId)
  return { title: text(staticHop?.title || hopId, 160) || hopId, ...((ACTORS[hopId] || ['lab', 'lab'])) }
}
function stageOf(decision) {
  return { name: text(decision?.label, 120) || 'Gateway check', result: decision?.outcome === 'pass' ? 'pass' : decision?.outcome === 'fail' ? 'fail' : 'skip', basis: ['checked', 'inferred', 'observed'].includes(decision?.basis) ? decision.basis : 'observed' }
}
function safeResponse(entry, recorded = false) {
  const d = entry?.detail || {}
  const body = { outcome: OUTCOMES.has(entry?.status) ? entry.status : 'unclear' }
  if (entry.reason) body.reason = text(entry.reason)
  if (d.decision) body.router = { matched: d.decision.matched === true, specialist: text(d.decision.specialist, 80), tool: text(d.decision.tool, 100) }
  if (d.experiment && ['no-actor-token', 'skip-concierge'].includes(d.experiment.id)) {
    const claims = Object.fromEntries(['sub', 'act', 'aud', 'scope', 'client_id', 'iss', 'exp', 'iat', 'nbf', 'agent_id'].filter((key) => d.experiment.claims?.[key] !== undefined).map((key) => [key, d.experiment.claims[key]]))
    body.experiment = { id: d.experiment.id, exchangeAccepted: d.experiment.exchangeAccepted === true, actClaimPresent: typeof d.experiment.actClaimPresent === 'boolean' ? d.experiment.actClaimPresent : null, claims }
  }
  if (d.result) body.result = { status: int(d.result.status), rows: Number.isInteger(d.result.rows) ? Math.max(0, d.result.rows) : 0 }
  if (entry.hopId === 'mcp-payouts') {
    body.gatewayContacted = d.gatewayContacted === true
    body.resultSource = SOURCE_LABELS[d.resultSource] ? d.resultSource : 'lab-guard'
    body.checks = (Array.isArray(d.gatewayTrace) ? d.gatewayTrace : []).slice(0, 10).flatMap((exchange) => (Array.isArray(exchange?.trace?.decisions) ? exchange.trace.decisions : []).slice(0, 20).map((decision) => ({ label: text(decision?.label, 120) || 'Gateway check', outcome: ['pass', 'fail', 'skipped', 'info'].includes(decision?.outcome) ? decision.outcome : 'info', basis: stageOf(decision).basis })))
  }
  // Project the received status from the entry, not the lab's outer HTTP status.
  // Token claims sit in the real body beside the redacted token field, never raw.
  const response = { ...(int(d.response?.status) ? { status: d.response.status } : {}), body }
  if (d.renewsChain === true) body.renewedGeneration = true
  if (['unknown-iss', 'actor-token-type-access', 'no-actor-token', 'skip-concierge', 'other-specialist-tool', 'wrong-door'].includes(d.variant)) {
    body.variant = d.variant
    if (['accepted', 'allowed', 'refused', 'unknown'].includes(d.variantOutcome)) body.variantOutcome = d.variantOutcome
    if (['lab', 'gateway'].includes(d.variantChecker)) body.variantChecker = d.variantChecker
    if (['claim', 'policy'].includes(d.variantCheck)) body.variantCheck = d.variantCheck
    if (d.variantClaims && typeof d.variantClaims === 'object' && !Array.isArray(d.variantClaims)) body.claims = Object.fromEntries(Object.entries(d.variantClaims).slice(0, 20).map(([key, value]) => {
      if (['sub', 'client_id', 'agent_id'].includes(key)) return [key, text(value, 200)]
      if (key === 'scope') return [key, text(value)]
      if (key === 'iss') return [key, text(value)]
      if (key === 'aud') return [key, (Array.isArray(value) ? value : [value]).slice(0, 20).map((item) => text(item, 200)).filter(Boolean)]
      if (['exp', 'iat', 'nbf'].includes(key)) return [key, typeof value === 'number' && Number.isFinite(value) ? value : null]
      if (key === 'act' && value && typeof value === 'object' && !Array.isArray(value)) return [key, Object.fromEntries(['sub', 'client_id'].filter((name) => typeof value[name] === 'string' || (name === 'sub' && value[name] === null)).map((name) => [name, value[name] === null ? null : text(value[name], 200)]))]
      return [key, null]
    }))
    body.actClaimPresent = typeof d.actClaimPresent === 'boolean' ? d.actClaimPresent : null
  }
  if (!recorded && Array.isArray(entry.tokens)) for (const token of entry.tokens.slice(0, 20)) {
    if (!token || typeof token !== 'object' || token.raw !== null || token.redacted !== true) continue
    const role = ['person', 'external-agent-domain', 'payouts-specialist'].includes(token.role) ? token.role : 'captured'
    // Decoded claims make one redacted token entry in the shared viewer. Keep
    // the masked marker in the sibling token field for the step's raw JSON.
    body[`${role}_token`] = '<redacted>'
    // Details retains its legacy claims wrapper. The parallel decoded view has
    // the kit's {header,payload} shape; it deduplicates to the same token card.
    body[role] = { claims: safeClaims(token.claims) }
  }
  return response
}

function safeRequestBody(entry) {
  const body = { ...(entry?.detail?.request || {}) }
  // One decoded, redacted representation per request token. Keeping both this
  // and a masked placeholder would make the shared viewer list the token twice.
  // The server supplies no credential or token prefix, only its allow-listed
  // claims; redacted tokens are not signature-verified on this page.
  for (const token of (Array.isArray(entry?.tokens) ? entry.tokens : []).slice(0, 20)) {
    if (token?.raw !== null || token?.redacted !== true) continue
    const key = { person: 'subject_token', 'external-agent-domain': 'actor_token', 'payouts-specialist': 'subject_token' }[token.role]
    if (key && typeof body[key] === 'string') body[key] = decodedToken(token)
  }
  // A sign-in has a token response but no token-exchange field. Its redacted
  // evidence still belongs in the actual journal request, not an invented hop.
  if (typeof body.subject_token !== 'string' && typeof body.actor_token !== 'string') {
    const token = (Array.isArray(entry?.tokens) ? entry.tokens : []).find((item) => item?.redacted === true && item.raw === null && item.claims?.iss)
    if (token) body.subject_token = decodedToken(token)
  }
  return body
}

export function evidenceForTrace(data, ids, suppliedTrace = data?.trace, recorded = null) {
  const wanted = new Set(Array.isArray(ids) ? ids : [])
  // Subject token claims are retained by sign-in. Associate that exact prior
  // execution with an exchange (nearest preceding sign-in), not a global token
  // ledger; old runs and later sign-ins cannot overwrite this request evidence.
  const journal = Array.isArray(suppliedTrace) ? suppliedTrace : []
  const personClaims = new Map()
  for (const [index, entry] of journal.entries()) {
    if (entry?.hopId !== 'third-party-exchange') continue
    const signIn = journal.slice(0, index).findLast((candidate) => candidate?.hopId === 'sign-in' && candidate?.status === 'completed' && candidate.tokens?.some((token) => token?.role === 'person' && token?.raw === null && token?.redacted === true))
    personClaims.set(entry.id, signIn?.tokens?.find((token) => token.role === 'person') || null)
  }
  // Before the first action there is no run: let the shared starter render instead
  // of draw entire catalog paths as if a preset had already declined them.
  if (Array.isArray(ids) && !wanted.size) return []
  const trace = (Array.isArray(suppliedTrace) ? suppliedTrace : []).filter((entry) => entry && typeof entry.hopId === 'string' && KINDS[entry.hopId] && (!ids || wanted.has(entry.id))).slice(0, 60)
  const hops = trace.map((entry, index) => {
    const { title, ...actors } = locale(data, entry.hopId)
    const detail = entry.detail || {}
    // A wrong-door experiment is a different reported specialist endpoint, not
    // evidence that a payouts specialist accepted a payments-tool request.
    if (entry.hopId === 'mcp-payouts' && detail.request?.door === 'meridian-payments') actors[0] = 'payments-mcp'
    const verdict = entry.status === 'completed' ? 'ok' : entry.status === 'refused' ? 'deny' : 'error'
    const routerNoMatch = entry.hopId === 'concierge-decides' && detail.decision?.matched === false
    const stages = (Array.isArray(detail.gatewayTrace) ? detail.gatewayTrace : []).slice(0, 10).flatMap((exchange) => (Array.isArray(exchange?.trace?.decisions) ? exchange.trace.decisions : []).slice(0, 20).map(stageOf))
    const note = routerNoMatch ? 'The concierge matched no specialist, so no specialist tool was called.' : entry.status === 'awaiting-input' ? 'Sign-in is waiting for credentials. No turn is replayed automatically.' : text(detail.note || entry.reason || (verdict === 'ok' ? `${title} completed.` : 'The step did not produce a readable result.')) || 'No result was recorded.'
    const source = recorded?.source === 'recorded' ? 'recorded' : data?.source === 'real' ? 'real' : 'mock'
    const decision = entry.hopId === 'mcp-payouts' && (verdict === 'deny' || verdict === 'ok' && detail.gatewayContacted === true) ? {
      outcome: verdict === 'deny' ? 'DENY' : stages.some((stage) => stage.result === 'fail') ? 'DENY' : 'RESULT',
      by: SOURCE_LABELS[detail.resultSource] || 'Privilege door',
      reasons: [note],
    } : undefined
    return {
      id: text(entry.id, 80) || `hop-${index + 1}`, traceId: text(entry.id, 80), at: text(entry.at, 80), n: index + 1,
      kind: KINDS[entry.hopId], from: actors[0], to: actors[1], title, label: title, narrative: title,
      verdict, note, noCall: entry.status === 'awaiting-input', fact: verdict === 'deny' ? 'refused' : verdict === 'error' ? 'unclear' : routerNoMatch ? 'no specialist' : 'completed',
      source, mock: source === 'mock', ...(source === 'recorded' ? { recordedAt: recorded.recordedAt } : {}),
      // Only the adapter's fixed allow-listed request shape crosses into Details.
      // Neither the Console wrapper action nor untrusted upstream request text does.
      request: detail.request ? { method: detail.request.method, ...(detail.request.method === 'LOCAL' ? { text: detail.request.purpose || 'Local processing' } : {}), body: safeRequestBody(entry) } : {},
      response: safeResponse(entry, source === 'recorded'), ...(stages.length ? { stages } : {}), ...(decision ? { decision } : {}),
    }
  })
  // The Console has no alternate-route plan to count. Synthetic not-run rows
  // made its activity, announcement and Done totals disagree; only actual
  // journal attempts belong in this execution view.
  return hops.map((hop, index) => {
    const entry = trace[index]
    const person = personClaims.get(entry.id)
    if (person && hop.request?.body) hop.request.body.subject_token = decodedToken(person)
    const enriched = enrichHop(hop, catalog, {}, { names: ACTOR_NAMES })
    // Enrichment supplies the generic catalog explanation. Preserve this
    // journal attempt's specific title in all three lab display fields.
    enriched.title = hop.title
    enriched.label = hop.label
    enriched.narrative = hop.narrative
    // Redacted token evidence is projected into an allow-listed request token
    // below; the response's legacy claims wrapper stays for Step Detail.    // hopDetail owns the first redaction pass and always masks composite token
    // fields. Restore only this adapter's fixed raw:null decoded projection;
    // no upstream object or credential is reintroduced after that pass.
    if (enriched.request?.body && hop.request?.body) enriched.request.body = {
      ...enriched.request.body,
      // The decoded copy replaces the placeholder rather than adding a second
      // undecoded card for the same token; a decoded copy generated by redact
      // has no separate credential or discardable sibling.
      ...Object.fromEntries(['subject_token', 'actor_token'].filter((key) => hop.request.body[key]?.redacted === true && hop.request.body[key]?.raw === null).map((key) => [key, hop.request.body[key]])),
    }
    return enriched
  })
}

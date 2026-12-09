
export { evidenceForTrace } from '../../../server/src/preparationEvidence.js'

const text = (value, max = 500) => typeof value === 'string' ? value.slice(0, max) : null

// A preset response owns journal IDs for its execution. Restoration supplies
// every retained ID, so keep only the last execution of each hop: its outcome
// must not be shadowed by an older refusal in the pinned shared Console kit.
export function reportedTraceIds(entries, ids = null) {
  const requested = ids === null ? null : new Set(Array.isArray(ids) ? ids : [])
  const entriesById = new Map((Array.isArray(entries) ? entries : []).map((entry) => [entry?.id, entry]))
  const supplied = requested ? [...requested].map((id) => entriesById.get(id)).filter(Boolean) : Array.isArray(entries) ? entries : []
  const newest = new Map()
  supplied.forEach((entry, index) => newest.set(entry.hopId, index))
  return supplied.filter((entry, index) => newest.get(entry.hopId) === index).map((entry) => entry.id)
}

export function presetsOf(data) {
  return (Array.isArray(data?.promptCategories) ? data.promptCategories : []).flatMap((category) =>
    (Array.isArray(category?.prompts) ? category.prompts : []).map((preset) => ({ ...preset, text: preset.intent || preset.label })).filter((preset) => typeof preset.id === 'string' && typeof preset.text === 'string'))
}
const locale = (data, hopId) => ({ title: (Array.isArray(data?.hops) ? data.hops : []).find((hop) => hop?.id === hopId)?.title || hopId })

export function recordedEvidence(recording) {
  if (recording?.source !== 'recorded' || !Array.isArray(recording.hops)) return []
  return recording.hops.slice(0, 60).map((hop, index) => ({ ...hop, n: index + 1, source: 'recorded', recordedAt: recording.recordedAt }))
}

export function replyForAction(result, data, recording = null, journalIds = null) {
  if (result?.ok === false) return { who: 'Agent', text: 'I could not complete that request. The lab did not return a usable result, so I am not claiming a new run.' }
  if (recording) return { who: 'Recorded run', text: 'This Mock view replays a reviewed, scrubbed recording of a Real run. No live request was made.' }
  if (result.pending || result.reason === 'awaiting-sign-in') return { who: 'Agent', text: 'Sign in using the form below, then send the prompt again. I have not replayed your turn or run the remaining steps.' }
  if (result.reason === 'prerequisite-failed') return { who: 'Agent', text: 'I could not complete the request because a prerequisite failed. Its evidence shows where the chain stopped; the trace entry identifies whether it was refused or unclear.' }
  const trace = journalIds ? (data?.trace || []).filter((entry) => new Set(journalIds).has(entry.id)) : []
  const last = trace[trace.length - 1]
  if (!last) return { who: 'Agent', text: 'The request finished, but the journal supplied no matching result. I am not inventing a reply.' }
  if (last.status === 'refused') return { who: 'Agent', outcome: 'DENY', text: `I could not complete that. ${last.reason || 'The step was refused.'}` }
  if (last.status === 'unclear') return { who: 'Agent', text: `The result is unclear. ${last.reason || 'No readable tool result was returned.'}` }
  if (last.status === 'awaiting-input') return { who: 'Agent', text: 'Sign in using the form below, then send the prompt again.' }
  if (last.hopId === 'concierge-decides' && last.detail?.decision?.matched === false) return { who: 'Concierge', text: 'The concierge matched no specialist for this request. No specialist tool was called and no authorization permit is claimed.' }
  if (last.hopId === 'concierge-decides') return { who: 'Concierge', text: `The concierge chose ${last.detail?.decision?.specialist || 'a specialist'} for ${last.detail?.decision?.tool || 'the selected tool'}. This is routing, not an authorization permit.` }
  if (last.hopId === 'mcp-payouts') return { who: 'Agent', text: last.detail?.resultSource === 'local-backends' ? `The local backends returned ${last.detail?.result?.rows ?? 0} result rows. Nothing was sent to the gateway.` : last.detail?.gatewayContacted ? 'The door returned a tool result. The evidence distinguishes its checks from the tool response.' : 'The lab returned a local result; the evidence identifies the step that supplied it.' }
  if (last.detail?.variantOutcome === 'accepted') return { who: 'Agent', text: text(last.reason) || 'The exchange accepted this experiment. Its returned-token evidence is below; no refusal is claimed.' }
  return { who: 'Agent', text: `${locale(data, last.hopId).title} completed. The response and redacted token claims are in Evidence.` }
}

export function redactedTokens(data) {
  const tokens = (Array.isArray(data?.tokens) ? data.tokens : []).filter((token) => token?.redacted === true && token?.raw === null).slice(0, 20)
  return { text: tokens.length ? `Redacted token claims:\n${tokens.map((token) => `${token.label}: ${JSON.stringify(token.claims, null, 2)}`).join('\n\n')}` : 'No redacted token claims have been captured yet.', count: tokens.length }
}

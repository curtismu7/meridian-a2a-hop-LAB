
import { evidenceForTrace } from '../../../server/src/preparationEvidence.js'
export { evidenceForTrace }

const text = (value, max = 500) => typeof value === 'string' ? value.slice(0, max) : null

// The server owns execution membership. Keep its order; a restored journal may
// contain prior runs whose IDs were not supplied for this preset execution.
export function reportedTraceIds(entries, ids = null) {
  const requested = ids === null ? null : new Set(Array.isArray(ids) ? ids : [])
  const supplied = (Array.isArray(entries) ? entries : []).filter((entry) => !requested || requested.has(entry?.id))
  if (requested) return supplied.map((entry) => entry.id)
  // Without retained run correlation, only the latest journal attempt for a hop
  // describes the current shared run. Never revive an earlier refusal here.
  const newest = new Map(supplied.map((entry, index) => [entry.hopId, index]))
  return supplied.filter((entry, index) => newest.get(entry.hopId) === index).map((entry) => entry.id)
}

export function currentTraceIds(data) {
  const run = Array.isArray(data?.presetRuns) ? data.presetRuns.at(-1) : null
  return reportedTraceIds(data?.trace, Array.isArray(run?.journalIds) ? run.journalIds : null)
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
  const trace = journalIds ? reportedTraceIds(data?.trace, journalIds).map((id) => data?.trace?.find((entry) => entry?.id === id)).filter(Boolean) : []
  const refused = trace.findLast((entry) => entry.status === 'refused')
  if (refused) {
    const effect = refused.detail?.request?.tool === 'take_guest_payment' ? ' No payment was taken.' : ''
    return { who: 'Agent', outcome: 'DENY', text: `I could not complete that. ${refused.reason || 'The step was refused.'}${effect}` }
  }
  const last = trace.at(-1)
  if (!last) return { who: 'Agent', text: 'The request finished, but the journal supplied no matching result. I am not inventing a reply.' }
  const terminal = last
  if (terminal.status === 'unclear') return { who: 'Agent', text: `The result is unclear. ${terminal.reason || 'No readable tool result was returned.'}` }
  if (terminal.status === 'awaiting-input') return { who: 'Agent', text: 'Sign in using the form below, then send the prompt again.' }
  if (terminal.hopId === 'concierge-decides' && terminal.detail?.decision?.matched === false) return { who: 'Concierge', text: 'The concierge matched no specialist for this request. No specialist tool was called and no authorization permit is claimed.' }
  if (terminal.hopId === 'concierge-decides') return { who: 'Concierge', text: `The concierge chose ${terminal.detail?.decision?.specialist || 'a specialist'} for ${terminal.detail?.decision?.tool || 'the selected tool'}. This is routing, not an authorization permit.` }
  if (terminal.hopId === 'mcp-payouts') {
    const result = terminal.detail?.result
    const rows = Array.isArray(result?.payouts) ? result.payouts : []
    if (terminal.detail?.request?.tool === 'query_account_payouts' && rows.length) {
      const amounts = rows.map((row) => `${row.payoutId}: USD ${Number(row.amount).toFixed(2)} on ${row.date}`).join('; ')
      return { who: 'Agent', text: `Your recent payouts are ${amounts}. These are simulated Mock results, not a live account query.` }
    }
    return { who: 'Agent', text: terminal.detail?.resultSource === 'local-backends' ? `The local backends returned ${result?.rows ?? 0} result rows. Nothing was sent to the gateway.` : terminal.detail?.gatewayContacted ? `The door returned ${result?.rows ?? 0} payout result rows. The evidence distinguishes its checks from the tool response.` : 'The lab returned a local result; the evidence identifies the step that supplied it.' }
  }
  if (terminal.detail?.variantOutcome === 'accepted') return { who: 'Agent', text: text(terminal.reason) || 'The exchange accepted this experiment. Its returned-token evidence is below; no refusal is claimed.' }
  return { who: 'Agent', text: `${locale(data, terminal.hopId).title} completed. The response and redacted token claims are in Evidence.` }
}

// The server retains IDs, not prose. A reload restores a short verified history
// without issuing an action, and never honors an unknown or missing preset ID.
export function restoredTurns(data) {
  const presets = presetsOf(data)
  return (Array.isArray(data?.presetRuns) ? data.presetRuns : []).slice(-20).flatMap((run, index) => {
    const preset = presets.find((item) => item.id === run?.presetId)
    const ids = Array.isArray(run?.journalIds) ? run.journalIds.filter((id) => typeof id === 'string').slice(0, 60) : []
    const selected = reportedTraceIds(data?.trace, ids)
    if (!preset || !ids.length || !selected.length) return []
    const hops = evidenceForTrace(data, selected, data?.trace)
    const reply = replyForAction({}, data, null, selected)
    return [{ id: `restored-${index + 1}`, you: preset.text, who: reply.who, text: reply.text, outcome: reply.outcome, runKey: 'restored', steps: hops, governance: undefined }]
  }).slice(-1)
}

export function redactedTokens(data) {
  const tokens = (Array.isArray(data?.tokens) ? data.tokens : []).filter((token) => token?.redacted === true && token?.raw === null).slice(0, 20)
  return { text: tokens.length ? `Redacted token claims:\n${tokens.map((token) => `${token.label}: ${JSON.stringify(token.claims, null, 2)}`).join('\n\n')}` : 'No redacted token claims have been captured yet.', count: tokens.length }
}

// Fixed, allowlisted Console actions. The public runner accepts only a preset ID:
// it never accepts an arbitrary intent, request, token or override from the caller.
import { stepById } from './flow/steps.js'
import { ExperimentBoundaryError } from './flow/orchestrator.js'

const THIRD_PARTY = stepById('third-party-exchange')
const MCP = stepById('mcp-payouts')
// All named Mock experiments are executed by ID on the server. Their public
// overrides contain no caller-built token endpoints, bodies or credentials.
const doorRequest = (body) => ({ body: { ...MCP.request.body, ...body } })
const mockOnly = new Set(['unknown-iss', 'actor-token-type-access', 'no-actor-token'])

function refusal(id, step, overrides) {
  // Two refusal chips live beside a different narrative hop; preserve that existing mapping.
  const declared = stepById({ 'unknown-iss': 'external-agent', 'skip-concierge': 'exchange-payouts' }[id] ?? step.id).refusals.find((item) => item.id === id)
  return {
    id, label: declared.label, expected: declared.expected, category: 'refusal-cases',
    modes: mockOnly.has(id) ? ['mock'] : ['mock', 'real'],
    run: { step: step.id, overrides },
  }
}
const intent = (id, text) => ({
  id, label: id === 'no-specialist' ? 'Ask for an unsupported booking intent' : text,
  category: 'concierge-intents', intent: text,
  run: { step: 'concierge-decides', overrides: { intent: text } },
})

export const CONSOLE_PRESETS = [
  intent('recent-payouts', 'Show my recent payouts'),
  intent('account-balance', 'Check my account balance'),
  intent('guest-payment', 'Take a guest payment'),
  intent('no-specialist', 'Where is my booking?'),
  refusal('unknown-iss', THIRD_PARTY, { refusal: 'unknown-iss' }),
  refusal('actor-token-type-access', THIRD_PARTY, { refusal: 'actor-token-type-access' }),
  refusal('no-actor-token', THIRD_PARTY, { refusal: 'no-actor-token' }),
  refusal('skip-concierge', MCP, { refusal: 'skip-concierge' }),
  refusal('other-specialist-tool', MCP, doorRequest({ tool: 'take_guest_payment' })),
  refusal('wrong-door', MCP, doorRequest({ door: 'meridian-payments' })),
]

export const presetFor = (id, source) => CONSOLE_PRESETS.find((preset) => preset.id === id && (preset.category !== 'refusal-cases' || preset.modes.includes(source)))

// Public descriptions retain request structure but never credential-shaped values.
// Execution uses the fixed ID, not this description, so redaction cannot alter an action.
function publicRequest(value, key = '') {
  if (Array.isArray(value)) return value.map(publicRequest)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([child, item]) => [child, publicRequest(item, child)]))
  }
  if (typeof value === 'string' && !/(?:grant|token)_type$/.test(key) && /(?:token|password|authorization|secret|assertion)/i.test(key)) return '<redacted>'
  return value
}
const publicPreset = (preset) => ({
  ...preset,
  action: { method: 'POST', path: '/api/console-data/run', presetId: preset.id },
  run: { step: preset.run.step, overrides: publicRequest(preset.run.overrides) },
})
export const consolePromptCategories = (source) => [
  { id: 'concierge-intents', title: 'Concierge intents', prompts: CONSOLE_PRESETS.filter((preset) => preset.category === 'concierge-intents').map(publicPreset) },
  { id: 'refusal-cases', title: 'Existing refusal cases', prompts: CONSOLE_PRESETS.filter((preset) => preset.category === 'refusal-cases' && preset.modes.includes(source)).map(publicPreset) },
]

const prerequisites = (step) => step === 'third-party-exchange'
  ? ['sign-in', 'external-agent']
  : step === 'concierge-decides'
    ? ['sign-in', 'external-agent', 'third-party-exchange']
    : ['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts']

export async function runConsolePreset({ source, id, runStep, signedIn, workspaceId }) {
  const preset = presetFor(id, source)
  if (!preset) return null
  // Recheck after the exclusive execution callback snapshots mode, before any
  // prerequisite: an earlier queued mode switch changes which engine is used.
  if (source === 'mock' && preset.category === 'refusal-cases' && workspaceId && workspaceId !== 'default') {
    throw new ExperimentBoundaryError('Named Mock experiments are available only in the default workspace because their in-memory tokens are not workspace-scoped.')
  }
  const executed = []
  // Supported concierge requests run their selected specialist tool. The named
  // no-specialist request stops after its reported routing decision.
  const completeIntent = preset.category === 'concierge-intents' && preset.id !== 'no-specialist'
  const actionStep = completeIntent ? 'mcp-payouts' : preset.run.step
  const actionOverrides = preset.id === 'guest-payment' ? doorRequest({ tool: 'take_guest_payment' }) : preset.run.overrides
  const stop = (result, step) => {
    if (result?.piFlow || result?.needsMore) return { presetId: id, pending: true, reason: 'awaiting-sign-in', step, executed }
    if (result?.ok === false || (typeof result?.status === 'number' && result.status >= 400)) return { presetId: id, pending: false, reason: 'prerequisite-failed', step, executed }
    return null
  }
  // A direct refusal demonstration starts from a fresh chain. A preset following normal
  // Details sign-in reuses that current run; the caller still provides no credentials.
  for (const step of prerequisites(actionStep)) {
    if (step === 'sign-in' && signedIn()) continue
    const result = await runStep(step, step === 'concierge-decides' ? { intent: preset.intent || 'Show my recent payouts' } : undefined)
    executed.push(step)
    const stopped = stop(result, step)
    if (stopped) return stopped
  }
  if (preset.run.overrides?.refusal === 'unknown-iss') {
    const armed = await runStep('external-agent', { refusal: 'unknown-iss' })
    if (!executed.includes('external-agent')) executed.push('external-agent')
    const stopped = stop(armed, 'external-agent')
    if (stopped) return stopped
  }
  if (preset.run.overrides?.refusal === 'skip-concierge') {
    const exchanged = await runStep('exchange-payouts', { refusal: 'skip-concierge' })
    if (!executed.includes('exchange-payouts')) executed.push('exchange-payouts')
    const stopped = stop(exchanged, 'exchange-payouts')
    if (stopped) return stopped
  }
  // Remove the ordinary prerequisite where this preset deliberately repeats a
  // hop as its named experiment. The journal retains its actual execution IDs.
  const experiment = actionStep
  const overrides = structuredClone(actionOverrides)
  // These two stateful experiments are followed by their ordinary Send, which
  // consumes the untrusted pair or the held actor-less payouts token once.
  if (overrides?.refusal === 'unknown-iss' || experiment === 'mcp-payouts') delete overrides.refusal
  const result = await runStep(experiment, overrides)
  const duplicates = executed.filter((step) => step === experiment).length - (preset.run.overrides?.refusal === 'skip-concierge' ? 1 : 0)
  for (let i = 0; i < duplicates; i++) executed.splice(executed.indexOf(experiment), 1)
  executed.push(experiment)
  return { presetId: id, pending: false, step: experiment, executed }
}

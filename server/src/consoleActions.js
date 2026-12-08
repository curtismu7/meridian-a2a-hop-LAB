// Fixed, allowlisted Console actions. The public runner accepts only a preset ID:
// it never accepts an arbitrary intent, request, token or override from the caller.
import { stepById } from './flow/steps.js'

const THIRD_PARTY = stepById('third-party-exchange')
const MCP = stepById('mcp-payouts')
// Public, invalid Mock fixture: never signed, issued or trusted by this lab.
const UNKNOWN_ISSUER = `header.${Buffer.from(JSON.stringify({ iss: 'https://evil.example', sub: 'jordan' })).toString('base64url')}.sig`
const exchangeRequest = (body) => ({ request: { ...THIRD_PARTY.request, body: { ...THIRD_PARTY.request.body, ...body } } })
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
  refusal('unknown-iss', THIRD_PARTY, exchangeRequest({ subject_token: UNKNOWN_ISSUER })),
  refusal('actor-token-type-access', THIRD_PARTY, exchangeRequest({ actor_token_type: 'urn:ietf:params:oauth:token-type:access_token' })),
  refusal('no-actor-token', THIRD_PARTY, exchangeRequest({ actor_token: undefined, actor_token_type: undefined })),
  refusal('skip-concierge', MCP, doorRequest({ token: '{token:person}' })),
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

export async function runConsolePreset({ source, id, runStep, signedIn }) {
  const preset = presetFor(id, source)
  if (!preset) return null
  const executed = []
  const stop = (result, step) => {
    if (result?.piFlow || result?.needsMore) return { presetId: id, pending: true, reason: 'awaiting-sign-in', step, executed }
    if (result?.ok === false || (typeof result?.status === 'number' && result.status >= 400)) return { presetId: id, pending: false, reason: 'prerequisite-failed', step, executed }
    return null
  }
  // A direct refusal demonstration starts from a fresh chain. A preset following normal
  // Details sign-in reuses that current run; the caller still provides no credentials.
  for (const step of prerequisites(preset.run.step)) {
    if (step === 'sign-in' && signedIn()) continue
    const result = await runStep(step, step === 'concierge-decides' ? { intent: 'Show my recent payouts' } : undefined)
    executed.push(step)
    const stopped = stop(result, step)
    if (stopped) return stopped
  }
  const result = await runStep(preset.run.step, structuredClone(preset.run.overrides))
  executed.push(preset.run.step)
  return { presetId: id, pending: false, step: preset.run.step, executed }
}

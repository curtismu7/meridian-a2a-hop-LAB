// Lab-owned deterministic Mock twins for the published recording scrubber/text check.
// No network, tenant credentials, capture or recording is performed here.
import { createFlow } from './flow/orchestrator.js'
import { buildConsoleData } from './consoleData.js'
import { CONSOLE_PRESETS, runConsolePreset } from './consoleActions.js'
import { createRunLog } from './runLog.js'

import { evidenceForTrace } from './preparationEvidence.js'
export { evidenceForTrace }


export async function mockRun(useCase) {
  const flow = createFlow()
  const runLog = createRunLog({ write: () => {} })
  const executionRuns = []
  let signedIn = false
  const result = await runConsolePreset({
    source: 'mock', id: useCase, signedIn: () => signedIn,
    runStep: async (step, overrides) => {
      const before = flow.captured.length
      const result = await flow.runStep(step, overrides)
      if (step === 'sign-in' && result.response?.access_token) signedIn = true
      const entry = runLog.recordStep({ source: 'mock', stepId: step, result, newTokens: flow.captured.slice(before) })
      if (entry) executionRuns.push(entry)
      return result
    },
  })
  if (!result) return null
  const data = buildConsoleData({ source: 'mock', workspaceId: 'default', steps: flow.STEPS, runs: executionRuns })
  const ids = executionRuns.map((entry) => entry.id)
  const outcome = data.hops.some((hop) => hop.status === 'refused') ? 'DENY' : 'RESULT'
  return { useCase, params: {}, outcome, hops: evidenceForTrace(data, ids), reply: 'The concierge completed its advertised Mock routing.' }
}

export async function mockRuns() {
  return (await Promise.all(CONSOLE_PRESETS.filter((preset) => preset.category === 'concierge-intents').map((preset) => mockRun(preset.id)))).filter(Boolean)
}

// Client for the flow API.
const base = ''

async function jfetch(url, opts) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    ...opts,
  })
  return { status: res.status, body: await res.json().catch(() => ({})) }
}

export const api = {
  info: () => jfetch('/api/info'),
  steps: () => jfetch('/api/flow/steps'),
  captured: () => jfetch('/api/flow/captured'),
  reset: () => jfetch('/api/flow/reset', { method: 'POST' }),
  mintExternal: () => jfetch('/api/flow/external-tokens', { method: 'POST' }),
  run: (step, overrides) => jfetch('/api/flow/run', { method: 'POST', body: JSON.stringify({ step, overrides }) }),
  runObservability: () => jfetch('/api/run-observability'),
  switchMode: (mode) => jfetch('/api/mode', { method: 'POST', body: JSON.stringify({ mode }) }),
  consoleData: () => jfetch('/api/console-data'),
  runConsolePreset: (presetId) => jfetch('/api/console-data/run', { method: 'POST', body: JSON.stringify({ presetId }) }),
  saveRecording: async (useCase) => {
    const response = await fetch('/api/recordings/capture', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ useCase }) })
    return { status: response.status, body: response.ok ? await response.text() : await response.json().catch(() => ({})) }
  },
  signInSubmit: (credentials) => jfetch('/api/flow/sign-in-submit', { method: 'POST', body: JSON.stringify(credentials) }),
}

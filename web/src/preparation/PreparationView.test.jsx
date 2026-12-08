import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import PreparationView, { createPreparationStore } from './PreparationView.jsx'
import { api } from '../api.js'

vi.mock('../api.js', () => ({ api: { consoleData: vi.fn(), runConsolePreset: vi.fn(), reset: vi.fn(), signInSubmit: vi.fn(), saveRecording: vi.fn() } }))
const categories = [
  { id: 'concierge-intents', title: 'Concierge intents', prompts: [{ id: 'recent-payouts', intent: 'Show my recent payouts', run: { step: 'concierge-decides' } }] },
  { id: 'refusal-cases', title: 'Existing refusal cases', prompts: [{ id: 'unknown-iss', label: 'Unknown issuer', run: { step: 'third-party-exchange' } }] },
]
const empty = { source: 'mock', runId: 'g1', hops: [{ id: 'delegation-chain', n: 7, title: 'Delegation chain', actors: [] }], trace: [], promptCategories: categories, tokens: [] }
const completed = { ...empty, trace: [{ id: 's1', hopId: 'sign-in', status: 'completed', detail: { status: 200 } }] }
const runBody = (result, overrides = {}) => ({ ...result, ...(result.pending ? {} : { journalIds: result.executed || [] }), ...overrides })

beforeEach(() => { vi.clearAllMocks(); api.consoleData.mockResolvedValue({ status: 200, body: empty }); localStorage.clear(); sessionStorage.clear(); window.history.replaceState({}, '', '/') })

describe('Console first preparation', () => {
  it('choosing a suggestion fills and sends once; unknown typed text still needs Send and posts nothing', async () => {
    let resolveRun
    api.runConsolePreset.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    expect(await screen.findByTestId('prompt-suggestions')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('evidence-starter')).toBeInTheDocument()
    expect(screen.getByTestId('evidence-count')).toHaveTextContent('nothing run yet')
    expect(screen.queryByTestId('step-detail')).not.toBeInTheDocument()
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'A typed draft' } })
    expect(api.runConsolePreset).not.toHaveBeenCalled()
    fireEvent.change(screen.getByTestId('prompt-suggestions'), { target: { value: 'unknown-iss' } })
    expect(screen.getByTestId('composer-input')).toHaveValue('Unknown issuer')
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledTimes(1))
    expect(api.runConsolePreset).toHaveBeenCalledWith('unknown-iss')
    fireEvent.click(screen.getByTestId('composer-send'))
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
    resolveRun({ status: 200, body: runBody({ executed: ['s1'], data: completed }) })
    expect(await screen.findByTestId('turn-answer-text')).toHaveTextContent(/sign-in completed/i)
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'Invent a payout' } })
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('composer-send'))
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
    expect(await screen.findByText(/only run the advertised prompts/i)).toBeInTheDocument()
    expect(screen.getByTestId('composer-input')).toHaveValue('Invent a payout')
  })

  it('a Console shortcut fills and sends once, suppresses a double click, and preserves its used highlight and shared Decision', async () => {
    let resolveRun
    api.runConsolePreset.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    expect(await screen.findByTestId('console-prompt-recent-payouts')).toBeInTheDocument()
    const agentNode = screen.getByTestId('agent-column')
    expect(screen.queryByTestId('verdict-banner')).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: 'Existing refusal cases' } })
    const preset = await screen.findByTestId('console-prompt-unknown-iss')
    expect(preset).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(preset, { detail: 1 })
    fireEvent.click(preset, { detail: 2 })
    expect(screen.getByTestId('composer-input')).toHaveValue('Unknown issuer')
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledWith('unknown-iss'))
    expect(api.runConsolePreset).toHaveBeenCalledOnce()
    await waitFor(() => expect(preset).toHaveAttribute('aria-pressed', 'true'))
    resolveRun({ status: 200, body: runBody({ executed: ['s1'], data: completed }) })
    expect(await screen.findByTestId('turn-answer-text')).toHaveTextContent(/sign-in completed/i)
    expect(screen.queryByTestId('verdict-banner')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('agent-evidence-main')).toBeInTheDocument()
    expect(screen.getByTestId('agent-column')).toBe(agentNode)
    expect(screen.getByTestId('composer-input')).toHaveValue('Unknown issuer')
    expect(screen.getByTestId('turn-answer-text')).toHaveTextContent(/sign-in completed/i)
    for (const name of ['sequence', 'reel', 'topology', 'tokens', 'flow']) expect(screen.getByTestId(`evtab-${name}`)).toBeInTheDocument()
    expect(screen.queryByTestId('verdict-banner')).not.toBeInTheDocument()
    expect(api.runConsolePreset).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Console view' }))
    expect(screen.getByTestId('console-view')).toBeInTheDocument()
    expect(screen.queryByTestId('verdict-banner')).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: 'Existing refusal cases' } })
    await waitFor(() => expect(screen.getByTestId('console-prompt-unknown-iss')).toHaveAttribute('aria-pressed', 'true'))
  })

  it('has the required four-step guide, illustrative API hosts, shared token viewer, and native Activity/Tokens collapse', async () => {
    api.runConsolePreset.mockResolvedValue({ status: 200, body: runBody({ executed: ['s1'], data: completed }) })
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    await screen.findByTestId('composer-input')
    expect(document.querySelectorAll('.console-journey > li')).toHaveLength(4)
    expect(document.querySelector('.console-summary').textContent.length).toBeGreaterThan(20)
    expect(document.querySelector('.console-api-guide').open).toBe(false)
    expect(document.querySelector('.console-api-guide').textContent).toContain('https://issuer.example/as/token')
    for (const name of ['Trace', 'Active Tokens']) {
      const panel = document.querySelector(`[aria-label="${name}"]`)
      expect(panel.open).toBe(false)
      panel.querySelector('summary').click()
      expect(panel.open).toBe(true)
      panel.querySelector('summary').click()
      expect(panel.open).toBe(false)
    }
    fireEvent.click(await screen.findByTestId('console-prompt-recent-payouts'))
    await screen.findByTestId('turn-answer-text')
    const activity = document.querySelector('[aria-label="Trace"]')
    activity.querySelector('summary').click()
    fireEvent.click(screen.getByRole('button', { name: 'Expand step 1' }))
    expect(document.querySelector('.console-trace .sdp__cols')).toHaveTextContent('Request')
    expect(document.querySelector('.console-trace .sdp__cols')).toHaveTextContent('Response')
    expect(await screen.findByRole('button', { name: 'Pop out step 1' })).toBeInTheDocument()
  })

  it('shows only a reported refusal DENY, never a permit inferred from a successful route', async () => {
    const doorRefused = { ...completed, trace: [{ id: 'door', hopId: 'mcp-payouts', status: 'refused', reason: 'The door refused this call.', detail: { gatewayContacted: true, resultSource: 'gateway', status: 403 } }] }
    api.consoleData.mockResolvedValue({ status: 200, body: doorRefused })
    api.runConsolePreset.mockResolvedValue({ status: 200, body: runBody({ executed: ['door'], data: doorRefused }) })
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    fireEvent.click(await screen.findByTestId('console-prompt-recent-payouts'))
    expect((await screen.findAllByTestId('verdict-banner'))[0]).toHaveTextContent('REFUSED')
    expect(screen.queryByText('ALLOWED')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('verdict-banner')).toHaveTextContent('The door refused this call.')
    expect(screen.queryByText('ALLOWED')).not.toBeInTheDocument()
  })

  it('returns the retained Details view to Console when its outer page becomes active', async () => {
    const view = render(<PreparationView source="mock" active={false} onReset={vi.fn()} />)
    await screen.findByTestId('prompt-suggestions')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('agent-evidence-main')).toBeInTheDocument()
    view.rerender(<PreparationView source="mock" active onReset={vi.fn()} />)
    expect(await screen.findByTestId('console-view')).toBeVisible()
    expect(screen.queryByTestId('agent-evidence-main')).not.toBeInTheDocument()
  })

  it('drops a late result after Start over', async () => {
    const onReset = vi.fn().mockResolvedValue(undefined)
    let resolveRun
    api.runConsolePreset.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    render(<PreparationView source="mock" onReset={onReset} />)
    await screen.findByTestId('composer-input')
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }))
    await waitFor(() => expect(onReset).toHaveBeenCalledOnce())
    resolveRun({ status: 200, body: runBody({ executed: ['s1'], data: completed }) })
    await waitFor(() => expect(screen.queryByTestId('turn')).not.toBeInTheDocument())
    expect(api.consoleData).toHaveBeenCalledTimes(2)
    fireEvent.change(await screen.findByTestId('prompt-suggestions'), { target: { value: 'recent-payouts' } })
    expect(screen.getByTestId('composer-input')).toHaveValue('Show my recent payouts')
  })

  it('Real sign-in uses the existing form, refreshes, and never replays the turn', async () => {
    const waiting = { ...empty, source: 'real', hops: [{ id: 'sign-in', n: 1, status: 'awaiting-input', title: 'Sign in', actors: [] }, ...empty.hops] }
    api.consoleData.mockResolvedValue({ status: 200, body: waiting })
    api.runConsolePreset.mockResolvedValue({ status: 202, body: { pending: true, reason: 'awaiting-sign-in', data: waiting } })
    api.signInSubmit.mockResolvedValue({ status: 200, body: { ok: true, response: { access_token: 'captured-only-server-side' } } })
    api.consoleData.mockResolvedValueOnce({ status: 200, body: waiting }).mockResolvedValue({ status: 200, body: { ...completed, source: 'real' } })
    render(<PreparationView source="real" demoUser="jordan@example.test" onReset={vi.fn()} />)
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    expect(await screen.findByTestId('sign-in-form')).toBeInTheDocument()
    expect(api.runConsolePreset).toHaveBeenCalledOnce()
    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'jordan@example.test' } })
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'stub-password' } })
    fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ }))
    await waitFor(() => expect(api.signInSubmit).toHaveBeenCalledOnce())
    expect(await screen.findByText(/the original turn was not replayed/i)).toBeInTheDocument()
    expect(screen.queryByTestId('sign-in-form')).not.toBeInTheDocument()
    expect(api.runConsolePreset).toHaveBeenCalledOnce()
    expect(api.consoleData).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('composer-input')).toHaveValue('Show my recent payouts')
  })

  it('exposes recording export only after a completed Real run, and no raw token reaches it', async () => {
    api.consoleData.mockResolvedValue({ status: 200, body: { ...completed, source: 'real' } })
    api.runConsolePreset.mockResolvedValue({ status: 200, body: runBody({ executed: ['s1'], data: { ...completed, source: 'real' } }) })
    render(<PreparationView source="real" onReset={vi.fn()} />)
    await screen.findByTestId('composer-input')
    expect(screen.queryByTestId('save-recording')).not.toBeInTheDocument()
    api.saveRecording.mockResolvedValue({ status: 404, body: { error: 'no Real run of recent-payouts to record' } })
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    await screen.findByTestId('turn-answer-text')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    await screen.findByTestId('save-recording')
    fireEvent.click(await screen.findByTestId('save-recording'))
    await waitFor(() => expect(api.saveRecording).toHaveBeenCalledWith('recent-payouts'))
    expect(api.signInSubmit).not.toHaveBeenCalled()
    expect(await screen.findByText(/no Real run of recent-payouts/)).toBeInTheDocument()
  })

  it('invalidates a late recording download after Start over', async () => {
    let resolveCapture
    const onReset = vi.fn().mockResolvedValue(undefined)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    api.consoleData.mockResolvedValue({ status: 200, body: { ...completed, source: 'real' } })
    api.runConsolePreset.mockResolvedValue({ status: 200, body: runBody({ executed: ['s1'], data: { ...completed, source: 'real' } }) })
    api.saveRecording.mockReturnValue(new Promise((resolve) => { resolveCapture = resolve }))
    render(<PreparationView source="real" onReset={onReset} />)
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    await screen.findByTestId('turn-answer-text')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    fireEvent.click(await screen.findByTestId('save-recording'))
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }))
    resolveCapture({ status: 200, body: '{"format":"demo-hop/1"}' })
    await waitFor(() => expect(onReset).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByTestId('save-recording')).not.toBeInTheDocument())
    expect(click).not.toHaveBeenCalled()
    expect(screen.queryByText(/downloaded/i)).not.toBeInTheDocument()
    click.mockRestore()
  })

  it('moves a matching reviewed recording returned by the server into the current Mock evidence', async () => {
    api.runConsolePreset.mockResolvedValue({ status: 200, body: { executed: ['s1'], journalIds: ['s1'], data: completed, recorded: { source: 'recorded', recordedAt: '2026-12-01', hops: [{ n: 1, kind: 'sign-in', from: 'browser', to: 'idp', verdict: 'ok', request: {}, response: {}, source: 'recorded', recordedAt: '2026-12-01' }] } } })
    const result = await createPreparationStore().send('Show my recent payouts', { data: empty })
    expect(api.runConsolePreset).toHaveBeenCalledWith('recent-payouts')
    expect(result.hops).toHaveLength(1)
    expect(result.hops[0].source).toBe('recorded')
    expect(result.data).toMatchObject({ trace: [], tokens: [] })
    expect(result.text).toMatch(/scrubbed recording of a Real run/)
  })

  it('uses only server-owned journal IDs and never guesses when they are omitted', async () => {
    const unrelated = { id: 'old-turn', hopId: 'mcp-payouts', status: 'completed', detail: { gatewayContacted: false, resultSource: 'local-backends', result: { rows: 99 } } }
    const owned = { id: 'execution-turn', hopId: 'sign-in', status: 'completed', detail: { status: 200 } }
    const data = { ...empty, trace: [unrelated, owned] }
    api.runConsolePreset.mockResolvedValueOnce({ status: 200, body: { executed: ['sign-in'], journalIds: ['execution-turn'], data } })
    const current = await createPreparationStore().send('Show my recent payouts', { data })
    expect(current.hops.map((hop) => hop.id)).toEqual(['execution-turn'])
    api.runConsolePreset.mockResolvedValueOnce({ status: 200, body: { executed: ['sign-in'], data } })
    const missing = await createPreparationStore().send('Show my recent payouts', { data })
    expect(missing.hops).toEqual([])
    expect(missing.text).toMatch(/no matching result/i)
  })

  it.each(['signBusy', 'captureBusy'])('clears cancelled asynchronous busy state across a mode change: %s', async (which) => {
    const real = { ...completed, source: 'real' }
    const waiting = { ...real, hops: [{ id: 'sign-in', n: 1, status: 'awaiting-input', title: 'Sign in', actors: [] }, ...empty.hops] }
    let resolveOperation
    api.consoleData.mockImplementation(async () => ({ status: 200, body: real }))
    api.runConsolePreset.mockResolvedValue({ status: 200, body: which === 'captureBusy' ? runBody({ executed: ['s1'], data: real }) : { pending: true, reason: 'awaiting-sign-in', data: waiting } })
    api[which === 'captureBusy' ? 'saveRecording' : 'signInSubmit'].mockReturnValue(new Promise((resolve) => { resolveOperation = resolve }))
    const view = render(<PreparationView source="real" demoUser="jordan@example.test" onReset={vi.fn()} />)
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    if (which === 'captureBusy') {
      await screen.findByTestId('turn-answer-text')
      fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
      await waitFor(() => expect(screen.getByTestId('save-recording')).toHaveTextContent('Save as recording'))
    }
    if (which === 'captureBusy') fireEvent.click(screen.getByTestId('save-recording'))
    else {
      fireEvent.change(await screen.findByLabelText(/username/i), { target: { value: 'jordan@example.test' } })
      fireEvent.change(await screen.findByLabelText(/password/i), { target: { value: 'stub-password' } })
      await waitFor(() => expect(screen.getByRole('button', { name: /^Sign in$/ })).toBeEnabled())
      fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ }))
    }
    await waitFor(() => expect(api[which === 'captureBusy' ? 'saveRecording' : 'signInSubmit']).toHaveBeenCalledOnce())
    await act(async () => { view.rerender(<PreparationView source="mock" onReset={vi.fn()} />) })
    await screen.findByTestId('composer-input')
    resolveOperation({ status: 200, body: which === 'signBusy' ? { ok: true, response: { access_token: 'captured-server-side' } } : '{}' })
    await waitFor(() => expect(api.consoleData).toHaveBeenCalledTimes(2))
    api.runConsolePreset.mockResolvedValue({ status: 200, body: runBody({ executed: ['s1'], data: { ...real, trace: completed.trace } }) })
    await act(async () => { view.rerender(<PreparationView source="real" onReset={vi.fn()} />) })
    await screen.findByTestId('composer-input')
    resolveOperation({ status: 200, body: which === 'signBusy' ? { ok: true, response: { access_token: 'captured-server-side' } } : '{}' })
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    await screen.findByTestId('turn-answer-text')
    if (which === 'signBusy') fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('save-recording')).toHaveTextContent('Save as recording')
    expect(await screen.findByTestId('save-recording')).not.toBeDisabled()
    await waitFor(() => expect(api.saveRecording).toHaveBeenCalledTimes(which === 'captureBusy' ? 1 : 0))
  })

  it('keeps conversation and draft mounted when the preparation view is hidden', async () => {
    const view = render(<PreparationView source="mock" active onReset={vi.fn()} />)
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Invent a payout' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    expect(await screen.findByText(/only run the advertised prompts/i)).toBeInTheDocument()
    view.rerender(<PreparationView source="mock" active={false} onReset={vi.fn()} />)
    expect(screen.getByTestId('composer-input')).toHaveValue('Invent a payout')
    expect(screen.getByText(/only run the advertised prompts/i)).toBeInTheDocument()
    expect(api.runConsolePreset).not.toHaveBeenCalled()
  })
})

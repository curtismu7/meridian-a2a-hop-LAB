import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import PreparationView, { createPreparationStore } from './PreparationView.jsx'
import { api } from '../api.js'

vi.mock('../api.js', () => ({ api: { consoleData: vi.fn(), runConsolePreset: vi.fn(), run: vi.fn(), reset: vi.fn(), signInSubmit: vi.fn(), saveRecording: vi.fn() } }))
const categories = [
  { id: 'concierge-intents', title: 'Concierge intents', prompts: [{ id: 'recent-payouts', intent: 'Show my recent payouts', run: { step: 'concierge-decides' } }] },
  { id: 'refusal-cases', title: 'Existing refusal cases', prompts: [{ id: 'unknown-iss', label: 'Unknown issuer', run: { step: 'third-party-exchange' } }] },
]
const empty = { source: 'mock', runId: 'g1', hops: [{ id: 'delegation-chain', n: 7, title: 'Delegation chain', actors: [] }], trace: [], promptCategories: categories, tokens: [] }
const completedToken = { id: 'captured-1', hopId: 'sign-in', role: 'person', redacted: true, raw: null, claims: { iss: 'https://issuer.example', sub: 'jordan' } }
const completed = { ...empty, tokens: [completedToken], trace: [{ id: 's1', hopId: 'sign-in', status: 'completed', detail: { request: { method: 'POST', grant_type: 'password', redacted: true }, response: { status: 200 } }, tokens: [completedToken] }] }
const runBody = (result, overrides = {}) => ({ ...result, ...(result.pending ? {} : { journalIds: result.executed || [] }), ...overrides })

beforeEach(() => { vi.clearAllMocks(); api.consoleData.mockResolvedValue({ status: 200, body: empty }); localStorage.clear(); sessionStorage.clear(); window.history.replaceState({}, '', '/'); document.documentElement.lang = 'en' })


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
    const onEvidence = vi.fn()
    render(<PreparationView source="real" demoUser="jordan@example.test" onReset={vi.fn()} onEvidence={onEvidence} />)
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
    expect(onEvidence).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'real', tokens: [completedToken] }))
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

  it('1/6: renders attached redacted tokens and the actual request in Console and Details', async () => {
    api.consoleData.mockResolvedValue({ status: 200, body: completed })
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    await waitFor(() => expect(document.querySelector('[aria-label="Active Tokens"] .console-count')).toHaveTextContent('1'))
    expect(document.querySelector('.console-token__list')).toHaveTextContent('jordan')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('step-detail')).toHaveTextContent('jordan')
    expect(screen.getByTestId('step-detail')).toHaveTextContent('grant_type')
    expect(screen.getByTestId('step-detail')).toHaveTextContent('person_token')
    expect(screen.getByTestId('step-detail')).not.toHaveTextContent('/api/console-data/run')
    fireEvent.click(screen.getByTestId('evtab-tokens'))
    expect(await screen.findByTestId('tokens-detail')).toHaveTextContent('jordan')
    expect(screen.queryByTestId('tokens-empty')).not.toBeInTheDocument()
  })

  it('2: does not show a Decision banner for an unclear Real door failure', async () => {
    const unavailable = { ...completed, source: 'real', hops: [...empty.hops, { id: 'mcp-payouts', n: 6, title: 'Door', actors: [] }], trace: [{ id: 'door', hopId: 'mcp-payouts', status: 'unclear', reason: 'The door was unavailable; no decision was reported.', detail: { request: { method: 'POST', tool: 'query_account_payouts' }, response: { status: 503 }, gatewayContacted: true, resultSource: 'gateway', status: 503 } }] }
    api.consoleData.mockResolvedValue({ status: 200, body: unavailable })
    api.runConsolePreset.mockResolvedValue({ status: 200, body: runBody({ executed: ['door'], data: unavailable }) })
    render(<PreparationView source="real" onReset={vi.fn()} />)
    await screen.findByTestId('console-view')
    await screen.findByTestId('console-prompt-recent-payouts')
    fireEvent.click(screen.getByTestId('console-prompt-recent-payouts'))
    expect(await screen.findByTestId('turn-answer-text')).not.toHaveTextContent('RESULT')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    await screen.findByTestId('agent-evidence-main')
    expect(screen.queryByTestId('verdict-banner')).not.toBeInTheDocument()
    expect(screen.queryByText('Privilege door')).not.toBeInTheDocument()
  })

  it('4: restores a successful current run and Start over remains available', async () => {
    const latest = { ...empty, trace: [{ id: 'latest', hopId: 'mcp-payouts', status: 'completed', detail: { request: { method: 'POST', tool: 'query_account_payouts' }, response: { status: 200 } } }] }
    api.consoleData.mockResolvedValue({ status: 200, body: latest })
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    await screen.findByTestId('prompt-suggestions')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    await screen.findByTestId('agent-evidence-main')
    expect(screen.getByTestId('step-detail')).toHaveTextContent('query_account_payouts')
    expect(screen.getByTestId('agent-status')).toHaveTextContent('Done')
    expect(screen.getByRole('button', { name: 'Start over' })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('7: the lab-scoped All prompts select has the composer width and border box', async () => {
    const prepared = readFileSync('src/preparation/preparation.css', 'utf8')
    const view = render(<PreparationView source="mock" onReset={vi.fn()} />)
    expect(await screen.findByTestId('prompt-suggestions')).toHaveClass('agentcol__suggest')
    expect(prepared).toMatch(/\[data-testid="preparation-view"\] \.agentcol__suggest\s*\{[^}]*width:\s*100%;[^}]*box-sizing:\s*border-box;[^}]*margin:\s*10px 0 0;[^}]*\}/s)
    view.unmount()
  })

  it('5/7: Step through executes only the next hop and refreshes the same Console data', async () => {
    const executable = ['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts', 'mcp-payouts'].map((id, index) => ({ id, n: index + 1, title: id, actors: [], status: 'not-run' }))
    const signIn = { ...empty, hops: executable.map((hop) => hop.id === 'sign-in' ? { ...hop, status: 'completed' } : hop), trace: [{ id: 's1', hopId: 'sign-in', status: 'completed', detail: { request: { method: 'POST', grant_type: 'password' }, response: { status: 200 } } }] }
    const two = { ...empty, hops: executable.map((hop) => ['sign-in', 'external-agent'].includes(hop.id) ? { ...hop, status: 'completed' } : hop), trace: [...signIn.trace, { id: 's2', hopId: 'external-agent', status: 'completed', detail: { request: { method: 'GET', purpose: 'Platform tokens' }, response: { status: 200 } } }] }
    api.consoleData.mockResolvedValueOnce({ status: 200, body: { ...empty, hops: executable } }).mockResolvedValueOnce({ status: 200, body: signIn }).mockResolvedValueOnce({ status: 200, body: signIn }).mockResolvedValueOnce({ status: 200, body: two })
    api.run.mockResolvedValueOnce({ status: 200, body: { ok: true, step: 'sign-in' } }).mockResolvedValueOnce({ status: 200, body: { ok: true, step: 'external-agent' } })
    const view = render(<PreparationView source="mock" onReset={vi.fn()} />)
    await waitFor(() => expect(api.consoleData).toHaveBeenCalledOnce())
    const step = await screen.findByRole('button', { name: /^Step$/ })
    await waitFor(() => expect(step).not.toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(step)
    await waitFor(() => expect(api.run).toHaveBeenNthCalledWith(1, 'sign-in', undefined))
    expect(await screen.findByTestId('turn-answer-text')).toHaveTextContent(/sign-in completed/)
    expect(api.consoleData).toHaveBeenCalledTimes(2)
    // App supplies active=false while its classic walkthrough is selected.
    await act(async () => { view.rerender(<PreparationView source="mock" active={false} onReset={vi.fn()} />) })
    await act(async () => { view.rerender(<PreparationView source="mock" onReset={vi.fn()} />) })
    fireEvent.click(screen.getByRole('button', { name: /^Step$/ }))
    await waitFor(() => expect(api.run).toHaveBeenNthCalledWith(2, 'external-agent', undefined))
    await waitFor(() => expect(screen.getAllByTestId('turn-answer-text').at(-1)).toHaveTextContent(/external-agent/))
    expect(api.consoleData).toHaveBeenCalledTimes(4)
    expect(api.runConsolePreset).not.toHaveBeenCalled()
    await act(async () => { view.rerender(<PreparationView source="mock" active onReset={vi.fn()} />) })
    expect(await screen.findByTestId('console-view')).toBeInTheDocument()
  })

  it('5: refreshes a reported Step refusal without claiming that it completed', async () => {
    const executable = ['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts', 'mcp-payouts'].map((id, index) => ({ id, n: index + 1, title: id, actors: [], status: id === 'sign-in' ? 'completed' : 'not-run' }))
    const initial = { ...empty, hops: executable, trace: [{ id: 's1', hopId: 'sign-in', status: 'completed', detail: { request: { method: 'POST', grant_type: 'password' }, response: { status: 200 } } }] }
    const refused = { ...initial, hops: executable.map((hop) => hop.id === 'external-agent' ? { ...hop, status: 'refused' } : hop), trace: [...initial.trace, { id: 's2', hopId: 'external-agent', status: 'refused', detail: { request: { method: 'LOCAL', purpose: 'Platform-signed external agent tokens' }, response: { status: 503 } } }] }
    api.consoleData.mockResolvedValueOnce({ status: 200, body: initial }).mockResolvedValueOnce({ status: 200, body: refused })
    api.run.mockResolvedValue({ status: 503, body: { ok: false, step: 'external-agent' } })
    const onEvidence = vi.fn()
    render(<PreparationView source="mock" onReset={vi.fn()} onEvidence={onEvidence} />)
    await waitFor(() => expect(api.consoleData).toHaveBeenCalledOnce())
    const step = await screen.findByRole('button', { name: /^Step$/ })
    await waitFor(() => expect(step).not.toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(step)
    expect(await screen.findByRole('alert')).toHaveTextContent('The next hop did not complete')
    expect(screen.queryByText('external-agent completed. The actual request and redacted evidence are below.')).not.toBeInTheDocument()
    expect(screen.getAllByTestId('turn-answer-text').at(-1)).toHaveTextContent(/external-agent did not complete/)
    expect(await screen.findByTestId('verdict-banner')).toHaveTextContent(/denied|refused/i)
    await act(async () => {})
    await waitFor(() => expect(onEvidence).toHaveBeenLastCalledWith(expect.objectContaining({ trace: refused.trace.map((entry) => expect.objectContaining({ id: entry.id, hopId: entry.hopId, tokens: [] })) })))
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    await screen.findByTestId('agent-evidence-main')
    fireEvent.click(screen.getByRole('button', { name: 'Step 2 · Agent token (live) · denied, A2A agent to Mock IdP' }))
    expect(await screen.findByTestId('step-detail')).toHaveTextContent('Platform-signed external agent tokens')
    expect(await screen.findByTestId('step-detail')).toHaveTextContent('503')
    expect(api.run).toHaveBeenCalledWith('external-agent', undefined)
    expect(api.runConsolePreset).not.toHaveBeenCalled()
  })

  it('5: reports an HTTP-200 refusal and keeps an issued Step locked on tab return', async () => {
    const executable = ['sign-in', 'external-agent', 'exchange-payouts', 'mcp-payouts'].map((id, index) => ({ id, n: index + 1, title: id, actors: [], status: ['sign-in', 'external-agent'].includes(id) ? 'completed' : 'not-run' }))
    const initial = { ...empty, hops: executable, trace: [{ id: 's1', hopId: 'sign-in', status: 'completed', detail: { request: { method: 'POST', grant_type: 'password' }, response: { status: 200 } } }] }
    const refused = { ...initial, hops: executable.map((hop) => hop.id === 'mcp-payouts' ? { ...hop, status: 'refused' } : hop), trace: [...initial.trace, { id: 'm1', hopId: 'mcp-payouts', status: 'refused', detail: { request: { method: 'POST', tool: 'query_account_payouts' }, response: { status: 403 } } }] }
    api.consoleData.mockResolvedValueOnce({ status: 200, body: initial }).mockResolvedValueOnce({ status: 200, body: refused })
    api.run.mockResolvedValue({ status: 200, body: { ok: true, status: 403, refused: { status: 403 } } })
    const view = render(<PreparationView source="mock" active onReset={vi.fn()} />)
    const step = await screen.findByRole('button', { name: /^Step$/ })
    await waitFor(() => expect(step).not.toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(step)
    expect(await screen.findByRole('alert')).toHaveTextContent('The next hop did not complete')
    await waitFor(() => { expect(api.run).toHaveBeenCalledOnce(); expect(step).not.toHaveAttribute('aria-disabled', 'true') })

    let resolveRun
    api.consoleData.mockResolvedValue({ status: 200, body: initial })
    api.run.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    fireEvent.click(step)
    await waitFor(() => expect(step).toHaveAttribute('aria-disabled', 'true'))
    // Returning does not cancel the issued operation or permit a duplicate.
    view.rerender(<PreparationView source="mock" active={false} onReset={vi.fn()} />)
    expect(api.run).toHaveBeenCalledTimes(2)
    view.rerender(<PreparationView source="mock" active onReset={vi.fn()} />)
    await waitFor(() => expect(step).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(step)
    expect(api.run).toHaveBeenCalledTimes(2)
    await act(async () => { resolveRun({ status: 200, body: { ok: true, status: 200 } }) })
    await waitFor(() => expect(step).not.toHaveAttribute('aria-disabled', 'true'))
  })

  it('5: releases a Step response that settles while inactive when the run is returned', async () => {
    const executable = ['sign-in', 'external-agent'].map((id, n) => ({ id, n: n + 1, title: id, actors: [], status: 'not-run' }))
    const finished = { ...empty, hops: executable.map((hop) => ({ ...hop, status: hop.id === 'sign-in' ? 'completed' : 'not-run' })), trace: [{ id: 's1', hopId: 'sign-in', status: 'completed', detail: { request: { method: 'POST', grant_type: 'password' }, response: { status: 200 } } }] }
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, hops: executable } })
    let resolveRun
    api.run.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    const view = render(<PreparationView source="mock" active onReset={vi.fn()} />)
    const step = await screen.findByRole('button', { name: /^Step$/ })
    await waitFor(() => expect(step).not.toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(step)
    await waitFor(() => expect(step).toHaveAttribute('aria-disabled', 'true'))
    view.rerender(<PreparationView source="mock" active={false} onReset={vi.fn()} />)
    api.consoleData.mockResolvedValue({ status: 200, body: finished })
    await act(async () => { resolveRun({ status: 200, body: { ok: true, step: 'sign-in', status: 200 } }) })
    view.rerender(<PreparationView source="mock" active onReset={vi.fn()} />)
    await waitFor(() => expect(step).not.toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(step)
    await waitFor(() => expect(api.run).toHaveBeenCalledTimes(2))
  })

  it('5: keeps an issued preset pending on tab return so a duplicate is not queued', async () => {
    let resolveRun
    api.runConsolePreset.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    const view = render(<PreparationView source="mock" onReset={vi.fn()} />)
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledOnce())
    view.rerender(<PreparationView source="mock" active={false} onReset={vi.fn()} />)
    view.rerender(<PreparationView source="mock" active onReset={vi.fn()} />)
    await screen.findByTestId('console-view')
    await waitFor(() => expect(screen.getByTestId('composer-send')).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(screen.getByTestId('composer-send'))
    expect(api.runConsolePreset).toHaveBeenCalledOnce()
    await act(async () => { resolveRun({ status: 200, body: runBody({ executed: ['s1'], data: completed }) }) })
    await waitFor(() => expect(screen.getByTestId('composer-send')).not.toHaveAttribute('aria-disabled', 'true'))
  })

  it('clears a pending prompt on a real mode-generation boundary without accepting its late response', async () => {
    let resolveMock
    api.runConsolePreset.mockReturnValueOnce(new Promise((resolve) => { resolveMock = resolve }))
    const view = render(<PreparationView source="mock" onReset={vi.fn()} />)
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledOnce())
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, source: 'real' } })
    api.runConsolePreset.mockResolvedValueOnce({ status: 200, body: runBody({ executed: ['s1'], data: { ...completed, source: 'real' } }) })
    await act(async () => { view.rerender(<PreparationView source="real" onReset={vi.fn()} />) })
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledTimes(2))
    await act(async () => { resolveMock({ status: 200, body: runBody({ executed: ['s1'], data: completed }) }) })
    expect(screen.getAllByTestId('turn-answer-text')).toHaveLength(1)
    expect(api.consoleData).toHaveBeenCalledTimes(2)
  })

  it.each(['completed', 'unclear'])('5: uses the latest door %s instead of an older refusal for summary status', async (outcome) => {
    const hops = [
      { id: 'sign-in', n: 1, title: 'Sign in', actors: [], status: 'completed' },
      { id: 'mcp-payouts', n: 6, title: 'Payouts door', actors: [], status: outcome },
    ]
    const door = (id, status, reason, http) => ({ id, hopId: 'mcp-payouts', status, reason, detail: { gatewayContacted: true, resultSource: 'gateway', response: { status: http }, request: { method: 'POST', tool: 'query_account_payouts' } } })
    const initial = {
      source: 'real', runId: 'g1', hops: hops.map((hop) => ({ ...hop, status: hop.id === 'sign-in' ? 'completed' : 'not-run' })), prompts: empty.promptCategories,
      trace: [{ id: 's1', hopId: 'sign-in', status: 'completed', detail: { request: { method: 'POST', grant_type: 'password' }, response: { status: 200 } } }],
    }
    const data = { ...initial, hops, promptCategories: categories, trace: [...initial.trace, door('old', 'refused', 'The earlier door refused this call.', 403), door('latest', outcome, outcome === 'completed' ? 'The later door answered.' : 'The later door reply was unclear.', outcome === 'completed' ? 200 : 503)] }
    api.consoleData.mockResolvedValueOnce({ status: 200, body: initial }).mockResolvedValue({ status: 200, body: data })
    api.run.mockResolvedValue({ status: outcome === 'completed' ? 200 : 503, body: { ok: outcome === 'completed', step: 'mcp-payouts' } })
    render(<PreparationView source="real" ready onReset={vi.fn()} />)
    const step = await screen.findByRole('button', { name: /^Step$/ })
    await waitFor(() => expect(step).not.toHaveAttribute('aria-disabled', 'true'))
    await act(async () => { fireEvent.click(step) })
    await waitFor(() => expect(screen.getByTestId('agent-status')).toHaveTextContent('Done'), { timeout: 10000 })
    if (outcome === 'completed') {
      expect(screen.getByTestId('verdict-banner')).toHaveAttribute('data-verdict', 'none')
      expect(screen.getByTestId('verdict-banner')).not.toHaveTextContent('earlier door')
    } else {
      expect(screen.queryByTestId('verdict-banner')).not.toBeInTheDocument()
      expect(screen.getAllByTestId('turn-answer-text').at(-1)).toHaveTextContent('Payouts door did not complete.')
      expect(api.run).toHaveBeenCalledWith('mcp-payouts', undefined)
    }
  }, 15000)

  it('5: does not start an extra Step after a refusal on the preceding exchange', async () => {
    const executable = ['sign-in', 'exchange-payouts', 'mcp-payouts'].map((id, index) => ({ id, n: index + 1, title: id, actors: [], status: id === 'sign-in' ? 'completed' : 'not-run' }))
    const initial = { ...empty, hops: executable }
    const refused = { ...initial, hops: executable.map((hop) => hop.id === 'exchange-payouts' ? { ...hop, status: 'refused' } : hop), trace: [{ id: 'x1', hopId: 'exchange-payouts', status: 'refused', detail: { request: { method: 'POST', grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange' }, response: { status: 403 } } }] }
    api.consoleData.mockResolvedValueOnce({ status: 200, body: initial }).mockResolvedValue({ status: 200, body: refused })
    api.run.mockResolvedValue({ status: 200, body: { ok: true, status: 403, refused: { status: 403 } } })
    render(<PreparationView source="mock" active onReset={vi.fn()} />)
    const step = await screen.findByRole('button', { name: /^Step$/ })
    await waitFor(() => expect(step).not.toHaveAttribute('aria-disabled', 'true'))
    await act(async () => { fireEvent.click(step) })
    expect(await screen.findByRole('alert')).toHaveTextContent('The next hop did not complete')
    await waitFor(() => expect(step).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(step)
    expect(api.run).toHaveBeenCalledExactlyOnceWith('exchange-payouts', undefined)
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
    await waitFor(() => expect(api.consoleData).toHaveBeenCalledOnce())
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

  it('does not let an old reset completion clear evidence from a newer run', async () => {
    let finishReset
    const onReset = vi.fn(() => new Promise((resolve) => { finishReset = resolve }))
    const onEvidence = vi.fn()
    const view = render(<PreparationView source="mock" onReset={onReset} onEvidence={onEvidence} />)
    await screen.findByTestId('composer-input')
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'unsupported local text' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    await screen.findByTestId('turn')
    onEvidence.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }))
    await waitFor(() => expect(onReset).toHaveBeenCalledOnce())
    view.rerender(<PreparationView source="real" onReset={onReset} onEvidence={onEvidence} />)
    await act(async () => { finishReset() })
    expect(onEvidence).not.toHaveBeenCalledWith(expect.objectContaining({ source: 'mock', trace: [] }))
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

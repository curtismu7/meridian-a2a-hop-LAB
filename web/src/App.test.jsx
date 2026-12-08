import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from './App.jsx'
import { api } from './api.js'

vi.mock('./api.js', () => ({
  api: {
    info: vi.fn(), steps: vi.fn(), captured: vi.fn(), run: vi.fn(), runObservability: vi.fn(), reset: vi.fn(),
    consoleData: vi.fn(), runConsolePreset: vi.fn(), switchMode: vi.fn(), signInSubmit: vi.fn(), saveRecording: vi.fn(),
  },
}))
const empty = { source: 'mock', runId: 'g1', hops: [{ id: 'delegation-chain', n: 7, title: 'Delegation chain', actors: [] }], trace: [], promptCategories: [{ id: 'concierge-intents', prompts: [{ id: 'recent-payouts', intent: 'Show my recent payouts', run: { step: 'concierge-decides' } }] }], tokens: [] }
// Both hosts keep their header mounted; hidden descendants are outside these interactions.
const activeHeader = () => [...document.querySelectorAll('.shell')].flatMap((shell) => [shell.querySelector(':scope > .console-host:not([hidden]) .shell-bar'), shell.querySelector(':scope > .shell-bar')]).find(Boolean)
const active = () => within(activeHeader())
const activeClick = (id) => fireEvent.click(active().getByTestId(id))

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.FormData = window.FormData
  api.info.mockResolvedValue({ status: 200, body: { source: 'mock', mode: 'mock', realAvailable: false } })
  api.steps.mockResolvedValue({ status: 200, body: { steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [], blurb: 'Sign in', refusals: [], request: {} }] } })
  api.captured.mockResolvedValue({ status: 200, body: { tokens: [] } })
  api.runObservability.mockResolvedValue({ status: 204, body: {} })
  api.consoleData.mockResolvedValue({ status: 200, body: empty })
  api.reset.mockResolvedValue({ status: 200, body: { ok: true } })
  globalThis.fetch = vi.fn(async (url) => url === '/api/shelf'
    ? new Response(JSON.stringify({ shelfUrl: 'http://127.0.0.1:4400' }), { status: 200 })
    : Promise.reject(new Error('offline')))
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState({}, '', '/')
})

describe('App', () => {
  it('opens the shared Console and keeps Step through one click away', async () => {
    const { container } = render(<App />)
    expect(await screen.findByTestId('console-view')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: /concierge/i })).toBeInTheDocument()
    expect(screen.getByText(/Simulation: every issuer, door and tool/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main')
    expect(container.querySelectorAll('.console-host:not([hidden]) .shell-bar')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Show details' })).toBeInTheDocument()
    expect(screen.getByTestId('mode-badge')).toHaveTextContent('Mock')
    expect(screen.getByTestId('shelf-link')).toBeInTheDocument()
    activeClick('nav-steps')
    expect(active().getByTestId('shell-brand')).toHaveTextContent(/one hop at a time/i)
    expect(await screen.findByTestId('send-sign-in')).toBeInTheDocument()
    expect(screen.getByTestId('console-view')).not.toBeVisible()
    expect([...document.querySelectorAll('main[id=main]')].filter((element) => !element.closest('[hidden]'))).toHaveLength(1)
    expect(document.querySelector('main.page')).toHaveAttribute('id', 'main')
    expect(screen.getByTestId('console-view').closest('[hidden]')).toHaveClass('console-host')
    activeClick('nav-agent')
    expect(await screen.findByTestId('console-view')).toBeInTheDocument()
  })

  it('keeps the mounted Console draft and conversation across Step through and back', async () => {
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, trace: [] } })
    render(<App />)
    const input = await screen.findByTestId('composer-input')
    fireEvent.change(input, { target: { value: 'Invent an unadvertised payout' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    expect(await screen.findByText(/only run the advertised prompts/)).toBeInTheDocument()
    activeClick('nav-steps')
    await screen.findByTestId('send-sign-in')
    activeClick('nav-agent')
    expect(screen.getByTestId('composer-input')).toHaveValue('Invent an unadvertised payout')
    expect(screen.getByText(/only run the advertised prompts/)).toBeVisible()
    expect(api.runConsolePreset).not.toHaveBeenCalled()
  })

  it('clears all invalidated walkthrough results, tokens and pi.flow after a mode switch', async () => {
    api.info.mockResolvedValue({ status: 200, body: { mode: 'real', realAvailable: true } })
    api.steps.mockResolvedValue({ status: 200, body: { steps: [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [], blurb: 'Sign in', refusals: [], request: {} }, { id: 'external-agent', n: 2, title: 'External agent', actors: [], blurb: 'External agent', refusals: [], request: {} }] } })
    api.captured.mockResolvedValue({ status: 200, body: { tokens: [{ hop: 1, label: 'Sign in', raw: 'educational-raw-token', decoded: { sub: 'jordan' }, changed: [] }] } })
    api.run.mockImplementation(async (step) => ({ status: 200, body: step === 'sign-in'
      ? { piFlow: { status: 'USERNAME_PASSWORD_REQUIRED' } }
      : { ok: true, status: 200, response: { access_token: 'external-agent-token' } } }))
    api.switchMode.mockImplementation(async () => {
      api.captured.mockResolvedValue({ status: 200, body: { tokens: [] } })
      return { status: 200, body: {} }
    })
    globalThis.fetch = vi.fn(async () => ({ json: async () => ({ mode: 'mock', realAvailable: true }) }))
    render(<App />)
    activeClick('nav-steps')
    const captured = await screen.findByTestId('captured-tokens')
    expect(within(captured).getByText('educational-raw-token')).toBeInTheDocument()
    fireEvent.click(await screen.findByTestId('send-sign-in'))
    expect(await screen.findByTestId('sign-in-form')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '2 · External agent' }))
    await waitFor(() => expect(screen.getByTestId('send-external-agent')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('send-external-agent'))
    await waitFor(() => expect(screen.getByRole('button', { name: /External agent/ })).toHaveClass('done'))
    fireEvent.click(screen.getByRole('button', { name: /Sign in/ }))
    expect(await screen.findByTestId('sign-in-form')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /External agent/ })).toHaveClass('done')
    expect(within(captured).getByText('educational-raw-token')).toBeInTheDocument()
    activeClick('mode-mock')
    await waitFor(() => expect(api.switchMode).toHaveBeenCalledWith('mock'))
    await waitFor(() => expect(screen.queryByTestId('sign-in-form')).not.toBeInTheDocument())
    expect(within(captured).getByText('Send the first hop to capture a token.')).toBeInTheDocument()
    expect(within(captured).queryByText('Sign in')).not.toBeInTheDocument()
    expect(within(captured).queryByText('educational-raw-token')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /External agent/ })).not.toHaveClass('done')
    expect(screen.getByRole('button', { name: '1 · Sign in' })).toHaveClass('current')
  })

  it('opens the shared Agent + Evidence Details page from the query', async () => {
    window.history.replaceState({}, '', '/?details=1')
    render(<App />)
    expect(await screen.findByTestId('agent-evidence-main')).toBeInTheDocument()
    expect(await screen.findByTestId('prompt-suggestions')).toBeInTheDocument()
    expect(screen.queryByTestId('console-view')).not.toBeInTheDocument()
  })

  it('uses the shared Console view switch to return from Details through Step through', async () => {
    render(<App />)
    await screen.findByTestId('console-view')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('agent-evidence-main')).toBeInTheDocument()
    activeClick('nav-steps')
    activeClick('nav-agent')
    expect(await screen.findByTestId('console-view')).toBeVisible()
    expect(screen.queryByTestId('agent-evidence-main')).not.toBeInTheDocument()
  })

  it('resets from the actual header before the first Console turn', async () => {
    render(<App />)
    await screen.findByTestId('console-view')
    activeClick('reset')
    await waitFor(() => expect(api.reset).toHaveBeenCalledOnce())
    expect(screen.queryByTestId('turn')).not.toBeInTheDocument()
  })

  it('keeps the expanded captured-token panel inside the walkthrough grid', async () => {
    api.steps.mockResolvedValue({ status: 200, body: { steps: [{ id: 'delegation-chain', n: 7, title: 'Delegation chain', actors: [], blurb: 'Compare the chain', refusals: [], request: {} }] } })
    api.captured.mockResolvedValue({ status: 200, body: { tokens: [{ hop: 2, label: 'External agent', raw: 'educational-raw-token', decoded: { sub: 'jordan', act: { sub: 'external-agent' } }, changed: [] }] } })
    render(<App />)
    activeClick('nav-steps')
    const panel = await screen.findByTestId('captured-tokens')
    expect(panel.closest('.columns')).toHaveClass('columns')
    expect(panel.previousElementSibling).toHaveClass('main-pane')
    expect(screen.getByRole('button', { name: /Delegation chain/ })).toHaveClass('stepnav-item')
  })

  it('invalidates a pending Console run from the actual header Reset', async () => {
    let resolveRun
    api.runConsolePreset.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    render(<App />)
    await screen.findByTestId('console-view')
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    activeClick('reset')
    await waitFor(() => expect(api.reset).toHaveBeenCalledOnce())
    resolveRun({ status: 200, body: { executed: ['s1'], data: { ...empty, trace: [{ id: 's1', hopId: 'sign-in', status: 'completed', detail: { status: 200 } }] } } })
    await waitFor(() => expect(screen.queryByTestId('turn')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('evidence-starter')).toBeInTheDocument()
  })
})

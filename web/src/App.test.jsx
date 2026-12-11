import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
const activeHeader = () => [...document.querySelectorAll('.app-root')].flatMap((shell) => [shell.querySelector(':scope > .console-host:not([hidden]) .shell-bar'), shell.querySelector(':scope > .shell-bar')]).find(Boolean)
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
  it('exposes one main landmark in Console, Details and Classic without remounting the Console', async () => {
    render(<App />)
    const input = await screen.findByTestId('composer-input')
    fireEvent.change(input, { target: { value: 'Keep this draft across view changes' } })

    for (const view of ['console', 'details', 'console']) {
      expect(screen.getAllByRole('main')).toHaveLength(1)
      expect(document.querySelector('#preparation-main')).toBe(screen.getByTestId('preparation-view'))
      if (view === 'details') {
        expect(screen.getByRole('main')).toHaveAttribute('aria-label', 'Agent and evidence')
        expect(screen.getByTestId('agent-evidence-main')).not.toHaveAttribute('role', 'main')
        expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#preparation-main')
      } else {
        expect(screen.getByRole('main')).toBe(screen.getByTestId('console-view'))
        expect(document.querySelector('#preparation-main')).not.toHaveAttribute('role')
        expect(screen.getByTestId('console-view')).toHaveAttribute('id', 'main')
      }
      if (view === 'console') {
        fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
        await screen.findByRole('main', { name: 'Agent and evidence' })
      } else {
        fireEvent.click(screen.getByRole('button', { name: 'Console view' }))
        await waitFor(() => expect(screen.getByTestId('preparation-view')).not.toHaveAttribute('role'))
      }
    }
    expect(screen.getByTestId('composer-input')).toHaveValue('Keep this draft across view changes')

    await activeClick('nav-steps')
    expect(await screen.findByTestId('send-sign-in')).toBeInTheDocument()
    expect(screen.getAllByRole('main')).toHaveLength(1)
    expect(screen.getByRole('main')).toHaveAttribute('id', 'walkthrough-main')
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#walkthrough-main')

    await activeClick('nav-agent')
    fireEvent.click(screen.getByRole('button', { name: 'Console view' }))
    expect(await screen.findByTestId('console-view')).toBeVisible()
    expect(screen.getAllByRole('main')).toHaveLength(1)
  })

  it('keeps both skip-link targets focusable in Console, Details and Classic', async () => {
    render(<App />)
    expect(await screen.findByTestId('console-view')).toBeInTheDocument()
    for (const view of ['console', 'details']) {
      const target = screen.getByTestId('preparation-view')
      expect(target).toHaveAttribute('id', 'preparation-main')
      expect(target).toHaveAttribute('tabindex', '-1')
      target.focus()
      expect(target).toHaveFocus()
      fireEvent.click(screen.getByRole('link', { name: 'Skip to content' }))
      expect(target).toHaveFocus()
      if (view === 'console') fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    }
    await activeClick('nav-steps')
    expect(await screen.findByTestId('send-sign-in')).toBeInTheDocument()
    const target = document.querySelector('#walkthrough-main')
    target.focus()
    expect(target).toHaveFocus()
  })

  it('opens the shared Console and keeps Step through one click away', async () => {
    const { container } = render(<App />)
    expect(active().getByTestId('nav-agent')).toHaveTextContent('Console')
    expect(active().queryByRole('link', { name: 'Console + Step through' })).not.toBeInTheDocument()
    expect(await screen.findByTestId('console-view')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: /concierge/i })).toBeInTheDocument()
    expect(screen.getByText(/Simulation: every issuer, door and tool/i)).toBeInTheDocument()
    expect(container.querySelector('.app-root').firstElementChild).toBe(screen.getByRole('link', { name: 'Skip to content' }))
    expect(activeHeader().previousElementSibling).toBe(screen.getByRole('link', { name: 'Skip to content' }))
    expect(document.querySelector('.console-host').nextElementSibling).toHaveAttribute('aria-label', 'Mode and source')
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#preparation-main')
    expect(document.querySelectorAll('[id=preparation-main]')).toHaveLength(1)
    expect(container.querySelector('.app-root')).not.toHaveClass('shell')
    expect(container.querySelectorAll('.shell')).toHaveLength(0)
    expect(container.querySelectorAll('.app-root > .shell-bar')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Show details' })).toBeInTheDocument()
    expect(screen.getByTestId('mode-badge')).toHaveTextContent('Mock')
    expect(screen.getByTestId('shelf-link')).toBeInTheDocument()
    await activeClick('nav-steps')
    expect(active().getByRole('img', { name: 'PingAir Airlines · A2A, one hop at a time; Ping Identity' })).toBeInTheDocument()
    expect(await screen.findByTestId('send-sign-in')).toBeInTheDocument()
    expect(screen.getByTestId('console-view')).not.toBeVisible()
    expect([...document.querySelectorAll('main')].filter((element) => !element.closest('[hidden]'))).toHaveLength(1)
    expect(document.querySelector('main.page')).toHaveAttribute('id', 'walkthrough-main')
    expect(document.querySelector('main.page')).toHaveAttribute('tabindex', '-1')
    expect(document.querySelector('main.page')).not.toHaveAttribute('hidden')
    expect(screen.getAllByRole('main')).toHaveLength(1)
    expect(document.querySelector('[data-testid=preparation-view] > .ca-view > main')).toHaveAttribute('id', 'main')
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#walkthrough-main')
    expect(active().getByTestId('shell-brand')).not.toHaveTextContent('wpt')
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

  it('retains richer Classic experiment evidence when the same journal execution is restored', async () => {
    const steps = [
      { id: 'sign-in', n: 1, title: 'Sign in', actors: [], blurb: 'Sign in', refusals: [], request: {} },
      { id: 'third-party-exchange', n: 3, title: 'Third-party exchange', actors: [], blurb: 'Exchange', refusals: [{ id: 'no-actor-token', label: 'Actor-less exchange', expected: 'accepted' }], request: { method: 'POST', url: '/api/flow/run/third-party-exchange', body: {} } },
    ]
    const result = {
      ok: true, step: 'third-party-exchange', status: 200, refused: false,
      variant: 'no-actor-token', variantOutcome: 'accepted', actClaimPresent: false,
      variantClaims: { sub: 'jordan', aud: 'meridian-concierge', scope: 'mp:concierge' },
      outcome: 'The mock PingOne simulation accepted the actor-less exchange as expected.',
      response: { token_type: 'Bearer' }, journalId: 'experiment-1',
    }
    const restored = {
      ...empty,
      hops: steps.map((step) => ({ ...step, status: step.id === 'third-party-exchange' ? 'unclear' : 'not-run' })),
      trace: [{ id: 'experiment-1', hopId: 'third-party-exchange', status: 'unclear', reason: 'The mock PingOne simulation accepted the actor-less exchange as expected. No downstream door decision is established by this exchange.', detail: { response: { status: 200 }, experiment: { id: 'no-actor-token', exchangeAccepted: true, actClaimPresent: false, claims: result.variantClaims } } }],
    }
    api.steps.mockResolvedValue({ status: 200, body: { steps } })
    api.consoleData.mockResolvedValue({ status: 200, body: empty })
    api.run.mockResolvedValue({ status: 200, body: result })
    render(<App />)
    activeClick('nav-steps')
    fireEvent.click(await screen.findByRole('button', { name: '3 · Third-party exchange' }))
    fireEvent.click(screen.getByRole('button', { name: /Try a refusal: Actor-less exchange/ }))
    expect(await screen.findByTestId('variant-outcome-third-party-exchange')).toHaveTextContent('accepted the actor-less exchange as expected')
    expect(screen.getByTestId('variant-claims-third-party-exchange')).toHaveTextContent('act claim: absent')
    fireEvent.click(screen.getByRole('tab', { name: 'tokens' }))
    expect(screen.getByTestId('result-third-party-exchange')).toHaveTextContent('meridian-concierge')

    api.consoleData.mockResolvedValue({ status: 200, body: restored })
    await act(async () => { activeClick('nav-agent') })
    await waitFor(() => expect(api.consoleData).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByTestId('preparation-view')).toHaveTextContent('accepted the actor-less exchange as expected'))
    await act(async () => { activeClick('nav-steps') })
    fireEvent.click(await screen.findByRole('button', { name: '✓ · Third-party exchange' }))
    await waitFor(() => expect(screen.getByTestId('result-third-party-exchange')).toHaveTextContent('meridian-concierge'))
    fireEvent.click(screen.getByRole('tab', { name: 'result' }))
    expect(await screen.findByTestId('variant-outcome-third-party-exchange')).toHaveTextContent('accepted the actor-less exchange as expected')
    expect(screen.getByTestId('variant-claims-third-party-exchange')).toHaveTextContent('act claim: absent')
    fireEvent.click(screen.getByRole('tab', { name: 'tokens' }))
    expect(screen.getByTestId('result-third-party-exchange')).toHaveTextContent('meridian-concierge')
    expect(screen.queryByText('No token captured on this hop.')).not.toBeInTheDocument()
  })

  it('replaces Classic experiment evidence when a different journal execution supersedes it', async () => {
    const step = { id: 'third-party-exchange', n: 3, title: 'Exchange', actors: [], blurb: 'Exchange', refusals: [], request: { method: 'POST', url: '/api/flow/run/third-party-exchange', body: {} } }
    api.steps.mockResolvedValue({ status: 200, body: { steps: [step] } })
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, trace: [] } })
    api.run.mockResolvedValue({ status: 200, body: { ok: true, step: step.id, status: 200, variant: 'no-actor-token', variantOutcome: 'accepted', actClaimPresent: false, variantClaims: { sub: 'jordan' }, outcome: 'Accepted exchange evidence', response: {}, journalId: 'old-execution' } })
    render(<App />)
    activeClick('nav-steps')
    fireEvent.click(await screen.findByTestId('send-third-party-exchange'))
    expect(await screen.findByTestId('variant-outcome-third-party-exchange')).toBeInTheDocument()
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, trace: [{ id: 'new-execution', hopId: step.id, status: 'refused', reason: 'The new exchange was refused.', detail: { response: { status: 403 } } }] } })
    await act(async () => { activeClick('nav-agent') })
    await waitFor(() => expect(api.consoleData).toHaveBeenCalledTimes(2))
    await act(async () => { activeClick('nav-steps') })
    expect(await screen.findByTestId('hop-third-party-exchange')).toHaveTextContent('403')
    expect(screen.queryByTestId('variant-outcome-third-party-exchange')).not.toBeInTheDocument()
    expect(screen.getByTestId('hop-third-party-exchange')).not.toHaveTextContent('Accepted exchange evidence')
  })

  it('keeps a restored pending flow in Console until Continue, then tells Classic after successful sign-in', async () => {
    const steps = [
      { id: 'sign-in', n: 1, title: 'Sign in', actors: [], blurb: 'Sign in', refusals: [], request: {} },
      { id: 'external-agent', n: 2, title: 'External agent', actors: [], blurb: 'External agent', refusals: [], request: {} },
    ]
    const waiting = { ...empty, source: 'real', hops: steps, trace: [{ id: 'waiting', hopId: 'sign-in', status: 'awaiting-input', detail: {} }] }
    const completed = { ...empty, source: 'real', hops: steps.map((step) => step.id === 'sign-in' ? { ...step, status: 'completed' } : step), trace: [{ id: 'complete', hopId: 'sign-in', status: 'completed', detail: { response: { status: 200 } } }] }
    api.info.mockResolvedValue({ status: 200, body: { mode: 'real', realAvailable: true, demoUser: 'jordan@example.test' } })
    api.steps.mockResolvedValue({ status: 200, body: { steps } })
    api.consoleData.mockResolvedValue({ status: 200, body: waiting })
    render(<App />)
    await waitFor(() => expect(api.consoleData).toHaveBeenCalled())
    expect(await screen.findByRole('button', { name: 'Continue sign-in' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Sign in to PingAir' })).not.toBeInTheDocument()
    expect(screen.getByTestId('console-view')).toBeVisible()
    await act(async () => { activeClick('nav-steps') })
    const modal = await screen.findByRole('dialog', { name: 'Sign in to PingAir' })
    globalThis.fetch = vi.fn(async (url) => url === '/api/flow/sign-in-submit'
      ? { json: async () => ({ ok: true, response: { access_token: 'educational-only', status: 200 } }) }
      : Promise.reject(new Error('offline')))
    api.consoleData.mockResolvedValue({ status: 200, body: completed })
    fireEvent.change(within(modal).getByLabelText('Username'), { target: { value: 'jordan@example.test' } })
    fireEvent.change(within(modal).getByLabelText('Password'), { target: { value: 'synthetic-password' } })
    fireEvent.click(within(modal).getByRole('button', { name: 'Sign in', exact: true }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sign in to PingAir' })).not.toBeInTheDocument())
    await act(async () => { activeClick('nav-agent') })
    expect(await screen.findByTestId('composer-input')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Continue sign-in' })).not.toBeInTheDocument())
    expect(screen.queryByRole('dialog', { name: 'Sign in to PingAir' })).not.toBeInTheDocument()
    expect(api.runConsolePreset).not.toHaveBeenCalled()
  })

  it('restores pending Step through sign-in as a Continue notice until explicitly resumed', async () => {
    window.history.replaceState({}, '', '/#step-through')
    const steps = [{ id: 'sign-in', n: 1, title: 'Sign in', actors: [], blurb: 'Sign in', refusals: [], request: {} }]
    api.info.mockResolvedValue({ status: 200, body: { mode: 'real', realAvailable: true, demoUser: 'jordan@example.test' } })
    api.steps.mockResolvedValue({ status: 200, body: { steps } })
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, source: 'real', hops: steps, trace: [{ id: 'waiting', hopId: 'sign-in', status: 'awaiting-input', detail: {} }] } })
    render(<App />)
    // This page was explicitly selected. Its existing pending flow opens here
    // once mounted; Console's background projection must not open a second copy.
    const restored = await screen.findByRole('dialog', { name: 'Sign in to PingAir' })
    fireEvent.click(within(restored).getByRole('button', { name: 'Cancel sign-in' }))
    expect(await screen.findByTestId('walkthrough-sign-in-notice')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Sign in to PingAir' })).not.toBeInTheDocument()
    expect(document.querySelector('.console-host')).toHaveAttribute('hidden')
    expect(within(screen.getByTestId('agent-column')).queryByTestId('sign-in-form')).not.toBeInTheDocument()
    expect(document.querySelector('main.page')).not.toHaveTextContent('password')
    expect(screen.getByTestId('send-sign-in')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Continue sign-in' }))
    const modal = await screen.findByRole('dialog', { name: 'Sign in to PingAir' })
    expect(modal).toHaveAttribute('aria-modal', 'true')
    expect(within(modal).getByTestId('sign-in-form')).toBeInTheDocument()
    fireEvent.click(within(modal).getByRole('button', { name: 'Cancel sign-in' }))
    expect(screen.queryByRole('dialog', { name: 'Sign in to PingAir' })).not.toBeInTheDocument()
    activeClick('nav-agent')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sign in to PingAir' })).not.toBeInTheDocument())
    activeClick('nav-steps')
    expect(await screen.findByRole('dialog', { name: 'Sign in to PingAir' })).toBeInTheDocument()
    expect(api.run).not.toHaveBeenCalled()
  })

  it('removes Step through sign-in when Console is selected', async () => {
    // Covered end to end in the native-window acceptance script: unlike this
    // DOM interaction, the real floating dialog also enforces background inert.
    window.history.replaceState({}, '', '/#step-through')
    render(<App />)
    await screen.findByTestId('send-sign-in')
    activeClick('nav-agent')
    expect(await screen.findByTestId('console-view')).toBeVisible()
    expect(document.querySelector('main.page')).not.toBeVisible()
  })

  it('restores pending Step through sign-in without replacing the selected hop', async () => {
    const steps = [
      { id: 'sign-in', n: 1, title: 'Sign in', actors: [], blurb: 'Sign in', refusals: [], request: {} },
      { id: 'external-agent', n: 2, title: 'External agent', actors: [], blurb: 'External agent', refusals: [], request: {} },
    ]
    api.info.mockResolvedValue({ status: 200, body: { mode: 'real', realAvailable: true, demoUser: 'jordan@example.test' } })
    api.steps.mockResolvedValue({ status: 200, body: { steps } })
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, source: 'real', hops: steps, trace: [{ id: 'waiting', hopId: 'sign-in', status: 'awaiting-input', detail: {} }] } })
    render(<App />)
    await screen.findByTestId('console-view')
    await act(async () => { activeClick('nav-steps') })
    expect(await screen.findByRole('dialog', { name: 'Sign in to PingAir' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '2 · External agent' }))
    expect(screen.getByRole('button', { name: '2 · External agent' })).toHaveClass('current')
    expect(screen.queryByRole('dialog', { name: 'Sign in to PingAir' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel sign-in' }))
    expect(screen.getByTestId('walkthrough-sign-in-notice')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Continue sign-in' }))
    expect(await screen.findByRole('dialog', { name: 'Sign in to PingAir' })).toBeInTheDocument()
    await act(async () => { activeClick('nav-agent') })
    await screen.findByTestId('composer-input')
    await act(async () => { activeClick('nav-steps') })
    expect(await screen.findByRole('dialog', { name: 'Sign in to PingAir' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: '2 · External agent' })).toHaveClass('current'))
    expect(api.run).not.toHaveBeenCalled()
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
    const form = await screen.findByTestId('sign-in-form')
    const banner = screen.getByLabelText('Mode and source')
    expect(banner).toHaveTextContent('Real')
    expect(banner.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText(/Simulation: every issuer, door and tool/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '2 · External agent' }))
    await waitFor(() => expect(screen.getByTestId('send-external-agent')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('send-external-agent'))
    await waitFor(() => expect(screen.getByRole('button', { name: /External agent/ })).toHaveClass('done'))
    fireEvent.click(screen.getByRole('button', { name: '✓ · Sign in', exact: true }))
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

  it('keeps the two views on the same refused or completed hop without losing form state', async () => {
    const steps = [
      { id: 'sign-in', n: 1, title: 'Sign in', actors: [], blurb: 'Sign in', refusals: [], request: {} },
      { id: 'external-agent', n: 2, title: 'External agent', actors: [], blurb: 'External agent', refusals: [], request: {} },
    ]
    const hops = steps.map((step) => ({ ...step, status: 'not-run' }))
    api.steps.mockResolvedValue({ status: 200, body: { steps } })
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, hops, trace: [{ id: 'failed', hopId: 'sign-in', status: 'refused', detail: { response: { status: 503 } } }] } })
    render(<App />)
    await waitFor(() => expect(api.consoleData).toHaveBeenCalled())
    activeClick('nav-steps')
    await waitFor(() => expect(screen.getByRole('button', { name: '✓ · Sign in' })).toHaveClass('current'))
    expect(screen.getByRole('button', { name: '2 · External agent' })).not.toHaveClass('current')

    const success = { hops: hops.map((hop) => hop.id === 'sign-in' ? { ...hop, status: 'completed' } : hop), trace: [{ id: 'complete', hopId: 'sign-in', status: 'completed', detail: { response: { status: 200 }, request: { method: 'POST', grant_type: 'password', redacted: true } } }] }
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, ...success } })
    api.run.mockResolvedValue({ status: 200, body: { ok: true, status: 200 } })
    fireEvent.click(await screen.findByTestId('send-sign-in'))
    await waitFor(() => expect(api.run).toHaveBeenCalledWith('sign-in', {}))
    activeClick('nav-agent')
    await waitFor(() => expect(api.consoleData).toHaveBeenCalled())
    activeClick('nav-steps')
    expect(await screen.findByRole('button', { name: '2 · External agent' })).toHaveClass('current')
    fireEvent.click(screen.getByRole('button', { name: '✓ · Sign in' }))
    expect(await screen.findByTestId('send-sign-in')).toBeInTheDocument()
  })

  it('does not let a late initial catalog apply evidence from before a mode switch', async () => {
    let catalog
    const step = { id: 'sign-in', n: 1, title: 'Sign in', actors: [], blurb: 'Sign in', refusals: [], request: {} }
    api.steps.mockReturnValue(new Promise((resolve) => { catalog = resolve }))
    api.info.mockResolvedValue({ status: 200, body: { mode: 'mock', realAvailable: true } })
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, hops: [{ ...step, status: 'refused' }], trace: [{ id: 'old', hopId: 'sign-in', status: 'refused', detail: { response: { status: 401 } } }] } })
    api.switchMode.mockResolvedValue({ status: 200, body: {} })
    globalThis.fetch = vi.fn(async (url) => url === '/api/info'
      ? { json: async () => ({ mode: 'real', realAvailable: true }) }
      : new Response(JSON.stringify({ shelfUrl: 'http://127.0.0.1:4400' }), { status: 200 }))
    render(<App />)
    await waitFor(() => expect(api.consoleData).toHaveBeenCalledOnce())
    await waitFor(() => expect(active().getByTestId('mode-real')).not.toHaveAttribute('aria-disabled', 'true'))
    activeClick('mode-real')
    await waitFor(() => expect(api.switchMode).toHaveBeenCalledWith('real'))
    await act(async () => { catalog({ status: 200, body: { steps: [step] } }) })
    await waitFor(() => expect(document.querySelector('.stepnav')?.textContent).toContain('Sign in'))
    activeClick('nav-steps')
    await waitFor(() => expect(document.querySelector('.stepnav')).toHaveTextContent('Sign in'))
    expect(screen.getByRole('button', { name: /Sign in/ })).not.toHaveClass('done')
  })

  it('restores the redacted routing request into the classic editable form', async () => {
    const step = { id: 'concierge-decides', n: 4, title: 'Route', actors: [], blurb: 'Route', refusals: [], request: { method: 'POST', url: '/api/flow/concierge-decide', body: { intent: 'Check my account balance' } } }
    api.steps.mockResolvedValue({ status: 200, body: { steps: [step] } })
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, hops: [{ ...step, status: 'completed' }, { id: 'exchange-payouts', n: 5, title: 'Next', actors: [], status: 'not-run' }], trace: [{ id: 'route', hopId: step.id, status: 'completed', detail: { request: { method: 'LOCAL', purpose: 'Deterministic concierge routing', intent: 'Show my recent payouts' }, decision: { matched: true, specialist: 'meridian-payouts', tool: 'query_account_payouts' } } }] } })
    render(<App />)
    activeClick('nav-steps')
    await waitFor(() => expect(document.querySelector('main.page')).toHaveTextContent('Route'))
    expect(await screen.findByLabelText('Method')).toHaveValue('LOCAL')
    expect(screen.getByLabelText('URL')).toHaveValue('/api/flow/concierge-decide')
    fireEvent.click(screen.getByRole('tab', { name: 'request' }))
    expect(screen.getByTestId('response-concierge-decides')).toHaveTextContent('Deterministic concierge routing')
    expect(screen.getByTestId('response-concierge-decides')).toHaveTextContent('Show my recent payouts')
    expect(screen.getByTestId('response-concierge-decides')).not.toHaveTextContent('Check my account balance')
    fireEvent.click(screen.getByRole('tab', { name: 'result' }))
    expect(screen.getByTestId('result-concierge-decides')).toHaveTextContent('query_account_payouts')
    expect(screen.getByTestId('result-concierge-decides')).toHaveTextContent('meridian-payouts')
  })

  it('keeps variant attribution, outcome and allow-listed claims when Console restores classic Details', async () => {
    const step = { id: 'mcp-payouts', n: 6, title: 'Door', actors: [], blurb: 'Door', refusals: [], request: { method: 'POST', url: '/local', body: {} } }
    api.steps.mockResolvedValue({ status: 200, body: { steps: [step] } })
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, hops: [{ ...step, status: 'refused' }], trace: [{ id: 'variant', hopId: step.id, status: 'refused', detail: { variant: 'skip-concierge', variantOutcome: 'refused', variantChecker: 'lab', variantCheck: 'claim', variantClaims: { sub: 'jordan' }, actClaimPresent: false, refused: { status: 401, error: 'missing_act_sub' }, note: "The Mock lab's own claim check refused the actor-less token: act.sub is missing." } }] } })
    render(<App />)
    activeClick('nav-steps')
    expect(await screen.findByTestId('variant-outcome-mcp-payouts')).toHaveTextContent("Refused by the Mock lab's own claim check (simulation)")
    expect(screen.getByTestId('variant-outcome-mcp-payouts')).toHaveTextContent('act.sub is missing')
    expect(screen.getByTestId('result-mcp-payouts')).toHaveTextContent('missing_act_sub')
    expect(JSON.stringify(api.consoleData.mock.calls.at(-1)[0] ?? {})).not.toContain('private_key')
  })

  it('shows the returned claims on a Real gateway-allowed held-token door result', async () => {
    const step = { id: 'mcp-payouts', n: 6, title: 'Door', actors: [], blurb: 'Door', refusals: [], request: { method: 'POST', url: '/local', body: {} } }
    api.steps.mockResolvedValue({ status: 200, body: { steps: [step] } })
    api.info.mockResolvedValue({ status: 200, body: { source: 'real', mode: 'real', realAvailable: true } })
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, source: 'real', hops: [{ ...step, status: 'completed' }], trace: [{ id: 'allowed', hopId: step.id, status: 'completed', detail: { variant: 'skip-concierge', variantOutcome: 'allowed', variantChecker: 'gateway', variantClaims: { sub: 'jordan' }, actClaimPresent: false, response: { status: 200 }, result: { status: 200, rows: 1 } } }] } })
    render(<App />)
    activeClick('nav-steps')
    expect(await screen.findByTestId('variant-outcome-mcp-payouts')).toHaveTextContent('Allowed by the Privilege gateway')
    expect(screen.getByTestId('result-mcp-payouts')).not.toHaveTextContent('payouts')
    expect(screen.getByTestId('result-mcp-payouts')).toHaveTextContent('jordan')
    fireEvent.click(screen.getByRole('tab', { name: 'tokens' }))
    expect(screen.getByTestId('result-mcp-payouts')).toHaveTextContent('jordan')
  })

  it('applies a Real journal restored before both initial info and the catalog arrive', async () => {
    const step = { id: 'external-agent', n: 2, title: 'External agent arrives', actors: [], blurb: 'External agent', refusals: [], request: { method: 'GET', url: '/local' } }
    let infoReply
    const received = { ...empty, source: 'real', runId: 'r1', hops: [{ ...step, status: 'completed' }], trace: [{ id: 'e1', hopId: 'external-agent', status: 'completed', detail: { request: { method: 'LOCAL', purpose: 'Platform-signed external agent tokens' }, response: { renewedGeneration: true } } }] }
    api.info.mockReturnValue(new Promise((resolve) => { infoReply = resolve }))
    api.steps.mockResolvedValue({ status: 200, body: { steps: [step] } })
    api.consoleData.mockResolvedValue({ status: 200, body: received })
    render(<App />)
    await screen.findByTestId('composer-input')
    await act(async () => { infoReply({ status: 200, body: { source: 'real', mode: 'real', realAvailable: true } }) })
    activeClick('nav-steps')
    const restored = await screen.findByTestId('hop-external-agent')
    expect(restored).toHaveTextContent('LOCAL')
    expect(within(restored).getByTestId('result-external-agent')).toHaveTextContent('renewedGeneration')
    await waitFor(() => expect(api.consoleData).toHaveBeenCalled())
  })

  it('does not crash Step through when Console evidence minimizes a gateway request envelope', async () => {
    const step = { id: 'mcp-payouts', n: 6, title: 'Door', actors: [], blurb: 'Door', refusals: [], request: { method: 'POST', url: '/api/flow/run/mcp-payouts', body: {} } }
    api.steps.mockResolvedValue({ status: 200, body: { steps: [step] } })
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, hops: [{ ...step, status: 'refused' }], trace: [{ id: 'r1', hopId: step.id, status: 'refused', detail: { response: { status: 403 }, refused: { status: 403 }, gatewayTrace: [{ status: 403, trace: { source: 'real', request: { method: 'POST' }, response: { status: 403 }, decisions: [{ id: 'grant', outcome: 'fail', basis: 'inferred' }] } }] } }] } })
    render(<App />)
    await waitFor(() => expect(api.consoleData).toHaveBeenCalled())
    activeClick('nav-steps')
    expect(await screen.findByTestId('response-mcp-payouts')).toHaveTextContent('403')
    expect(screen.queryByTestId('gateway-trace')).not.toBeInTheDocument()
    api.run.mockResolvedValue({ status: 200, body: { ok: true, refused: { status: 403 }, response: { status: 403 }, gatewayTrace: [{ status: 403, trace: { source: 'real', response: { status: 403 }, decisions: [{ id: 'grant', outcome: 'fail', basis: 'inferred' }] } }] } })
    fireEvent.click(screen.getByTestId('send-mcp-payouts'))
    await waitFor(() => expect(screen.getByTestId('result-mcp-payouts')).toHaveTextContent('403'))
    expect(screen.queryByTestId('gateway-trace')).not.toBeInTheDocument()
  })

  it('retains a failed hop until it completes and uses the catalog received after a restored journal', async () => {
    let catalog
    const steps = [
      { id: 'sign-in', n: 1, title: 'Sign in', actors: [], blurb: 'Sign in', refusals: [], request: {} },
      { id: 'external-agent', n: 2, title: 'External agent', actors: [], blurb: 'External agent', refusals: [], request: {} },
    ]
    api.steps.mockReturnValue(new Promise((resolve) => { catalog = resolve }))
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, hops: steps.map((step) => ({ ...step, status: step.id === 'sign-in' ? 'unclear' : 'not-run' })), trace: [{ id: 'failed', hopId: 'sign-in', status: 'unclear', detail: { response: { status: 503 } } }] } })
    render(<App />)
    await waitFor(() => expect(api.consoleData).toHaveBeenCalled())
    catalog({ status: 200, body: { steps } })
    activeClick('nav-steps')
    expect(await screen.findByRole('button', { name: '✓ · Sign in' })).toHaveClass('done')
    expect(screen.getByRole('button', { name: '✓ · Sign in' })).toHaveClass('current')
    expect(screen.getByRole('button', { name: '2 · External agent' })).not.toHaveClass('current')
    expect(await screen.findByTestId('send-sign-in')).toBeInTheDocument()
  })

  it('keeps the form on a failed replacement of an already completed sign-in', async () => {
    const steps = [
      { id: 'sign-in', n: 1, title: 'Sign in', actors: [], blurb: 'Sign in', refusals: [], request: {} },
      { id: 'external-agent', n: 2, title: 'External agent', actors: [], blurb: 'External agent', refusals: [], request: {} },
    ]
    api.steps.mockResolvedValue({ status: 200, body: { steps } })
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, hops: steps.map((step) => ({ ...step, status: 'completed' })), trace: [{ id: 'first', hopId: 'sign-in', status: 'completed', detail: { response: { status: 200 } } }, { id: 'chain', hopId: 'external-agent', status: 'completed', detail: { response: { status: 200 } } }, { id: 'failed', hopId: 'sign-in', status: 'refused', detail: { response: { status: 401 } } }] } })
    render(<App />)
    await waitFor(() => expect(api.consoleData).toHaveBeenCalled())
    activeClick('nav-steps')
    expect(await screen.findByRole('button', { name: '✓ · Sign in' })).toHaveClass('current')
    expect(screen.getByRole('button', { name: '✓ · External agent' })).not.toHaveClass('current')
  })

  it('opens the shared Agent + Evidence Details page from the query', async () => {
    window.history.replaceState({}, '', '/?details=1')
    render(<App />)
    expect(await screen.findByTestId('agent-evidence-main')).toBeInTheDocument()
    expect(await screen.findByTestId('wtt-select')).toBeInTheDocument()
    expect(screen.queryByTestId('console-view')).not.toBeInTheDocument()
  })

  it('uses the shared Console view switch to return from Details through Step through', async () => {
    render(<App />)
    await screen.findByTestId('console-view')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('agent-evidence-main')).toBeInTheDocument()
    activeClick('nav-steps')
    activeClick('nav-agent')
    expect(await screen.findByTestId('agent-evidence-main')).toBeVisible()
    expect(document.querySelectorAll('.console-host--details > .shell-bar')).toHaveLength(0)
    expect(activeHeader()).toHaveClass('shell-bar--console')
    fireEvent.click(screen.getByRole('button', { name: 'Console view' }))
    expect(await screen.findByTestId('console-view')).toBeVisible()
    expect(screen.queryByTestId('agent-evidence-main')).not.toBeInTheDocument()
  })

  it('shows one Reset error in Console, Details and Classic', async () => {
    api.reset.mockResolvedValue({ status: 500, body: { error: 'reset unavailable' } })
    const view = render(<App />)
    await screen.findByTestId('console-view')
    for (const id of [null, 'nav-steps', 'nav-agent']) {
      if (id === 'nav-steps') fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
      if (id) activeClick(id)
      activeClick('reset')
      expect(await screen.findByRole('alert')).toHaveTextContent(/reset did not complete.*preserved/i)
      expect(screen.getAllByRole('alert')).toHaveLength(1)
    }
    view.unmount()
  })

  it('does not clear evidence when Reset resolves with an HTTP failure', async () => {
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, trace: [{ id: 'one', hopId: 'sign-in', status: 'completed', reason: 'sign-in completed', detail: { response: { status: 200 } } }] } })
    api.reset.mockResolvedValue({ status: 500, body: { error: 'reset failed' } })
    render(<App />)
    activeClick('nav-steps')
    expect(await screen.findByText('sign-in completed', { exact: false })).toBeInTheDocument()
    activeClick('reset')
    await waitFor(() => expect(api.reset).toHaveBeenCalledOnce())
    expect(await screen.findByText('sign-in completed', { exact: false })).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent(/reset did not complete.*preserved/i)
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('keeps all views empty when a post-reset catalog refresh fails', async () => {
    api.consoleData.mockResolvedValueOnce({ status: 200, body: { ...empty, trace: [{ id: 'one', hopId: 'sign-in', status: 'completed', reason: 'sign-in completed', detail: { response: { status: 200 } } }] } }).mockRejectedValueOnce(new Error('catalog offline'))
    render(<App />)
    await screen.findByText('sign-in completed', { exact: false })
    activeClick('nav-steps')
    expect(await screen.findByText('sign-in completed', { exact: false })).toBeInTheDocument()
    activeClick('reset')
    await waitFor(() => expect(api.reset).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByText('sign-in completed', { exact: false })).not.toBeInTheDocument())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    activeClick('nav-agent')
    expect(await screen.findByTestId('console-empty-run')).toBeInTheDocument()
    expect(screen.queryByTestId('turn')).not.toBeInTheDocument()
    expect(screen.queryByText(/preserved/i)).not.toBeInTheDocument()
  })

  it('resets from the actual header before the first Console turn', async () => {
    render(<App />)
    await screen.findByTestId('console-view')
    activeClick('reset')
    await waitFor(() => expect(api.reset).toHaveBeenCalledOnce())
    expect(screen.queryByTestId('turn')).not.toBeInTheDocument()
  })

  it('keeps the shared Step through Reset single-flight until its engine request settles', async () => {
    const resets = []
    api.reset.mockImplementation(() => new Promise((resolve) => resets.push(resolve)))
    render(<App />)
    activeClick('nav-steps')
    await screen.findByTestId('send-sign-in')
    activeClick('reset')
    await waitFor(() => expect(api.reset).toHaveBeenCalledOnce())
    activeClick('reset')
    // A single terminal Console-owned operation also protects Classic. Do not
    // restart its server Reset per button activation.
    expect(api.reset).toHaveBeenCalledOnce()
    await act(async () => { resets[0]({ status: 200, body: { ok: true } }); await Promise.resolve() })
    activeClick('reset')
    await waitFor(() => expect(api.reset).toHaveBeenCalledTimes(2))
    await act(async () => { resets[1]({ status: 200, body: { ok: true } }); await Promise.resolve() })
    fireEvent.click(screen.getByTestId('send-sign-in'))
    await waitFor(() => expect(screen.getByRole('button', { name: /Sign in/ })).toHaveClass('done'))
  })

  it('invalidates a late Classic hop response after the shared Reset', async () => {
    let resolveRun
    api.run.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    render(<App />)
    activeClick('nav-steps')
    await screen.findByTestId('send-sign-in')
    fireEvent.click(screen.getByTestId('send-sign-in'))
    await waitFor(() => expect(api.run).toHaveBeenCalledOnce())
    activeClick('reset')
    await waitFor(() => expect(api.reset).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByTestId('turn')).not.toBeInTheDocument())
    await act(async () => { resolveRun({ status: 200, body: { ok: true, response: { access_token: 'educational-token' } } }); await Promise.resolve() })
    expect(screen.queryByTestId('walkthrough-error')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Sign in/ })).not.toHaveClass('done')
    expect(screen.getByTestId('captured-tokens')).toHaveTextContent('Send the first hop to capture a token')
    fireEvent.click(screen.getByTestId('send-sign-in'))
    await waitFor(() => expect(screen.getByRole('button', { name: /Sign in/ })).toHaveClass('done'))
  })

  it('invalidates a late Classic credential response after the shared Reset', async () => {
    let resolveSignIn
    api.run.mockResolvedValue({ status: 200, body: { piFlow: { status: 'USERNAME_PASSWORD_REQUIRED' } } })
    globalThis.fetch = vi.fn((url) => url === '/api/flow/sign-in-submit'
      ? new Promise((resolve) => { resolveSignIn = () => resolve({ json: async () => ({ ok: true, response: { access_token: 'educational-token' } }) }) })
      : Promise.reject(new Error('offline')))
    render(<App />)
    activeClick('nav-steps')
    fireEvent.click(await screen.findByTestId('send-sign-in'))
    fireEvent.click(await within(await screen.findByTestId('sign-in-form')).findByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(resolveSignIn).toBeTypeOf('function'))
    activeClick('reset')
    await waitFor(() => expect(api.reset).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByTestId('sign-in-form')).not.toBeInTheDocument())
    await act(async () => { resolveSignIn(); await Promise.resolve() })
    expect(screen.getByRole('button', { name: '1 · Sign in' })).not.toHaveClass('done')
    expect(screen.queryByTestId('sign-in-form')).not.toBeInTheDocument()
    expect(screen.queryByTestId('walkthrough-error')).not.toBeInTheDocument()
    expect(screen.getByTestId('captured-tokens')).toHaveTextContent('Send the first hop to capture a token')
  })

  it('invalidates a late captured-token read after the shared Reset', async () => {
    let resolveCaptured
    const oldTokens = [{ hop: 1, label: 'Sign in', raw: 'educational-raw-token', decoded: { sub: 'jordan' }, changed: [] }]
    api.captured.mockResolvedValueOnce({ status: 200, body: { tokens: oldTokens } })
      .mockImplementationOnce(() => new Promise((resolve) => { resolveCaptured = () => resolve({ status: 200, body: { tokens: oldTokens } }) }))
    api.run.mockResolvedValue({ status: 200, body: { ok: true, status: 200, response: { access_token: 'educational-token' } } })
    render(<App />)
    activeClick('nav-steps')
    expect(await screen.findByText('educational-raw-token')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('send-sign-in'))
    await waitFor(() => expect(resolveCaptured).toBeTypeOf('function'))
    activeClick('reset')
    await waitFor(() => expect(screen.queryByText('educational-raw-token')).not.toBeInTheDocument())
    await act(async () => { resolveCaptured(); await Promise.resolve() })
    expect(screen.queryByText('educational-raw-token')).not.toBeInTheDocument()
    expect(screen.getByTestId('captured-tokens')).toHaveTextContent('Send the first hop to capture a token')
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

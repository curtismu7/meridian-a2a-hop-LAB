import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import PreparationView, { createPreparationStore } from './PreparationView.jsx'
import { cast } from '../cast.js'
import { evidenceForTrace } from '../../../server/src/preparationEvidence.js'
import { tokensOf } from '../agent-run/tokenChain.js'
import { api } from '../api.js'

vi.mock('../api.js', () => ({ api: { consoleData: vi.fn(), runConsolePreset: vi.fn(), run: vi.fn(), reset: vi.fn(), signInSubmit: vi.fn(), saveRecording: vi.fn() } }))
const flowEdges = vi.hoisted(() => vi.fn())
vi.mock('@xyflow/react', async (load) => {
  const actual = await load()
  return { ...actual, ReactFlow: (props) => { flowEdges(props.edges); return createElement(actual.ReactFlow, props) } }
})
const categories = [
  { id: 'concierge-intents', title: 'Concierge intents', prompts: [{ id: 'recent-payouts', intent: 'Show my recent payouts', run: { step: 'concierge-decides' } }, { id: 'guest-payment', intent: 'Take a guest payment', run: { step: 'concierge-decides' } }] },
  { id: 'refusal-cases', title: 'Existing refusal cases', prompts: [{ id: 'unknown-iss', label: 'Unknown issuer', run: { step: 'third-party-exchange' } }] },
]
const empty = { source: 'mock', runId: 'g1', hops: [{ id: 'delegation-chain', n: 7, title: 'Delegation chain', actors: [] }], trace: [], promptCategories: categories, tokens: [] }
const completedToken = { id: 'captured-1', hopId: 'sign-in', role: 'person', redacted: true, raw: null, claims: { iss: 'https://issuer.example', sub: 'jordan' } }
const completed = { ...empty, tokens: [completedToken], trace: [{ id: 's1', hopId: 'sign-in', status: 'completed', detail: { request: { method: 'POST', grant_type: 'password', redacted: true }, response: { status: 200 } }, tokens: [completedToken] }] }
const runBody = (result, overrides = {}) => ({ ...result, ...(result.pending ? {} : { journalIds: result.executed || [] }), ...overrides })
const resetShell = (resetRef) => ({ onReset: () => resetRef?.current?.() })

beforeEach(() => {
  // Reduced motion fills a picked preset immediately; retain the existing send, draft and outcome assertions.
  window.matchMedia = (query) => ({ matches: query === '(prefers-reduced-motion: reduce)', media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  vi.clearAllMocks(); api.consoleData.mockResolvedValue({ status: 200, body: empty }); localStorage.clear(); sessionStorage.clear(); window.history.replaceState({}, '', '/'); document.documentElement.lang = 'en'
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.useRealTimers(); globalThis.IS_REACT_ACT_ENVIRONMENT = true })

describe('Console first preparation', () => {
  it('Details uses the six lab names and the airline brand rather than generic Mock actors or a shell acronym', async () => {
    render(<PreparationView source="mock" shellBar={{ brand: { mark: 'PA', name: 'PingAir A2A, one hop at a time' } }} onReset={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('evidence-starter')).toHaveTextContent('Northbridge identity issuer')
    expect(screen.getByTestId('evidence-starter')).toHaveTextContent('PingAir payouts specialist')
    expect(screen.getByTestId('evidence-starter')).toHaveTextContent('Privilege door')
    expect(screen.queryByTestId('starter-actor-browser')).not.toBeInTheDocument()
    expect([...document.querySelectorAll('.ev-starter__cast > li > span:last-child')].map((item) => item.textContent)).toEqual(['Jordan Ellis', 'Northbridge Agents', 'Northbridge identity issuer', 'PingAir concierge', 'PingAir payouts specialist', 'Privilege door'])
    expect(screen.getByTestId('shell-brand')).toHaveTextContent('PingAir A2A, one hop at a time')
  })

  it('retains one named main in standalone Details and on returning to Console', async () => {
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show details' }))
    expect(await screen.findByRole('main', { name: 'Agent and evidence' })).toBe(screen.getByTestId('preparation-view'))
    expect(screen.getAllByRole('main')).toHaveLength(1)
    expect(screen.getByTestId('preparation-view')).toHaveAttribute('tabindex', '-1')
    fireEvent.click(screen.getByRole('button', { name: 'Console view' }))
    await waitFor(() => expect(screen.getByRole('main')).toBe(screen.getByTestId('console-view')))
    expect(screen.getAllByRole('main')).toHaveLength(1)
  })

  it('keeps Console usable while the catalog has not loaded', async () => {
    api.consoleData.mockResolvedValue({ status: 200, body: { source: 'mock', hops: [], trace: [] } })
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    expect(await screen.findByTestId('console-view')).toBeInTheDocument()
    expect(screen.getByTestId('composer-input')).toBeInTheDocument()
    expect(document.querySelectorAll('.console-journey > li')).toHaveLength(4)
  })

  it('renders the lab-named request actors before a run, with Poppy explicitly disabled', async () => {
    const source = readFileSync('src/preparation/PreparationView.jsx', 'utf8')
    expect(source).toMatch(/graph=\{graph\}[^>]*poppyFlow=\{false\}/)
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    await screen.findByTestId('topology-canvas')
    await waitFor(() => expect(document.querySelectorAll('[data-testid="topology-canvas"] [data-testid^="tp-node-"]')).toHaveLength(6))
    // Preserve diagram-studio's supplied positions and protocol actors. Stripping
    // these made the run append duplicate neutral actors and reflow the graph.
    expect(source).not.toMatch(/map\(\(\{ id, x, y, \.\.\.node \}\)/)
    expect(source).toContain("'payouts-mcp'")
    expect(source).toContain("external: cast.platform")
    expect(source).toContain("'payouts-door'")
    // A static graph has no speculative request arrows. Only reported hops add routes.
    await waitFor(() => expect(flowEdges).toHaveBeenLastCalledWith([]))
    const labels = [...document.querySelectorAll('[data-testid="topology-canvas"] [data-testid^="tp-node-"]')].map((node) => node.textContent)
    expect(labels.some((text) => text.includes('Jordan Ellis'))).toBe(true)
    expect(labels.some((text) => text.includes('Northbridge Agents'))).toBe(true)
    expect(labels.some((text) => text.includes('Northbridge identity issuer'))).toBe(true)
    expect(labels.some((text) => text.includes('PingAir concierge'))).toBe(true)
    expect(labels.some((text) => text.includes('PingAir payouts specialist'))).toBe(true)
    expect(labels.some((text) => text.includes('Privilege door'))).toBe(true)
    expect(labels.join('\n')).not.toContain('Poppy')
    expect(labels.join('\n')).not.toContain('Personal agent')
    expect(document.querySelector('[data-testid="console-empty-run"]').textContent).toMatch(/Only the steps the run actually reports/)
  })

  it('joins the six-hop journal to the supplied actors without duplicate or neutral cards', async () => {
    const entries = ['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts', 'mcp-payouts'].map((hopId, index) => ({ id: `hop-${index}`, hopId, status: 'completed', detail: {} }))
    const hops = ['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts', 'mcp-payouts'].map((id, n) => ({ id, n: n + 1, title: `Lab hop ${n + 1}` }))
    api.consoleData.mockResolvedValue({ status: 200, body: { ...empty, hops, trace: entries, tokens: [] } })
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    await screen.findByTestId('topology-canvas')
    await waitFor(() => expect(flowEdges).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ id: 'h6' })])))
    const nodes = [...document.querySelectorAll('[data-testid="topology-canvas"] [data-testid^="tp-node-"]')]
    expect(nodes).toHaveLength(6)
    expect(nodes.map((node) => node.getAttribute('data-testid').replace('tp-node-', ''))).toEqual(['jordan', 'external', 'as', 'concierge', 'payouts-door', 'payouts-mcp'])
    expect(nodes.map((node) => node.getAttribute('data-lane'))).toEqual(['browser', 'agent', 'idp', 'a2a', 'privilege', 'mcp'])
  })

  it('choosing a suggestion fills and sends once; unknown typed text posts nothing', async () => {
    let resolveRun
    api.runConsolePreset.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    expect(await screen.findByTestId('wtt-select')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('evidence-starter')).toBeInTheDocument()
    expect(screen.getByTestId('evidence-count')).toHaveTextContent('nothing run yet')
    expect(screen.queryByTestId('step-detail')).not.toBeInTheDocument()
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'A typed draft' } })
    expect(api.runConsolePreset).not.toHaveBeenCalled()
    fireEvent.change(screen.getByTestId('wtt-select'), { target: { value: 'unknown-iss' } })
    expect(screen.getByTestId('composer-input')).toHaveValue('Unknown issuer')
    // Details uses the same preset behavior as Console: fill and send in one selection.
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledTimes(1))
    expect(api.runConsolePreset).toHaveBeenCalledWith('unknown-iss')
    fireEvent.click(screen.getByTestId('composer-send'))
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
    api.runConsolePreset.mockClear()
    fireEvent.click(preset, { detail: 1 })
    fireEvent.click(preset, { detail: 2 })
    expect(screen.getByTestId('composer-input')).toHaveValue('Unknown issuer')
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledWith('unknown-iss'))
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(preset).toHaveAttribute('aria-pressed', 'true'))
    resolveRun({ status: 200, body: runBody({ executed: ['s1'], data: completed }) })
    expect(await screen.findByTestId('turn-answer-text')).toHaveTextContent(/sign-in completed/i)
    expect(screen.queryByTestId('verdict-banner')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('agent-evidence-main')).toBeInTheDocument()
    expect(screen.getByRole('main', { name: 'Agent and evidence' })).toBe(screen.getByTestId('preparation-view'))
    expect(screen.getByTestId('agent-column')).toBe(agentNode)
    expect(screen.getByTestId('composer-input')).toHaveValue('Unknown issuer')
    expect(screen.getByTestId('turn-answer-text')).toHaveTextContent(/sign-in completed/i)
    for (const name of ['sequence', 'reel', 'topology', 'tokens', 'flow']) expect(screen.getByTestId(`evtab-${name}`)).toBeInTheDocument()
    expect(screen.queryByTestId('verdict-banner')).not.toBeInTheDocument()
    expect(screen.getByTestId('evidence-call')).toHaveTextContent('API call')
    expect(screen.getByTestId('step-detail')).toHaveTextContent('Jordan Ellis')
    expect(screen.getByTestId('step-detail')).toHaveTextContent('Northbridge identity issuer')
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Console view' }))
    expect(screen.getByTestId('console-view')).toBeInTheDocument()
    expect(screen.queryByTestId('verdict-banner')).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: 'Existing refusal cases' } })
    await waitFor(() => expect(screen.getByTestId('console-prompt-unknown-iss')).toHaveAttribute('aria-pressed', 'true'))
  })

  it('after restoring a run, a rapid double preset activation sends once without replaying evidence', async () => {
    let resolveRun
    api.consoleData.mockResolvedValue({ status: 200, body: completed })
    api.runConsolePreset.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    expect(await screen.findByTestId('console-prompt-recent-payouts')).toBeInTheDocument()
    expect(await screen.findByTestId('restored-run-note')).toHaveTextContent(/Restored run.*No hop was replayed/i)
    expect(screen.getByTestId('restored-run-note')).toHaveAttribute('data-tone', 'info')
    const css = readFileSync('src/preparation/preparation.css', 'utf8')
    expect(css).toMatch(/\[data-testid="preparation-view"\] > \[data-testid="restored-run-note"\]\[data-tone="info"\]\s*\{[^}]*display:\s*grid;[^}]*border:\s*1px solid var\(--status-info\);[^}]*background:\s*var\(--info-bg\);/s)
    expect(css).toMatch(/@media \(max-width: 600px\)[\s\S]*\[data-testid="restored-run-note"\]\[data-tone="info"\]\s*\{[^}]*padding:\s*4px 8px;[^}]*font-size:\s*11px;/)
    const shell = readFileSync('src/agent-run/console.css', 'utf8')
    expect(shell).toMatch(/@media \(max-width: 600px\)[\s\S]*\.console-host--console > \.shell-bar \.shell-brand,\s*\.console-host--console > \.shell-bar \.shell-bar__nav\s*\{\s*display:\s*none;\s*\}/)
    expect(screen.queryByTestId('turn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('turn-said')).not.toBeInTheDocument()
    const preset = screen.getByTestId('console-prompt-recent-payouts')
    fireEvent.click(preset, { detail: 1 })
    fireEvent.click(preset, { detail: 2 })
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledTimes(1))
    expect(document.querySelectorAll('.turn__said')).toHaveLength(1)
    expect(document.querySelector('.turn__said')).toHaveTextContent('Show my recent payouts')
    expect(api.consoleData).toHaveBeenCalledTimes(1)
    resolveRun({ status: 200, body: runBody({ executed: ['s1'], data: completed }) })
    expect(await screen.findByTestId('turn-answer-text')).toHaveTextContent(/sign-in completed/i)
  })

  it('keeps the introduction compact and never reserves a phone-sized diagram on desktop', async () => {
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    // The supplied desktop graph has two authored rows (y=40 and y=330).
    // Canonical measures their 96px non-heading actor height plus 36px padding
    // (330 + 96 + 36) rather than imposing the former 420px graph-height cap.
    // The shared hook's initial desktop fallback is 240px before measurement.
    await waitFor(() => expect(screen.getByTestId('console-diagram-canvas')).toHaveStyle({ height: '462px' }))
    expect(Number(screen.getByRole('separator', { name: 'Diagram height' }).getAttribute('aria-valuenow'))).toBe(462)
    expect(document.querySelector('.console-summary').textContent.length).toBeLessThan(151)
    const css = readFileSync('src/preparation/preparation.css', 'utf8')
    expect(css).not.toMatch(/\.console-diagram__canvas\s*\{[^}]*min-height:\s*(?:360|400)px/)
    for (const step of document.querySelectorAll('.console-journey > li')) expect(step.textContent.length).toBeLessThan(125)
    expect(await screen.findByTestId('tp-node-jordan')).toHaveAttribute('data-role', 'Signs in once · Never sees a token')
    // React Flow can mark unmeasured jsdom nodes hidden. The browser regression
    // exercises the accessible name; this adapter assertion scopes that contract
    // to its stable actor node rather than another stale render in this suite.
    const jordan = await screen.findByTestId('tp-node-jordan')
    expect(jordan.querySelector('button[aria-label="Jordan Ellis: show details"]')).toBeInTheDocument()
  })

  it('reserves a bounded phone Chat without its duplicate agent header', async () => {
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    await screen.findByTestId('console-view')
    const css = readFileSync('src/agent-run/console.css', 'utf8')
    const stacked = css.match(/@media \(max-width: 1100px\) \{([\s\S]*)/)[1]
    expect(stacked).toMatch(/\.console-grid:not\(\[data-seven-tracks\]\) > \.console-collapsible:not\(\[data-collapsed="true"\]\)\s*\{[^}]*height:\s*var\(--console-panel-height,\s*600px\);/)
    expect(css).toMatch(/\.console-view \[data-flow="console"\] \.agentcol__head \{ display: none; \}/)
    expect(screen.getByTestId('agent-head')).toBeVisible()
  })

  it('has the required four-step guide, illustrative API hosts, shared token viewer, and native Activity/Tokens collapse', async () => {
    api.runConsolePreset.mockResolvedValue({ status: 200, body: runBody({ executed: ['s1'], data: completed }) })
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    await screen.findByTestId('composer-input')
    await waitFor(() => expect(document.querySelector('[aria-label="Active Tokens"]')).not.toBeNull())
    expect(document.querySelectorAll('.console-journey > li')).toHaveLength(4)
    expect(document.querySelector('.console-summary').textContent.length).toBeGreaterThan(20)
    expect(document.querySelector('.console-api-guide').open).toBe(false)
    expect(document.querySelector('.console-api-guide').textContent).toContain('https://issuer.example/as/token')
    for (const name of ['Agent activity', 'Active Tokens']) {
      const panel = document.querySelector(`[aria-label="${name}"]`)
      const toggle = panel.querySelector('.console-collapse')
      expect(panel).toHaveAttribute('data-collapsed', 'false')
      await act(async () => { fireEvent.click(toggle) })
      expect(panel).toHaveAttribute('data-collapsed', 'true')
      await act(async () => { fireEvent.click(toggle) })
      expect(panel).toHaveAttribute('data-collapsed', 'false')
    }
    fireEvent.click(await screen.findByTestId('console-prompt-recent-payouts'))
    await screen.findByTestId('turn-answer-text')
    const activity = document.querySelector('[aria-label="Agent activity"]')
    expect(activity).toHaveAttribute('data-collapsed', 'false')
    await waitFor(() => expect(activity.querySelectorAll('.console-trace__list > li')).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: /Expand step 1/ }))
    expect(document.querySelector('.console-trace .sdp__cols')).toHaveTextContent('Request')
    expect(document.querySelector('.console-trace .sdp__cols')).toHaveTextContent('Response')
    expect(await screen.findByRole('button', { name: 'Pop out step 1' })).toBeInTheDocument()
  })

  it('guest payment shows all six reported hops and its actual payment refusal, then restores only its own run', async () => {
    const payment = { id: 'payment', hopId: 'mcp-payouts', status: 'refused', reason: 'Tool take_guest_payment is not allowed.', detail: { request: { method: 'POST', tool: 'take_guest_payment' }, response: { status: 403 }, gatewayContacted: true, resultSource: 'gateway' } }
    const before = ['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides'].map((hopId) => ({ id: `old-${hopId}`, hopId, status: 'refused', reason: 'This older run is not the result.', detail: { request: { method: 'POST' }, response: { status: 403 } } }))
    const current = ['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts'].map((hopId) => ({ id: hopId, hopId, status: 'completed', detail: { request: { method: 'POST' }, response: { status: 200 } } }))
    const trace = [...before, ...current, payment]
    const refused = { ...completed, trace, presetRuns: [{ presetId: 'guest-payment', journalIds: [...current.map(({ id }) => id), payment.id] }] }
    api.consoleData.mockResolvedValue({ status: 200, body: { ...refused, presetRuns: [] } })
    api.runConsolePreset.mockResolvedValue({ status: 200, body: { executed: ['mcp-payouts'], journalIds: [...current.map(({ id }) => id), payment.id], data: refused } })
    const result = await createPreparationStore().send('Take a guest payment', { data: empty })
    api.runConsolePreset.mockClear()
    // The action supplies exact correlation IDs, not an inference from the shared journal.
    expect(result.hops.map((hop) => hop.traceId)).toEqual([...current.map(({ id }) => id), payment.id])
    expect(result.hops.filter((hop) => hop.verdict !== 'skip')).toHaveLength(6)
    expect(result.outcome).toBe('DENY')
    expect(result.text).toMatch(/no payment was taken/i)
    expect(result.text).not.toMatch(/older run/i)

    const view = render(<PreparationView source="mock" onReset={vi.fn()} />)
    fireEvent.click(await screen.findByTestId('console-prompt-guest-payment'))
    await waitFor(() => expect(document.querySelectorAll('.console-trace__list > li')).toHaveLength(6))
    await waitFor(() => expect(screen.getByTestId('console-progress-status')).toHaveTextContent('Run stopped at step 6 of 6 · Refused'))
    expect(await screen.findByTestId('console-refusal')).toHaveTextContent('take_guest_payment is not allowed')
    expect(await screen.findByTestId('turn-answer-text')).toHaveTextContent(/no payment was taken/i)
    expect(document.querySelectorAll('.console-trace__list > li[data-verdict="skip"]')).toHaveLength(0)
    expect(screen.queryByText('ALLOWED')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('step-detail')).toHaveTextContent('take_guest_payment')
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
    expect(api.run).not.toHaveBeenCalled()
    // A reload is represented by a fresh mount against the server's retained turn.
    view.unmount()
    api.consoleData.mockResolvedValue({ status: 200, body: refused })
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    const consoleView = (await screen.findAllByTestId('extra-view-switch')).find((element) => element.textContent === 'Console view')
    fireEvent.click(consoleView)
    expect(await screen.findByTestId('turn-answer-text')).toHaveTextContent(/no payment was taken/i)
    await waitFor(() => expect(document.querySelectorAll('.console-trace__list > li')).toHaveLength(6))
    expect(screen.getByTestId('console-progress-status')).toHaveTextContent('Run stopped at step 6 of 6 · Refused')
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
    expect(api.run).not.toHaveBeenCalled()
  })

  it('shows only a reported refusal DENY, never a permit inferred from a successful route', async () => {
    const doorRefused = { ...completed, trace: [{ id: 'door', hopId: 'mcp-payouts', status: 'refused', reason: 'The door refused this call.', detail: { gatewayContacted: true, resultSource: 'gateway', status: 403 } }] }
    api.consoleData.mockResolvedValue({ status: 200, body: doorRefused })
    api.runConsolePreset.mockResolvedValue({ status: 200, body: runBody({ executed: ['door'], data: doorRefused }) })
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    fireEvent.click(await screen.findByTestId('console-prompt-recent-payouts'))
    await waitFor(() => expect(screen.getAllByTestId('turn-answer-text').at(-1)).toHaveTextContent(/refused/i))
    expect(await screen.findByTestId('console-refusal')).toHaveTextContent('The door refused this call.')
    expect(screen.queryByText('ALLOWED')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('verdict-banner')).toHaveTextContent('The door refused this call.')
    expect(screen.queryByText('ALLOWED')).not.toBeInTheDocument()
  })

  it('returns the retained Details view to Console when its outer page becomes active', async () => {
    const view = render(<PreparationView source="mock" active={false} onReset={vi.fn()} />)
    await screen.findByTestId('wtt-select')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('agent-evidence-main')).toBeInTheDocument()
    view.rerender(<PreparationView source="mock" active onReset={vi.fn()} />)
    expect(await screen.findByTestId('console-view')).toBeVisible()
    expect(screen.queryByTestId('agent-evidence-main')).not.toBeInTheDocument()
  })

  it('preserves Console and Details together when the server reset fails', async () => {
    let rejectReset
    const resetRef = { current: null }
    const onReset = vi.fn().mockReturnValue(new Promise((_, reject) => { rejectReset = reject }))
    api.consoleData.mockResolvedValue({ status: 200, body: completed })
    api.runConsolePreset.mockResolvedValue({ status: 200, body: runBody({ executed: ['s1'], data: completed }) })
    render(<PreparationView source="mock" onReset={onReset} resetRef={resetRef} shellBar={resetShell(resetRef)} />)
    const agent = await screen.findByTestId('agent-column')
    fireEvent.click(screen.getByTestId('console-prompt-recent-payouts'))
    await screen.findByTestId('turn-answer-text')
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'A draft to preserve' } })
    expect(screen.getByTestId('composer-input')).toHaveValue('A draft to preserve')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('step-detail')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Reset the lab/ }))
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('step-detail')).toBeInTheDocument()
    expect(screen.getByTestId('composer-input')).toHaveValue('A draft to preserve')
    expect(screen.getByTestId('agent-column')).toBe(agent)
    await act(async () => { rejectReset(new Error('reset failed')) })
    expect(await screen.findByText(/the lab reset did not complete; your conversation and evidence are preserved/i)).toBeInTheDocument()
    expect(screen.getByTestId('composer-input')).toHaveValue('A draft to preserve')
    expect(screen.getByTestId('step-detail')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Console view' }))
    expect(await screen.findByTestId('turn-answer-text')).toHaveTextContent(/sign-in completed/i)
  })

  it('keeps evidence and permits a new prompt after a failed in-flight reset', async () => {
    const resetRef = { current: null }
    const onReset = vi.fn().mockRejectedValue(new Error('reset unavailable'))
    let resolveRun
    api.consoleData.mockResolvedValue({ status: 200, body: completed })
    api.runConsolePreset.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    render(<PreparationView source="mock" onReset={onReset} resetRef={resetRef} shellBar={resetShell(resetRef)} />)
    await screen.findByTestId('wtt-select')
    fireEvent.click(screen.getByTestId('console-prompt-recent-payouts'))
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: /Reset the lab/ }))
    expect(await screen.findByText(/cancelled by the failed reset/i)).toBeInTheDocument()
    expect(screen.getByTestId('composer-send')).not.toBeDisabled()
    fireEvent.change(screen.getByTestId('wtt-select'), { target: { value: 'guest-payment' } })
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledTimes(2))
    await act(async () => { resolveRun({ status: 200, body: runBody({ executed: ['new'], data: completed }) }) })
    expect(screen.queryByText(/sign-in completed/i)).not.toBeInTheDocument()
  })

  it('retains an unfinished Real sign-in when Reset fails', async () => {
    const resetRef = { current: null }
    const waiting = { ...empty, source: 'real', hops: [{ id: 'sign-in', n: 1, status: 'awaiting-input', title: 'Sign in', actors: [] }, ...empty.hops], trace: [{ id: 'waiting', hopId: 'sign-in', status: 'awaiting-input', detail: {} }] }
    api.consoleData.mockResolvedValueOnce({ status: 200, body: waiting }).mockResolvedValue({ status: 200, body: { ...completed, source: 'real' } })
    api.runConsolePreset.mockResolvedValue({ status: 202, body: { pending: true, reason: 'awaiting-sign-in', data: waiting } })
    api.signInSubmit.mockResolvedValue({ status: 200, body: { ok: true, response: { access_token: 'stub-only' } } })
    render(<PreparationView source="real" demoUser="jordan" onReset={vi.fn().mockRejectedValue(new Error('offline'))} resetRef={resetRef} shellBar={resetShell(resetRef)} />)
    await screen.findByTestId('wtt-select')
    fireEvent.click(screen.getByTestId('console-prompt-recent-payouts'))
    expect(await screen.findByTestId('sign-in-form')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Reset the lab/ }))
    expect(await screen.findByTestId('sign-in-form')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'jordan@example.test' } })
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'stub-password' } })
    fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ }))
    expect(await screen.findByText(/the original turn was not replayed/i)).toBeInTheDocument()
  })

  it('drops a late result after Start over', async () => {
    const resetRef = { current: null }
    const onReset = vi.fn().mockResolvedValue(undefined)
    let resolveRun
    api.runConsolePreset.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    render(<PreparationView source="mock" onReset={onReset} resetRef={resetRef} shellBar={resetShell(resetRef)} />)
    await screen.findByTestId('composer-input')
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    fireEvent.click(screen.getByRole('button', { name: /Reset the lab/ }))
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1))
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getByRole('button', { name: /Reset the lab/ }))
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(2))
    onReset.mockClear()
    resolveRun({ status: 200, body: runBody({ executed: ['s1'], data: completed }) })
    await waitFor(() => expect(screen.queryByTestId('turn')).not.toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Welcome to Ping Air Agent, how can I help?' })).toBeInTheDocument()
    // Initial catalog load plus one refresh for each deliberate Reset click.
    expect(api.consoleData).toHaveBeenCalledTimes(3)
    fireEvent.change(await screen.findByTestId('wtt-select'), { target: { value: 'recent-payouts' } })
    expect(screen.getByTestId('composer-input')).toHaveValue('Show my recent payouts')
  })

  it('keeps a new draft typed after Reset across Details and back', async () => {
    const resetRef = { current: null }
    const onReset = vi.fn().mockResolvedValue(undefined)
    render(<PreparationView source="mock" onReset={onReset} resetRef={resetRef} shellBar={resetShell(resetRef)} />)
    fireEvent.click(await screen.findByRole('button', { name: /Reset the lab/ }))
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('composer-input')).toHaveValue(''))
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'Draft retained across Details' } })
    expect(screen.getByTestId('composer-input')).toHaveValue('Draft retained across Details')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('agent-evidence-main')).toBeInTheDocument()
    expect(screen.getByTestId('composer-input')).toHaveValue('Draft retained across Details')
    fireEvent.click(screen.getByRole('button', { name: 'Console view' }))
    expect(await screen.findByTestId('console-view')).toBeInTheDocument()
    expect(screen.getByTestId('composer-input')).toHaveValue('Draft retained across Details')
  })

  it('keeps a draft typed while the shared Reset is settling across Details', async () => {
    const resetRef = { current: null }
    let finishReset
    const onReset = vi.fn(() => new Promise((resolve) => { finishReset = resolve }))
    globalThis.IS_REACT_ACT_ENVIRONMENT = false
    try {
      const view = render(<PreparationView source="mock" onReset={onReset} resetRef={resetRef} shellBar={resetShell(resetRef)} />)
      await view.findByTestId('wtt-select')
      expect(onReset).not.toHaveBeenCalled()
      document.querySelector('.shell-bar [data-testid="reset"]').click()
      await new Promise((resolve) => setTimeout(resolve, 0))
      const input = document.querySelector('[data-testid="composer-input"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Draft retained across Details')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 0))
      finishReset()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(screen.getByTestId('composer-input')).toHaveValue('Draft retained across Details')
      screen.getByRole('button', { name: 'Show details' }).click()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(await screen.findByTestId('agent-evidence-main')).toBeInTheDocument()
      expect(screen.getByTestId('composer-input')).toHaveValue('Draft retained across Details')
      expect(onReset).toHaveBeenCalledTimes(1)
    } finally { globalThis.IS_REACT_ACT_ENVIRONMENT = true }
  })

  it('keeps a draft when the shared Start over bridge finishes after the catalog read', async () => {
    const resetRef = { current: null }
    let finishReset
    let finishCatalog
    let catalogCalls = 0
    const onReset = vi.fn(() => new Promise((resolve) => { finishReset = resolve }))
    api.consoleData.mockImplementation(() => {
      catalogCalls += 1
      if (catalogCalls === 1) return Promise.resolve({ status: 200, body: empty })
      return new Promise((resolve) => { finishCatalog = () => resolve({ status: 200, body: empty }) })
    })
    globalThis.IS_REACT_ACT_ENVIRONMENT = false
    try {
      const view = render(<PreparationView source="mock" onReset={onReset} resetRef={resetRef} shellBar={resetShell(resetRef)} />)
      await view.findByTestId('wtt-select')
      window.dispatchEvent(new CustomEvent('lab:top-menu-reset'))
      await new Promise((resolve) => setTimeout(resolve, 0))
      const input = document.querySelector('[data-testid="composer-input"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Draft typed during Reset')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      finishReset()
      await waitFor(() => expect(api.consoleData).toHaveBeenCalledTimes(2))
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Draft typed during catalog')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      finishCatalog()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(onReset).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('composer-input')).toHaveValue('Draft typed during catalog')
      screen.getByRole('button', { name: 'Show details' }).click()
      expect(await screen.findByTestId('agent-evidence-main')).toBeInTheDocument()
      expect(screen.getByTestId('composer-input')).toHaveValue('Draft typed during catalog')
    } finally { globalThis.IS_REACT_ACT_ENVIRONMENT = true }
  })

  it('Start over returns the mounted Console to its first viewport', async () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const onReset = vi.fn().mockResolvedValue(undefined)
    const resetRef = { current: null }
    render(<PreparationView source="mock" onReset={onReset} resetRef={resetRef} shellBar={resetShell(resetRef)} />)
    fireEvent.click(await screen.findByRole('button', { name: /Reset the lab/ }))
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1))
    expect(scroll).toHaveBeenCalledWith({ top: 0, behavior: 'instant' })
    expect(await screen.findByTestId('console-view')).toBeInTheDocument()
    expect(screen.getByTestId('composer-input')).toHaveValue('')
  })

  it('keeps each terminal coordinated Reset single-flight and releases it before a later Reset', async () => {
    const resets = []
    const onReset = vi.fn(() => new Promise((resolve) => { resets.push(resolve) }))
    const resetRef = { current: null }
    const view = render(<PreparationView source="mock" onReset={onReset} resetRef={resetRef} shellBar={resetShell(resetRef)} />)
    await view.findByTestId('wtt-select')
    fireEvent.click(screen.getByRole('button', { name: /Reset the lab/ }))
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: /Reset the lab/ }))
    // Canonical owns the complete terminal operation: an overlapping activation
    // cannot submit a duplicate request to the engine.
    expect(onReset).toHaveBeenCalledTimes(1)
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'Draft typed during Reset' } })
    resets[0]()
    await waitFor(() => expect(screen.getByTestId('composer-input')).toHaveValue('Draft typed during Reset'))
    fireEvent.click(screen.getByRole('button', { name: /Reset the lab/ }))
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(2))
    resets[1]()
    await waitFor(() => expect(screen.getByTestId('console-empty-run')).toBeInTheDocument())
  })

  it('direct shared Start over clears an unchanged draft without a header Reset', async () => {
    const resetRef = { current: null }
    const onReset = vi.fn().mockResolvedValue(undefined)
    render(<PreparationView source="mock" onReset={onReset} resetRef={resetRef} shellBar={resetShell(resetRef)} />)
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Old draft to clear' } })
    fireEvent(window, new CustomEvent('lab:top-menu-reset'))
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('composer-input')).toHaveValue(''))
    await waitFor(() => expect(screen.getByTestId('start-over-announce')).toHaveTextContent(/^Started over\.?$/))
    expect(api.consoleData).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('console-empty-run')).toBeInTheDocument()
  })

  it('Real sign-in uses the existing form, refreshes, and never replays the turn', async () => {
    const waiting = { ...empty, source: 'real', hops: [{ id: 'sign-in', n: 1, status: 'awaiting-input', title: 'Sign in', actors: [] }, ...empty.hops], trace: [{ id: 'waiting', hopId: 'sign-in', status: 'awaiting-input', detail: {} }] }
    api.consoleData.mockResolvedValue({ status: 200, body: waiting })
    api.runConsolePreset.mockResolvedValue({ status: 202, body: { pending: true, reason: 'awaiting-sign-in', data: waiting } })
    api.signInSubmit.mockResolvedValue({ status: 200, body: { ok: true, response: { access_token: 'captured-only-server-side' } } })
    api.consoleData.mockResolvedValueOnce({ status: 200, body: waiting }).mockResolvedValue({ status: 200, body: { ...completed, source: 'real' } })
    const onEvidence = vi.fn()
    render(<PreparationView source="real" demoUser="jordan@example.test" onReset={vi.fn()} onEvidence={onEvidence} />)
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    expect(await screen.findByTestId('sign-in-form')).toBeInTheDocument()
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'jordan@example.test' } })
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'stub-password' } })
    fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ }))
    await waitFor(() => expect(api.signInSubmit).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/the original turn was not replayed/i)).toBeInTheDocument()
    expect(screen.queryByTestId('sign-in-form')).not.toBeInTheDocument()
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
    expect(api.consoleData).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('composer-input')).toHaveValue('Show my recent payouts')
    expect(onEvidence).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'real', tokens: [completedToken] }))
  })

  it('restores pending sign-in without reopening its modal on the hidden Console route', async () => {
    const waiting = { ...empty, source: 'real', hops: [{ id: 'sign-in', n: 1, status: 'awaiting-input', title: 'Sign in', actors: [] }, ...empty.hops], trace: [{ id: 'waiting', hopId: 'sign-in', status: 'awaiting-input', detail: {} }] }
    api.consoleData.mockResolvedValue({ status: 200, body: waiting })
    const page = render(<PreparationView active={false} source="real" demoUser="jordan@example.test" onReset={vi.fn()} />)
    await waitFor(() => expect(api.consoleData).toHaveBeenCalled())
    expect(screen.queryByRole('dialog', { name: 'Sign in to PingAir' })).not.toBeInTheDocument()
    page.rerender(<PreparationView active source="real" demoUser="jordan@example.test" onReset={vi.fn()} />)
    expect(await screen.findByRole('button', { name: 'Continue sign-in' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Sign in to PingAir' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Continue sign-in' }))
    expect(await screen.findByRole('dialog', { name: 'Sign in to PingAir' })).toBeInTheDocument()
    expect(api.runConsolePreset).not.toHaveBeenCalled()
  })

  it('opens pi.flow in a modal, resumes after cancellation without another preset, and closes on success', async () => {
    const waiting = { ...empty, source: 'real', hops: [{ id: 'sign-in', n: 1, status: 'awaiting-input', title: 'Sign in', actors: [] }, ...empty.hops], trace: [{ id: 'waiting', hopId: 'sign-in', status: 'awaiting-input', detail: {} }] }
    api.consoleData.mockResolvedValue({ status: 200, body: waiting })
    api.runConsolePreset.mockResolvedValue({ status: 202, body: { pending: true, reason: 'awaiting-sign-in', data: waiting } })
    api.signInSubmit.mockResolvedValue({ status: 200, body: { ok: true, response: { access_token: 'captured-only-server-side' } } })
    api.consoleData.mockResolvedValueOnce({ status: 200, body: waiting }).mockResolvedValue({ status: 200, body: { ...completed, source: 'real' } })
    render(<PreparationView source="real" demoUser="jordan@example.test" onReset={vi.fn()} />)
    fireEvent.click(await screen.findByTestId('console-prompt-recent-payouts'))
    const modal = await screen.findByRole('dialog', { name: 'Sign in to PingAir' })
    expect(modal).toHaveAttribute('aria-modal', 'true')
    expect(screen.queryByTestId('agent-panel-slot')).not.toBeInTheDocument()
    expect(within(screen.getByTestId('agent-column')).queryByTestId('preparation-sign-in')).not.toBeInTheDocument()
    expect(screen.getByTestId('preparation-sign-in').parentElement).toBe(screen.getByTestId('preparation-view'))
    expect(screen.getByRole('button', { name: 'Pop out to a new window' })).toBeInTheDocument()
    fireEvent.click(within(modal).getByRole('button', { name: 'Cancel sign-in' }))
    expect(screen.queryByTestId('sign-in-form')).not.toBeInTheDocument()
    expect(within(screen.getByTestId('agent-column')).queryByRole('button', { name: 'Continue sign-in' })).not.toBeInTheDocument()
    expect(within(screen.getByTestId('preparation-view')).getByRole('button', { name: 'Continue sign-in' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Continue sign-in' }))
    expect(await screen.findByTestId('sign-in-form')).toBeInTheDocument()
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'stub-password' } })
    fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ }))
    await waitFor(() => expect(screen.queryByTestId('sign-in-form')).not.toBeInTheDocument())
    expect(api.signInSubmit).toHaveBeenCalledWith({ username: 'jordan@example.test', password: 'stub-password' })
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
  })

  it('resumes one pending pi.flow modal across Console and Details', async () => {
    const waiting = { ...empty, source: 'real', hops: [{ id: 'sign-in', n: 1, status: 'awaiting-input', title: 'Sign in', actors: [] }, ...empty.hops], trace: [{ id: 'waiting', hopId: 'sign-in', status: 'awaiting-input', detail: {} }] }
    api.consoleData.mockResolvedValue({ status: 200, body: waiting })
    api.runConsolePreset.mockResolvedValue({ status: 202, body: { pending: true, reason: 'awaiting-sign-in', data: waiting } })
    render(<PreparationView source="real" demoUser="jordan@example.test" onReset={vi.fn()} />)
    fireEvent.click(await screen.findByTestId('console-prompt-recent-payouts'))
    await screen.findByRole('dialog', { name: 'Sign in to PingAir' })
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByRole('dialog', { name: 'Sign in to PingAir' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel sign-in' }))
    fireEvent.click(screen.getByRole('button', { name: 'Console view' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continue sign-in' }))
    expect(await screen.findByRole('dialog', { name: 'Sign in to PingAir' })).toBeInTheDocument()
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
  })

  it('departure closes sign-in and its native popup without replaying the turn', async () => {
    const waiting = { ...empty, source: 'real', hops: [{ id: 'sign-in', n: 1, status: 'awaiting-input', title: 'Sign in', actors: [] }, ...empty.hops], trace: [{ id: 'waiting', hopId: 'sign-in', status: 'awaiting-input', detail: {} }] }
    api.consoleData.mockResolvedValue({ status: 200, body: waiting })
    api.runConsolePreset.mockResolvedValue({ status: 202, body: { pending: true, reason: 'awaiting-sign-in', data: waiting } })
    const document = window.document.implementation.createHTMLDocument('')
    Object.defineProperty(document, 'defaultView', { value: window })
    const popup = { document, closed: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), focus: vi.fn(), close: vi.fn(() => { popup.closed = true }) }
    vi.spyOn(window, 'open').mockReturnValue(popup)
    const page = render(<PreparationView active source="real" demoUser="jordan@example.test" onReset={vi.fn()} />)
    fireEvent.click(await screen.findByTestId('console-prompt-recent-payouts'))
    await screen.findByRole('dialog', { name: 'Sign in to PingAir' })
    fireEvent.click(screen.getByRole('button', { name: 'Pop out to a new window' }))
    expect(window.document.querySelector('[data-testid="fd-placeholder"]')).toBeInTheDocument()
    await waitFor(() => expect(document.querySelector('[data-testid="sign-in-form"]')).not.toBeNull())
    page.rerender(<PreparationView active={false} source="real" demoUser="jordan@example.test" onReset={vi.fn()} />)
    await waitFor(() => expect(popup.close).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog', { name: 'Sign in to PingAir' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('fd-placeholder')).not.toBeInTheDocument()
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
  })

  it('closes the pi.flow modal after a mode switch', async () => {
    const waiting = { ...empty, source: 'real', hops: [{ id: 'sign-in', n: 1, status: 'awaiting-input', title: 'Sign in', actors: [] }, ...empty.hops], trace: [{ id: 'waiting', hopId: 'sign-in', status: 'awaiting-input', detail: {} }] }
    api.consoleData.mockResolvedValue({ status: 200, body: waiting })
    api.runConsolePreset.mockResolvedValue({ status: 202, body: { pending: true, reason: 'awaiting-sign-in', data: waiting } })
    const page = render(<PreparationView source="real" onReset={vi.fn()} />)
    fireEvent.click(await screen.findByTestId('console-prompt-recent-payouts'))
    await screen.findByRole('dialog', { name: 'Sign in to PingAir' })
    page.rerender(<PreparationView source="mock" onReset={vi.fn()} />)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sign in to PingAir' })).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Continue sign-in' })).not.toBeInTheDocument()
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
    const resetRef = { current: null }
    let resolveCapture
    const onReset = vi.fn().mockResolvedValue(undefined)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    api.consoleData.mockResolvedValue({ status: 200, body: { ...completed, source: 'real' } })
    api.runConsolePreset.mockResolvedValue({ status: 200, body: runBody({ executed: ['s1'], data: { ...completed, source: 'real' } }) })
    api.saveRecording.mockReturnValue(new Promise((resolve) => { resolveCapture = resolve }))
    render(<PreparationView source="real" onReset={onReset} resetRef={resetRef} shellBar={resetShell(resetRef)} />)
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    await screen.findByTestId('turn-answer-text')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    fireEvent.click(await screen.findByTestId('save-recording'))
    fireEvent.click(screen.getByRole('button', { name: /Reset the lab/ }))
    resolveCapture({ status: 200, body: '{"format":"demo-hop/1"}' })
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1))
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
    // The pinned kit's generic error-byline wording is a disclosed residual; it does not create a policy Decision.
  })

  it('4: restores a successful current run and Start over remains available', async () => {
    const latest = { ...empty, presetRuns: [{ presetId: 'recent-payouts', journalIds: ['latest'] }], trace: [{ id: 'latest', hopId: 'mcp-payouts', status: 'completed', reason: 'The tool returned a result.', detail: { request: { method: 'POST', tool: 'query_account_payouts' }, response: { status: 200 } } }] }
    api.consoleData.mockResolvedValue({ status: 200, body: latest })
    render(<PreparationView source="mock" onReset={vi.fn()} shellBar={{ onReset: vi.fn() }} />)
    await screen.findByTestId('wtt-select')
    expect(await screen.findByTestId('turn-answer-text')).toHaveTextContent(/lab returned a local result/i)
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    await screen.findByTestId('agent-evidence-main')
    expect(screen.getByTestId('step-detail')).toHaveTextContent('query_account_payouts')
    expect(screen.getByTestId('agent-status')).toHaveTextContent('Done')
    expect(screen.getByRole('button', { name: /Reset the lab/ })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('selects the last hop that actually ran in Details, not a later not-run hop', async () => {
    api.consoleData.mockResolvedValue({ status: 200, body: completed })
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    await screen.findByTestId('restored-run-note')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByRole('region', { name: 'Step 1 detail' })).toBeInTheDocument()
    expect(screen.getByTestId('step-detail')).toHaveTextContent('grant_type')
    expect(screen.getByTestId('step-detail')).not.toHaveTextContent('This preset did not run this step.')
  })

  it('7: the lab-scoped All prompts select has the composer width and border box', async () => {
    const prepared = readFileSync('src/preparation/preparation.css', 'utf8')
    const view = render(<PreparationView source="mock" onReset={vi.fn()} />)
    expect(await screen.findByTestId('wtt-select')).toHaveClass('wtt__select')
    expect(prepared).toMatch(/\[data-testid="preparation-view"\] \.wtt__select\s*\{[^}]*width:\s*100%;[^}]*box-sizing:\s*border-box;[^}]*margin:\s*10px 0 0;[^}]*\}/s)
    view.unmount()
  })

  it('8: the Sequence detail container and long narratives cannot overlap the request column', () => {
    const prepared = readFileSync('src/preparation/preparation.css', 'utf8')
    expect(prepared).toMatch(/\[data-testid="preparation-view"\] \.evcol__panel > \.evcol__view:has\(\[data-testid="sequence-view"\]\)\s*\{\s*container:\s*flow-detail \/ inline-size;/)
    expect(prepared).toMatch(/\[data-testid="preparation-view"\] \.sdp__col\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\);[^}]*overflow-wrap:\s*anywhere;/)
  })

  it('keeps the agent, conversation and draft mounted between Console and Details', async () => {
    api.runConsolePreset.mockResolvedValue({ status: 200, body: runBody({ executed: ['s1'], data: completed }) })
    const view = render(<PreparationView source="mock" onReset={vi.fn()} />)
    const agentNode = await screen.findByTestId('agent-column')
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'Invent an unadvertised payout' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    await screen.findByTestId('turn-answer-text')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    await screen.findByTestId('agent-evidence-main')
    expect(screen.getByTestId('agent-column')).toBe(agentNode)
    expect(screen.getByTestId('composer-input')).toHaveValue('Invent an unadvertised payout')
    expect(screen.getByTestId('turn-answer-text')).toHaveTextContent(/only run the advertised prompts/i)
    expect(screen.getByRole('button', { name: /^Step$/ })).toHaveAttribute('aria-disabled', 'true')
    view.rerender(<PreparationView source="mock" active={false} onReset={vi.fn()} />)
    expect(screen.getByTestId('composer-input')).toHaveValue('Invent an unadvertised payout')
    expect(api.run).not.toHaveBeenCalled()
    expect(api.runConsolePreset).not.toHaveBeenCalled()
  })

  it('restores a reported refusal as evidence without replaying or permitting it', async () => {
    const refused = { ...empty, trace: [{ id: 'restored-door-refusal', hopId: 'mcp-payouts', status: 'refused', reason: 'The door refused this call.', detail: { request: { method: 'POST', tool: 'query_account_payouts' }, response: { status: 403 }, gatewayContacted: true, resultSource: 'gateway', status: 403 } }] }
    api.consoleData.mockResolvedValue({ status: 200, body: refused })
    const onEvidence = vi.fn()
    render(<PreparationView source="mock" onReset={vi.fn()} onEvidence={onEvidence} />)
    await waitFor(() => expect(onEvidence).toHaveBeenLastCalledWith(expect.objectContaining({ trace: [expect.objectContaining({ id: 'restored-door-refusal', reason: 'The door refused this call.' })] })))
    expect(await screen.findByTestId('console-refusal')).toHaveTextContent('The door refused this call.')
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    expect(await screen.findByTestId('step-detail')).toHaveTextContent('query_account_payouts')
    expect(screen.getByTestId('verdict-banner')).toHaveTextContent('REFUSED')
    expect(api.run).not.toHaveBeenCalled()
    expect(api.runConsolePreset).not.toHaveBeenCalled()
  })

  it('releases a pending prompt on tab return without accepting its late response', async () => {
    let resolveRun
    api.runConsolePreset.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    const view = render(<PreparationView source="mock" active={false} onReset={vi.fn()} />)
    await screen.findByTestId('composer-input')
    view.rerender(<PreparationView source="mock" active onReset={vi.fn()} />)
    fireEvent.change(await screen.findByTestId('composer-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledTimes(1))
    view.rerender(<PreparationView source="mock" active={false} onReset={vi.fn()} />)
    view.rerender(<PreparationView source="mock" active onReset={vi.fn()} />)
    await screen.findByTestId('console-view')
    await waitFor(() => expect(screen.getByTestId('composer-send')).not.toBeDisabled())
    api.runConsolePreset.mockClear()
    fireEvent.click(screen.getByTestId('composer-send'))
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledTimes(1))
    await act(async () => { resolveRun({ status: 200, body: runBody({ executed: ['s1'], data: completed }) }) })
  })

  it.each(['completed', 'unclear'])('uses the latest door %s instead of an older refusal for summary status', async (outcome) => {
    const door = (id, status, reason, http) => ({ id, hopId: 'mcp-payouts', status, reason, detail: { gatewayContacted: true, resultSource: 'gateway', response: { status: http }, request: { method: 'POST', tool: 'query_account_payouts' } } })
    const data = { ...empty, promptCategories: categories, trace: [
      door('old', 'refused', 'The earlier door refused this call.', 403),
      door('latest', outcome, outcome === 'completed' ? 'The later door answered.' : 'The later door reply was unclear.', outcome === 'completed' ? 200 : 503),
    ] }
    api.consoleData.mockResolvedValue({ status: 200, body: data })
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    await waitFor(() => expect(screen.queryByTestId('console-refusal')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
    if (outcome === 'completed') await waitFor(() => expect(screen.getByTestId('verdict-banner')).toHaveAttribute('data-verdict', 'none'))
    else expect(screen.queryByTestId('verdict-banner')).not.toBeInTheDocument()
    expect(api.run).not.toHaveBeenCalled()
    expect(api.runConsolePreset).not.toHaveBeenCalled()
  })

  it('All prompts fills with the exact advertised text and sends it once', async () => {
    let resolveRun
    api.runConsolePreset.mockReturnValue(new Promise((resolve) => { resolveRun = resolve }))
    render(<PreparationView source="mock" onReset={vi.fn()} />)
    fireEvent.change(await screen.findByTestId('wtt-select'), { target: { value: 'recent-payouts' } })
    await waitFor(() => expect(screen.getByTestId('composer-input')).toHaveValue('Show my recent payouts'))
    await waitFor(() => expect(api.runConsolePreset).toHaveBeenCalledTimes(1))
    expect(api.runConsolePreset).toHaveBeenCalledWith('recent-payouts')
    resolveRun({ status: 200, body: runBody({ executed: ['s1'], data: completed }) })
    await screen.findByTestId('turn-answer-text')
    expect(api.runConsolePreset).toHaveBeenCalledTimes(1)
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
    await waitFor(() => expect(api.consoleData).toHaveBeenCalledTimes(1))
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
    await waitFor(() => expect(api[which === 'captureBusy' ? 'saveRecording' : 'signInSubmit']).toHaveBeenCalledTimes(1))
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
    const resetRef = { current: null }
    let finishReset
    const onReset = vi.fn(() => new Promise((resolve) => { finishReset = resolve }))
    const onEvidence = vi.fn()
    const view = render(<PreparationView source="mock" onReset={onReset} onEvidence={onEvidence} resetRef={resetRef} shellBar={resetShell(resetRef)} />)
    await screen.findByTestId('composer-input')
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'unsupported local text' } })
    fireEvent.click(screen.getByTestId('composer-send'))
    await screen.findByTestId('turn')
    onEvidence.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /Reset the lab/ }))
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1))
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

// The agent chat drives the lab (rule 31, sweep §5): the vendored ChatPanel is the first thing in
// main, its starters send, replies quote the lab's hops, and the walkthrough below keeps working.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

let chatBody = { mode: 'mock', reply: 'Done: the concierge routed the ask and the door let the call through.', ok: true, steps: [{ step: 'sign-in', ok: true, headline: 'signed in' }] }
let chatStatus = 200

vi.stubGlobal('fetch', vi.fn(async (url) => {
  const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
  const u = String(url)
  if (u === '/api/info') return json({ app: 'meridian-a2a-hop', mode: 'mock', realConfigured: false, demoUser: 'jordan', banner: 'Simulation: every issuer, door and tool on this page is local. Nothing leaves this machine.' })
  if (u === '/api/flow/steps') return json({ steps: [] })
  if (u === '/api/flow/captured') return json({ tokens: [] })
  if (u === '/api/run-observability') return json({}, 204)
  if (u === '/api/chat') return json(chatBody, chatStatus)
  return json({}, 404)
}))

import App from './App.jsx'

beforeEach(() => {
  chatBody = { mode: 'mock', reply: 'Done: the concierge routed the ask and the door let the call through.', ok: true, steps: [{ step: 'sign-in', ok: true, headline: 'signed in' }] }
  chatStatus = 200
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('the agent chat drives the lab (rule 31, sweep §5)', () => {
  it('a fresh load shows the chat panel first in main, above the walkthrough lede and diagram', async () => {
    render(<App />)
    const chat = await screen.findByTestId('chat-panel')
    const main = screen.getByRole('main')
    const order = [...main.querySelectorAll('*')].filter((n) => [chat, ...main.querySelectorAll('.lede, .react-flow')].includes(n))
    expect(order[0]).toBe(chat)
    expect(within(chat).getByTestId('chat-note')).toHaveTextContent(/SIMULATED/i)
  })

  it('a starter sends and the reply quotes the lab\'s hops; the typed box sends too', async () => {
    render(<App />)
    const chat = await screen.findByTestId('chat-panel')
    fireEvent.click(within(chat).getAllByTestId('chat-starter')[0])
    await waitFor(() => expect(within(chat).getAllByTestId('chat-msg-agent').length).toBeGreaterThan(0))
    expect(within(chat).getByTestId('chat-msg-agent')).toHaveTextContent(/concierge|door/i)
    fireEvent.change(within(chat).getByTestId('chat-input'), { target: { value: 'Show my recent payouts' } })
    fireEvent.click(within(chat).getByTestId('chat-send'))
    await waitFor(() => expect(within(chat).getAllByTestId('chat-msg-you').length).toBe(2))
  })

  it('an error status from /api/chat renders as a chat error line, never a thrown promise', async () => {
    chatBody = { error: 'bad_message', message: 'A message longer than 2000 characters is refused.' }
    chatStatus = 400
    render(<App />)
    const chat = await screen.findByTestId('chat-panel')
    fireEvent.change(within(chat).getByTestId('chat-input'), { target: { value: 'x' } })
    fireEvent.click(within(chat).getByTestId('chat-send'))
    await waitFor(() => expect(within(chat).getByTestId('chat-msg-agent')).toBeInTheDocument())
    expect(within(chat).getByTestId('chat-msg-agent')).toHaveTextContent(/refused/)
  })

  it('the walkthrough keeps rendering below the chat', async () => {
    render(<App />)
    await screen.findByTestId('chat-panel')
    expect(screen.getByText(/Every hop is a token exchange/i)).toBeInTheDocument()
  })
})

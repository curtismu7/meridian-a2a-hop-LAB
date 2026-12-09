import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from './App.jsx'

let posts
beforeEach(() => {
  posts = []
  const steps = [
    { id: 'external-agent', n: 2, title: 'External agent arrives', actors: [], blurb: 'x', request: { method: 'GET', url: '{issuer}/jwks-external', headers: {}, body: null }, refusals: [{ id: 'unknown-iss', label: 'Unknown issuer', expected: 'Refused at next exchange' }] },
    { id: 'third-party-exchange', n: 3, title: 'Third-party exchange', actors: [], blurb: 'x', request: { method: 'POST', url: '{issuer}/as/token', headers: {}, body: { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', scope: 'mp:concierge', actor_token_type: 'urn:ietf:params:oauth:token-type:jwt' } }, refusals: [{ id: 'actor-token-type-access', label: 'Access type', expected: 'Refused' }, { id: 'no-actor-token', label: 'No actor', expected: 'Refused' }] },
    { id: 'exchange-payouts', n: 5, title: 'Exchange concierge payouts', actors: [], blurb: 'x', request: { method: 'POST', url: '{issuer}/as/token', headers: {}, body: { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', scope: 'mp:payouts', actor_token: 'must-not-be-sent' } }, refusals: [{ id: 'skip-concierge', label: 'Skip concierge', expected: 'Refused' }] },
  ]
  vi.stubGlobal('fetch', vi.fn(async (url, opts) => {
    if (url === '/api/flow/run') posts.push(JSON.parse(opts.body))
    const body = url === '/api/info' ? { mode: 'real', realAvailable: true }
      : url === '/api/flow/steps' ? { steps }
        : url === '/api/flow/run' ? { ok: true, status: 400, response: { error: 'stub_upstream' } }
          : url === '/api/console-data' ? { source: 'real', hops: [], trace: [], tokens: [], promptCategories: [] }
            : { tokens: [] }
    return { status: url === '/api/run-observability' ? 204 : 200, json: async () => body }
  }))
  window.history.replaceState(null, '', '#steps')
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Real variant API payloads', () => {
  it('sends only the named unknown-issuer ID, with no client-built request fields', async () => {
    render(<App />)
    fireEvent.click(await screen.findByTestId('nav-steps'))
    fireEvent.click(await screen.findByRole('button', { name: /External agent arrives/ }))
    await screen.findByTestId('hop-external-agent')
    fireEvent.click(screen.getByRole('button', { name: /Try a refusal: Unknown issuer/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ step: 'external-agent', overrides: { refusal: 'unknown-iss' } })
  })

  it.each([
    ['Access type', 'third-party-exchange', 'Third-party exchange', 'actor-token-type-access'],
    ['No actor', 'third-party-exchange', 'Third-party exchange', 'no-actor-token'],
    ['Skip concierge', 'exchange-payouts', 'Exchange concierge payouts', 'skip-concierge'],
  ])('sends the fixed id and no editable request fields: %s', async (label, step, title, refusal) => {
    render(<App />)
    fireEvent.click(await screen.findByTestId('nav-steps'))
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(title) }))
    await screen.findByTestId(`hop-${step}`)
    await waitFor(() => expect(document.querySelector('.refusal-chip')).not.toBeNull())
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Try a refusal: ${label}`) }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ step, overrides: { refusal } })
    expect(screen.getByTestId(`hop-${step}`)).toBeInTheDocument()
    expect(posts[0].overrides.request).toBeUndefined()
    expect(posts[0].overrides.body).toBeUndefined()
    expect(screen.getByText('stub_upstream')).toBeInTheDocument()
    expect(screen.getByTestId(`hop-${step}`)).toBeInTheDocument()
  })
})

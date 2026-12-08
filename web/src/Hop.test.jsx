import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import Hop from './Hop.jsx'

const step = {
  id: 'third-party-exchange', n: 3, title: 'Third-party exchange', actors: [], blurb: 'Exchange.',
  request: { method: 'POST', url: '{issuer}/as/token', headers: {}, body: { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', scope: 'mp:concierge' } },
  refusals: [{ id: 'actor-token-type-access', label: 'Send access_token type', expected: 'refused by PingOne' }],
}

describe('Real refusal presentation', () => {
  it('does not send the unchanged editable request body on a normal Real Send either', () => {
    const onSend = vi.fn()
    render(<Hop step={step} onSend={onSend} />)
    fireEvent.click(screen.getByTestId('send-third-party-exchange'))
    expect(onSend).toHaveBeenCalledWith(step)
    expect(onSend.mock.calls[0][2]).toBeUndefined()
  })

  it('sends only a fixed refusal id, never the client-built request body', async () => {
    const onSend = vi.fn()
    render(<Hop step={step} onSend={onSend} />)
    fireEvent.click(screen.getByRole('button', { name: /Try a refusal.*access_token type/ }))
    expect(onSend).toHaveBeenCalledWith(step, 'actor-token-type-access')
    expect(onSend.mock.calls[0][2]).toBeUndefined()
  })

  it('says the variant was not refused when the upstream accepted it', () => {
    render(<Hop step={step} state={{ ok: true, status: 200, refused: false, variantOutcome: 'accepted', outcome: 'PingOne accepted this variant; it was not refused.', response: { token_type: 'Bearer' }, variant: true }} onSend={() => {}} />)
    expect(screen.getByTestId('variant-outcome-third-party-exchange')).toHaveTextContent('Not refused')
    expect(screen.getByTestId('variant-outcome-third-party-exchange')).toHaveTextContent('PingOne accepted this variant; it was not refused.')
  })

  it('shows an unknown-issuer mint as armed for the next exchange, not as a refused exchange', () => {
    const externalStep = { ...step, id: 'external-agent' }
    render(<Hop step={externalStep} state={{ ok: true, external: {}, response: { next: 'The next Send performs the third-party exchange.' } }} onSend={() => {}} />)
    expect(screen.getByTestId('next-exchange-external-agent')).toHaveTextContent('Next exchange')
    expect(screen.getByTestId('result-external-agent')).not.toHaveTextContent('Refused')
  })

  it('displays one actual numeric upstream status for a refused variant, not an empty badge', () => {
    render(<Hop step={step} state={{ ok: false, status: 400, refused: true, variant: 'actor-token-type-access', variantOutcome: 'refused', response: { error: 'upstream_reply' } }} onSend={() => {}} />)
    expect(screen.getAllByText('400', { selector: '.status' })).toHaveLength(1)
    expect(document.querySelector('.tabs .status:empty')).not.toBeInTheDocument()
    expect(screen.getByTestId('result-third-party-exchange')).toHaveTextContent('upstream_reply')
  })

  it.each([
    ['Refused by PingOne', 'refused', 'PingOne refused this OAuth token-exchange request.'],
    ['Not refused', 'accepted', 'PingOne accepted this variant; it was not refused.'],
    ['Could not test', 'unknown', 'HTTP 503 does not establish whether PingOne refused this variant.'],
  ])('uses the explicit %s outcome rather than inferring it from prose', (label, variantOutcome, outcome) => {
    render(<Hop step={step} state={{ ok: false, status: 503, variantOutcome, outcome, response: { error: 'temporarily_unavailable' }, variant: 'actor-token-type-access' }} onSend={() => {}} />)
    expect(screen.getByTestId('variant-outcome-third-party-exchange')).toHaveTextContent(label)
    expect(screen.getByTestId('variant-outcome-third-party-exchange')).toHaveTextContent(outcome)
  })

  it('shows no new top-level status badge for an ordinary Mock exchange', () => {
    render(<Hop step={step} state={{ ok: false, status: 400, response: { error: 'invalid_request', error_description: 'actual mock refusal' } }} onSend={() => {}} />)
    expect(screen.queryByText('400', { selector: '.status' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('variant-outcome-third-party-exchange')).not.toBeInTheDocument()
  })

  it('shows no new top-level status badge for an ordinary Mock external-agent hop', () => {
    const externalStep = { ...step, id: 'external-agent' }
    render(<Hop step={externalStep} state={{ ok: true, status: 200, response: { keys: [] } }} onSend={() => {}} />)
    expect(screen.queryByText('200', { selector: '.status' })).not.toBeInTheDocument()
  })

  it('keeps the existing object-shaped refusal status used by Mock doors', () => {
    render(<Hop step={step} state={{ ok: true, refused: { status: 403, reason: 'door denied' } }} onSend={() => {}} />)
    expect(screen.getByText('403', { selector: '.status' })).toBeInTheDocument()
    expect(screen.getByTestId('result-third-party-exchange')).toHaveTextContent('door denied')
  })
})

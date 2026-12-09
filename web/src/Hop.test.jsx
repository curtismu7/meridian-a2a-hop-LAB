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

  it('labels expected no-actor acceptance and shows returned claims without exposing its token tab', () => {
    const state = { ok: true, status: 200, refused: false, variant: 'no-actor-token', variantOutcome: 'accepted', actClaimPresent: false, variantClaims: { sub: 'jordan.ellis', aud: 'meridian-api', scope: 'mp:concierge' }, outcome: 'PingOne accepted as expected and issued a token without act.', response: { access_token: 'not-shown-as-claims', token_type: 'Bearer' } }
    render(<Hop step={step} state={state} onSend={() => {}} />)
    expect(screen.getByTestId('variant-outcome-third-party-exchange')).toHaveTextContent('Accepted as expected')
    expect(screen.getByTestId('variant-claims-third-party-exchange')).toHaveTextContent('act claim: absent')
    expect(screen.getByTestId('result-third-party-exchange')).toHaveTextContent('meridian-api')
    expect(screen.getByTestId('result-third-party-exchange')).not.toHaveTextContent('not-shown-as-claims')
    fireEvent.click(screen.getByRole('tab', { name: 'tokens' }))
    expect(screen.getByTestId('result-third-party-exchange')).toHaveTextContent('jordan.ellis')
    expect(screen.getByTestId('result-third-party-exchange')).toHaveTextContent('meridian-api')
    expect(screen.getByTestId('result-third-party-exchange')).not.toHaveTextContent('not-shown-as-claims')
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

  it.each([
    ['no-actor-token', 'third-party-exchange'],
    ['skip-concierge', 'exchange-payouts'],
  ])('renders Real accepted %s claims without exposing its raw token: %s', (variant, id) => {
    const raw = 'raw-accepted-stub-not-rendered-as-text'
    render(<Hop step={{ ...step, id }} state={{ ok: true, status: 200, variant, variantOutcome: 'accepted', variantClaims: { sub: 'jordan.ellis' }, response: { access_token: raw } }} onSend={() => {}} />)
    const pane = screen.getByTestId(`result-${id}`)
    expect(pane).toHaveTextContent('jordan.ellis')
    expect(pane).not.toHaveTextContent(raw)
    expect(pane).not.toHaveTextContent('accepted reply did not contain decodable claims')
    fireEvent.click(screen.getByRole('tab', { name: 'tokens' }))
    expect(screen.getByTestId(`result-${id}`)).toHaveTextContent('jordan.ellis')
    expect(screen.getByTestId(`result-${id}`)).not.toHaveTextContent(raw)
  })

  it('says explicitly when a Real accepted skip-concierge claim set cannot be decoded', () => {
    render(<Hop step={{ ...step, id: 'exchange-payouts' }} state={{ ok: true, status: 200, variant: 'skip-concierge', variantOutcome: 'accepted', actClaimPresent: undefined, response: { access_token: 'undecodable' } }} onSend={() => {}} />)
    expect(screen.getByTestId('result-exchange-payouts')).toHaveTextContent('accepted reply did not contain decodable claims')
  })

  it('attributes the actor-less door refusal to the lab claim check, not PingOne', () => {
    const doorStep = { ...step, id: 'mcp-payouts', refusals: [] }
    render(<Hop step={doorStep} state={{ ok: true, variant: 'skip-concierge', variantOutcome: 'refused', variantChecker: 'lab', outcome: "The lab's own claim check refused the actor-less token: required act.sub is missing.", refused: { status: 401, error: 'missing_act_sub' } }} onSend={() => {}} />)
    expect(screen.getByTestId('variant-outcome-mcp-payouts')).toHaveTextContent("Refused by the lab's own claim check:")
    expect(screen.queryByTestId('variant-outcome-mcp-payouts')).not.toHaveTextContent('Refused by PingOne')
    expect(screen.getByTestId('result-mcp-payouts')).toHaveTextContent('missing_act_sub')
  })

  it('reports an indeterminate no-door local outcome as Could not test, not a lab refusal', () => {
    const doorStep = { ...step, id: 'mcp-payouts', refusals: [] }
    render(<Hop step={doorStep} state={{ ok: true, variant: 'skip-concierge', variantOutcome: 'unknown', variantChecker: 'lab', outcome: 'No Privilege gateway door is configured. The local backend answered, but that does not establish whether the gateway would allow the actor-less token.', result: { status: 200, payouts: [] } }} onSend={() => {}} />)
    expect(screen.getByTestId('variant-outcome-mcp-payouts')).toHaveTextContent('Could not test the Privilege gateway:')
    expect(screen.getByTestId('variant-outcome-mcp-payouts')).not.toHaveTextContent("Refused by the lab's own claim check")
  })

  it('attributes an actor-less door refusal to the Privilege gateway when it replied', () => {
    const doorStep = { ...step, id: 'mcp-payouts', refusals: [] }
    render(<Hop step={doorStep} state={{ ok: false, status: 401, variant: 'skip-concierge', variantOutcome: 'refused', variantChecker: 'gateway', outcome: 'The Privilege gateway refused the actor-less token.', response: { error: 'invalid_token' }, gatewayTrace: [{ status: 401, trace: { source: 'real', request: { method: 'POST', url: 'https://door-stub.example/mcp', headers: {}, body: {} }, response: { status: 401, headers: {}, body: {} }, decisions: [] } }] }} onSend={() => {}} />)
    expect(screen.getByTestId('variant-outcome-mcp-payouts')).toHaveTextContent('Refused by the Privilege gateway:')
  })

  it('says plainly when the Privilege gateway allows the actor-less token', () => {
    const doorStep = { ...step, id: 'mcp-payouts', refusals: [] }
    render(<Hop step={doorStep} state={{ ok: true, status: 200, variant: 'skip-concierge', variantOutcome: 'allowed', variantChecker: 'gateway', outcome: 'The Privilege gateway allowed the actor-less token.', response: { result: { rows: [] } }, gatewayTrace: [{ status: 200, trace: { source: 'real', request: { method: 'POST', url: 'https://door-stub.example/mcp', headers: {}, body: {} }, response: { status: 200, headers: {}, body: {} }, decisions: [] } }] }} onSend={() => {}} />)
    expect(screen.getByTestId('variant-outcome-mcp-payouts')).toHaveTextContent('Allowed by the Privilege gateway:')
    expect(screen.getByTestId('variant-outcome-mcp-payouts')).not.toHaveTextContent('Not refused')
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

  it.each([
    ['unknown-iss', 'Refused by the Mock issuer (simulation)', 'The mock PingOne simulation refused'],
    ['actor-token-type-access', 'Refused by the Mock issuer (simulation)', 'The mock PingOne simulation refused'],
    ['no-actor-token', 'Accepted by the Mock issuer as expected', 'The mock PingOne simulation accepted'],
    ['skip-concierge', 'Accepted by the Mock issuer as expected', 'The mock PingOne simulation accepted'],
    ['no-actor-token', 'Refused by the Mock issuer (simulation)', 'The mock issuer refused the no-actor exchange'],
  ])('identifies %s as simulated mock issuer behavior, not a live PingOne reply', (variant, heading, outcome) => {
    render(<Hop step={step} state={{ ok: variant === 'skip-concierge' || outcome.includes('accepted'), status: outcome.includes('accepted') ? 200 : 400, refused: !outcome.includes('accepted'), variant, variantOutcome: outcome.includes('accepted') ? 'accepted' : 'refused', actClaimPresent: false, outcome, response: { error: 'invalid_request' } }} onSend={() => {}} />)
    expect(screen.getByTestId('variant-outcome-third-party-exchange')).toHaveTextContent(heading)
    expect(screen.getByTestId('variant-outcome-third-party-exchange')).not.toHaveTextContent('Refused by PingOne')
  })

  it('labels the one-shot skip-concierge door refusal as the mock lab claim check', () => {
    const doorStep = { ...step, id: 'mcp-payouts', refusals: [] }
    render(<Hop step={doorStep} state={{ ok: true, variant: 'skip-concierge', variantOutcome: 'refused', variantChecker: 'lab', outcome: "The Mock lab's own claim check refused", refused: { status: 401, error: 'missing_act_sub' } }} onSend={() => {}} />)
    expect(screen.getByTestId('variant-outcome-mcp-payouts')).toHaveTextContent("Refused by the Mock lab's own claim check (simulation)")
  })

  it.each([
    ['other-specialist-tool', 'claim'],
    ['wrong-door', 'claim'],
  ])('labels a simulated %s refusal as the mock lab %s check', (variant, check) => {
    const doorStep = { ...step, id: 'mcp-payouts', refusals: [] }
    render(<Hop step={doorStep} state={{ ok: true, variant, variantOutcome: 'refused', variantChecker: 'lab', variantCheck: check, outcome: `The Mock lab's simulated local ${check} check refused this call.`, refused: { status: 403, error: 'refused' } }} onSend={() => {}} />)
    expect(screen.getByTestId('variant-outcome-mcp-payouts')).toHaveTextContent(`Refused by the Mock lab's own ${check} check (simulation)`)
    expect(screen.getByTestId(`variant-outcome-mcp-payouts`)).not.toHaveTextContent(`Refused by the Mock lab's own ${check === 'claim' ? 'policy' : 'claim'} check`)
  })

  it('keeps the existing object-shaped refusal status used by Mock doors', () => {
    render(<Hop step={step} state={{ ok: true, refused: { status: 403, reason: 'door denied' } }} onSend={() => {}} />)
    expect(screen.getByText('403', { selector: '.status' })).toBeInTheDocument()
    expect(screen.getByTestId('result-third-party-exchange')).toHaveTextContent('door denied')
  })
})

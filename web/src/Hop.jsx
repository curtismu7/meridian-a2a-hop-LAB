// One hop: explainer, request editor (placeholders prefilled; secrets stay server-side), Send, response tabs.
import { useState } from 'react'
import { fillCast } from './cast.js'
import Json from './components/JsonPane.jsx'
import GatewayTrace from './gateway-trace/GatewayTrace.jsx'

// Keys that matter in this lab's payloads (the shared defaults - sub, act, aud, scope, grant_type, tokens - are already hot).
const HOT = ['door', 'tool', 'audience', 'subject_token_type', 'actor_token_type']

function noActorHeading(state) {
  if (state.variantOutcome !== 'accepted' || state.variant !== 'no-actor-token') return null
  return state.actClaimPresent === false ? 'Accepted as expected' : 'Accepted; inspect returned claims'
}

function mockDoorHeading(state) {
  if (state.variantOutcome === 'unknown') return 'Could not test the Privilege gateway'
  const check = ['claim', 'policy'].includes(state.variantCheck) ? state.variantCheck : 'claim'
  return `Refused by the Mock lab's own ${check} check (simulation)`
}

export default function Hop({ step, state, onSend }) {
  const [tab, setTab] = useState('result')
  const noActorAccepted = ['no-actor-token', 'skip-concierge'].includes(state?.variant) && ['accepted', 'allowed'].includes(state.variantOutcome)
  const noActorClaims = noActorAccepted && state.variantClaims ? state.variantClaims : noActorAccepted ? 'The accepted reply did not contain decodable claims.' : undefined
  const simulatedIssuer = state?.variant && ['unknown-iss', 'actor-token-type-access', 'no-actor-token', 'skip-concierge'].includes(state.variant) && /(?:mock (?:PingOne )?simulation|mock issuer)/i.test(state.outcome || '')
  const variantHeading = (s) => simulatedIssuer
    ? s.variantOutcome === 'accepted' ? 'Accepted by the Mock issuer as expected' : s.variantOutcome === 'refused' ? 'Refused by the Mock issuer (simulation)' : 'Could not test in the Mock simulation'
    : { accepted: noActorHeading(s) || 'Not refused', refused: s.variant === 'no-actor-token' ? 'Refused by PingOne (unexpected)' : 'Refused by PingOne', unknown: 'Could not test' }[s.variantOutcome] || 'Could not test'
  const request = state?.request ?? step.request
  const response = state?.response
  const refused = state?.refused && typeof state.refused === 'object' ? state.refused : null
  const result = state?.result

  return (
    <section className="hop" data-testid={`hop-${step.id}`}>
      <header className="hop-head">
        {step.actors.map((a, i) => (
          <span key={i} className="chip actor">
            {fillCast(a)}
          </span>
        ))}
        <h2>
          {step.n}. {fillCast(step.title)}
        </h2>
      </header>
      <p className="hop-blurb">{fillCast(step.blurb)}</p>

      {step.refusals.length > 0 && (
        <div className="refusals">
          {step.refusals.map((r) => (
            <button key={r.id} type="button" className="refusal-chip" onClick={() => onSend(step, r.id)}>
              Try a refusal: {fillCast(r.label)} — Expected: {fillCast(r.expected)}
            </button>
          ))}
        </div>
      )}

      {request && (
        <div className="request">
          <div className="req-row">
            <select value={request.method} readOnly aria-label="Method">
              <option>{request.method}</option>
            </select>
            <input value={request.url} readOnly aria-label="URL" />
          </div>
          {Object.entries(request.headers ?? {}).map(([k, v]) => (
            <div className="req-row" key={k}>
              <input value={k} readOnly aria-label="Header name" />
              <input value={typeof v === 'string' ? v : JSON.stringify(v)} readOnly aria-label="Header value" />
            </div>
          ))}
          {request.body && <Json value={request.body} label="Request body" hot={HOT} />}
          <button type="button" className="send" onClick={() => onSend(step)} data-testid={`send-${step.id}`}>
            Send
          </button>
        </div>
      )}

      {(response || refused || result) && (
        <div className="response" data-testid={`response-${step.id}`}>
          <div className="tabs" role="tablist">
            {['result', 'tokens', 'request'].filter(Boolean).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'tab on' : 'tab'} onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
            {state?.variant && typeof state.status === 'number' && <span className={`status ${state.status < 400 ? 'ok' : 'bad'}`}>{state.status}</span>}
            {refused && typeof refused === 'object' && <span className="status bad">{refused.status}</span>}
            {result?.status === 200 && <span className="status ok">200</span>}
          </div>
          {tab === 'result' && <>
            {state?.variant && <p className="hop-blurb" data-testid={`variant-outcome-${step.id}`}><strong>{step.id === 'mcp-payouts' && state.variantChecker === 'lab' ? /mock/i.test(state.outcome || '') ? mockDoorHeading(state) : state.variantOutcome === 'unknown' ? 'Could not test the Privilege gateway' : "Refused by the lab's own claim check" : state.variant === 'skip-concierge' && step.id === 'mcp-payouts' ? { gateway: state.variantOutcome === 'allowed' ? 'Allowed by the Privilege gateway' : state.variantOutcome === 'refused' ? 'Refused by the Privilege gateway' : 'Could not test the Privilege gateway' }[state.variantChecker] || 'Could not test the Privilege gateway' : variantHeading(state)}:</strong> {state.outcome}</p>}
            {state?.variant === 'no-actor-token' && state.variantOutcome === 'accepted' && <p className="hop-blurb" data-testid={`variant-claims-${step.id}`}><strong>Returned-token evidence:</strong> act claim: {state.actClaimPresent === undefined ? 'not inspected (claims did not decode)' : state.actClaimPresent ? 'present (unexpected — inspect the claims)' : 'absent'}</p>}
            {state?.response?.next && <p className="hop-blurb" data-testid={`next-exchange-${step.id}`}><strong>Next exchange:</strong> {state.response.next}</p>}
            <Json value={noActorClaims ?? ((state?.variant && step.id !== 'mcp-payouts') || state?.response?.next ? response : refused ?? result ?? response)} label={noActorAccepted ? 'Returned claims (raw token not logged)' : refused ? 'Refused' : 'Result'} testId={`result-${step.id}`} hot={HOT} />
          </>}
          {tab === 'tokens' && <Json value={noActorClaims ?? state?.tokenView ?? 'No token captured on this hop.'} label={noActorAccepted ? 'Returned claims (raw token not logged)' : 'Tokens'} testId={noActorAccepted ? `result-${step.id}` : undefined} />}
          {tab === 'request' && <Json value={request} label="Request" hot={HOT} />}
        </div>
      )}

      {state?.gatewayTrace?.length > 0 && <GatewayTrace exchanges={state.gatewayTrace} source={state.gatewayTrace[0].trace.source} />}
      {state?.traceNote && !state?.gatewayTrace && (
        <p className="hop-blurb" data-testid="gateway-trace-note">
          <strong>What Privilege did:</strong> {state.traceNote}
        </p>
      )}
    </section>
  )
}

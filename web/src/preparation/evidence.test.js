import { describe, expect, it } from 'vitest'
import { tokensOf } from '../agent-run/tokenChain.js'
import { evidenceForTrace, replyForAction, redactedTokens, reportedTraceIds } from './evidence.js'

const categories = [{ prompts: [{ id: 'recent-payouts', intent: 'Show my recent payouts', run: { step: 'concierge-decides' } }] }]
const trace = [
  { id: 's1', at: '2026-12-08T10:00:00Z', hopId: 'sign-in', status: 'completed', detail: { request: { method: 'POST', grant_type: 'password', redacted: true }, response: { status: 200 } } },
  { id: 'd1', at: '2026-12-08T10:00:01Z', hopId: 'concierge-decides', status: 'completed', detail: { request: { method: 'LOCAL', purpose: 'Deterministic concierge routing' }, decision: { matched: true, specialist: 'meridian-payouts', tool: 'query_account_payouts' } } },
  { id: 'm1', at: '2026-12-08T10:00:02Z', hopId: 'mcp-payouts', status: 'completed', detail: { request: { method: 'POST', tool: 'query_account_payouts', arguments: { pageSize: 5 } }, response: { status: 200 }, result: { status: 200, rows: 2 }, gatewayContacted: false, resultSource: 'local-backends', note: 'No door URL is set, so the lab answered from its local backends and nothing was sent to the gateway.' } },
]
const data = { source: 'mock', runId: 'g1', hops: [{ id: 'delegation-chain', n: 7, title: 'Delegation chain', actors: [] }], trace, promptCategories: categories, tokens: [{ id: 'captured-1', hopId: 'sign-in', label: 'Sign in', redacted: true, raw: null, claims: { sub: 'jordan', act: { sub: 'agent' }, scope: 'payouts.read' } }] }

describe('Console evidence projection', () => {
  it('uses only actual trace attempts and preserves local evidence without inventing a permit', () => {
    const hops = evidenceForTrace(data, ['s1', 'd1', 'm1'])
    expect(hops).toHaveLength(3)
    expect(hops.map((h) => h.verdict)).toEqual(['ok', 'ok', 'ok'])
    expect(hops.map((h) => [h.from, h.to])).toEqual([['jordan', 'as'], ['external', 'concierge'], ['payouts-mcp', 'payouts-door']])
    expect(hops[2].source).toBe('mock')
    expect(hops[2].note).toMatch(/nothing was sent to the gateway/)
    expect(hops[2].decision).toBeUndefined()
    expect(JSON.stringify(hops)).not.toContain('eyJ')
    expect(hops[2].request).toMatchObject({ method: 'POST', body: { method: 'POST', tool: 'query_account_payouts', arguments: { pageSize: 5 } } })
    expect(hops[1].request).toMatchObject({ method: 'LOCAL', text: 'Deterministic concierge routing' })
    expect(hops[0].request.body).toEqual({ method: 'POST', grant_type: 'password', redacted: true })
    expect(JSON.stringify(hops)).not.toContain('/api/console-data/run')
  })

  it('distinguishes a local denial, an unreachable door, waiting sign-in and no-specialist routing', () => {
    const hops = evidenceForTrace(data, ['r1', 'r2', 'r3', 'r4'], [
      { id: 'r1', hopId: 'mcp-payouts', status: 'refused', reason: 'The door requires act.sub.', detail: { status: 401, gatewayContacted: false, resultSource: 'lab-pre-check' } },
      { id: 'r2', hopId: 'mcp-payouts', status: 'unclear', reason: 'No readable result.', detail: { gatewayContacted: false, resultSource: 'door-unreachable' } },
      { id: 'r3', hopId: 'sign-in', status: 'awaiting-input', detail: {} },
      { id: 'r4', hopId: 'concierge-decides', status: 'completed', detail: { decision: { matched: false, specialist: null, tool: null } } },
    ])
    expect(hops.map((h) => h.verdict)).toEqual(['deny', 'error', 'error', 'ok'])
    expect(hops[0].decision.by).toBe('This lab, before gateway contact')
    expect(hops[1].decision).toBeUndefined()
    expect(hops[2].note).toMatch(/credentials/i)
    expect(hops[3].note).toMatch(/no specialist/i)
  })

  it('marks a dispatched tool and prerequisites without turning them into gateway checks', () => {
    const hops = evidenceForTrace(data, ['s1', 'd1', 'm1'])
    expect(hops[2].kind).toBe('tool-dispatched')
    expect(hops.some((hop) => hop.kind === 'gateway-check')).toBe(false)
    const partial = evidenceForTrace({ ...data, trace: [trace[0]], hops: [{ id: 'sign-in', n: 1, status: 'completed' }, { id: 'mcp-payouts', n: 6, status: 'not-run', title: 'Payouts tool' }] }, ['s1'])
    expect(partial).toHaveLength(1)
    expect(partial[0]).toMatchObject({ kind: 'sign-in', verdict: 'ok' })
    expect(partial.some((hop) => hop.id === 'delegation-chain')).toBe(false)
  })

  it('preserves an allowed Real variant and its bounded attribution in shared Details', () => {
    const [hop] = evidenceForTrace({ source: 'real', hops: [], trace: [{ id: 'allowed', hopId: 'mcp-payouts', status: 'completed', reason: 'The Privilege gateway allowed the actor-less token.', detail: { variant: 'skip-concierge', variantOutcome: 'allowed', variantChecker: 'gateway', variantClaims: { sub: 'jordan', act: { sub: null, jwk: 'never-project' }, private_key: 'never-project' }, actClaimPresent: true } }] }, ['allowed'])
    expect(hop.response.body).toMatchObject({ variant: 'skip-concierge', variantOutcome: 'allowed', variantChecker: 'gateway', actClaimPresent: true, claims: { sub: 'jordan', act: { sub: null } } })
    expect(JSON.stringify(hop)).not.toContain('never-project')
  })

  it('keeps redacted claims only, including nested delegation', () => {
    const cards = redactedTokens(data)
    expect(cards.text).toContain('Redacted token claims')
    expect(cards.text).toContain('jordan')
    expect(cards.text).toContain('agent')
    expect(JSON.stringify(cards)).not.toContain('access_token')
  })

  it('shows one decoded card for each redacted third-party request token', () => {
    const claims = { iss: 'https://issuer.example/', sub: 'jordan', aud: 'meridian-concierge', exp: 1900000000, act: { sub: 'northbridge-runner-01' } }
    const person = { role: 'person', source: 'mock', redacted: true, raw: null, claims: { ...claims, aud: 'meridian-web', client_id: 'meridian-web', scope: 'payouts.read', act: undefined } }
    const actor = { role: 'external-agent-domain', source: 'mock', redacted: true, raw: null, claims }
    const entries = [
      { id: 'sign-in', hopId: 'sign-in', status: 'completed', detail: { request: { grant_type: 'password' }, response: { status: 200 } }, tokens: [person] },
      { id: 'exchange', hopId: 'third-party-exchange', status: 'completed', detail: { request: { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: '<redacted>', actor_token: '<redacted>' }, response: { status: 200 } }, tokens: [actor] },
    ]
    const data = { source: 'mock', trace: entries, steps: [] }
    const hops = evidenceForTrace(data, reportedTraceIds(entries))
    for (const entry of hops.filter((hop) => hop.kind === 'actor-token')) {
      expect(entry.request.body.subject_token.payload).toEqual(person.claims)
      expect(entry.request.body.actor_token.payload).toEqual(claims)
    }
    const tokens = tokensOf(hops)
    expect(tokens).toHaveLength(2)
    expect(tokens.every((token) => token.payload && token.raw === null && !token.masked && !token.unreadable)).toBe(true)
    expect(JSON.stringify(tokens)).not.toContain('subject_token_redacted')
    const newerPerson = { ...person, claims: { ...person.claims, sub: 'newer-person' } }
    const laterSignIn = { ...entries[0], id: 'later-sign-in', tokens: [newerPerson] }
    const laterHops = evidenceForTrace({ ...data, trace: [...entries, laterSignIn] }, ['sign-in', 'exchange', 'later-sign-in'])
    const laterActor = laterHops.find((hop) => hop.kind === 'actor-token')
    expect(laterActor.request.body.subject_token.payload.sub).toBe('jordan')
    expect(laterSignIn.tokens).toEqual([newerPerson])
  })

  it('retains all six specific hop titles after catalog enrichment', () => {
    const steps = ['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts', 'mcp-payouts'].map((id, n) => ({ id, n: n + 1, title: id === 'mcp-payouts' ? 'Token -> MCP: query_account_payouts' : `Lab hop ${n + 1}` }))
    const trace = steps.map(({ id }, n) => ({ id: `hop-${n}`, hopId: id, status: id === 'mcp-payouts' ? 'refused' : 'completed', detail: {} }))
    const hops = evidenceForTrace({ source: 'mock', hops: steps, trace }, trace.map((entry) => entry.id))
    expect(hops.map((hop) => hop.title)).toEqual([...steps.slice(0, 5).map((step) => step.title), 'Token -> MCP: query_account_payouts'])
    expect(hops.map((hop) => hop.label)).toEqual(hops.map((hop) => hop.title))
    expect(hops.map((hop) => hop.narrative)).toEqual(hops.map((hop) => hop.title))
    expect(hops.map(({ from, to }) => [from, to])).toEqual([['jordan', 'as'], ['external', 'as'], ['external', 'as'], ['external', 'concierge'], ['concierge', 'as'], ['payouts-mcp', 'payouts-door']])
    expect(hops.some((hop) => hop.title === 'Agent token (live)')).toBe(false)
    expect(hops[5].verdict).toBe('deny')
  })

  it('reports results without claiming an authorization permit', () => {
    expect(replyForAction({ ok: true, reason: 'awaiting-sign-in' }, data).text).toMatch(/sign in/i)
    expect(replyForAction({ ok: true }, data, null, ['s1', 'd1', 'm1']).text).toMatch(/local backends/i)
    expect(replyForAction({ ok: true }, data, null, ['d1']).text).toMatch(/routing, not an authorization permit/i)
    expect(replyForAction({ ok: true }, { ...data, trace: [{ ...trace[1], detail: { decision: { matched: false } } }] }, null, ['d1']).text).toMatch(/no specialist/i)
    expect(replyForAction({ ok: false }, data).text).toMatch(/could not complete/i)
    const rows = [{ payoutId: 'po_8821', amount: 1840.2, date: '2026-10-19' }, { payoutId: 'po_8814', amount: 2185.1, date: '2026-10-16' }]
    expect(replyForAction({ ok: true }, { ...data, trace: [{ ...trace[2], detail: { ...trace[2].detail, result: { ...trace[2].detail.result, payouts: rows } } }] }, null, ['m1']).text).toBe('Your recent payouts are po_8821: USD 1840.20 on 2026-10-19; po_8814: USD 2185.10 on 2026-10-16. These are simulated Mock results, not a live account query.')
  })
})

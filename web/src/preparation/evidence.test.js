import { describe, expect, it } from 'vitest'
import { evidenceForTrace, replyForAction, redactedTokens } from './evidence.js'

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
    expect(partial.at(-1)).toMatchObject({ kind: 'tool-dispatched', verdict: 'skip', noCall: true })
    expect(partial.some((hop) => hop.id === 'delegation-chain')).toBe(false)
  })

  it('surfaces accepted experiment claims without calling them an ordinary completion or door decision', () => {
    const experiment = {
      id: 'e1', at: '2026-12-08T10:00:01Z', hopId: 'third-party-exchange', status: 'unclear',
      reason: 'The returned token has no act claim. No agent identity is recorded; nothing was sent to a door.',
      detail: { status: 200, response: { status: 200 }, experiment: { id: 'no-actor-token', exchangeAccepted: true, actClaimPresent: false, claims: { sub: 'jordan', raw: 'must-not-cross' } } },
    }
    const hops = evidenceForTrace(data, ['e1'], [experiment])
    expect(hops).toHaveLength(1)
    expect(hops[0].verdict).toBe('error')
    // The pinned catalog owns the terminal error fact; the safe response keeps
    // the measured console outcome and HTTP 200 experiment evidence.
    expect(hops[0].fact).toBe('failed')
    expect(hops[0].response.status).toBe(200)
    expect(hops[0].response.body.outcome).toBe('unclear')
    expect(hops[0].response.body.experiment).toEqual({ id: 'no-actor-token', exchangeAccepted: true, actClaimPresent: false, claims: { sub: 'jordan' } })
    expect(hops[0].decision).toBeUndefined()
    expect(hops[0].note).toMatch(/nothing was sent to a door/i)
    expect(JSON.stringify(hops)).not.toContain('must-not-cross')
  })

  it('keeps redacted claims only, including nested delegation', () => {
    const cards = redactedTokens(data)
    expect(cards.text).toContain('Redacted token claims')
    expect(cards.text).toContain('jordan')
    expect(cards.text).toContain('agent')
    expect(JSON.stringify(cards)).not.toContain('access_token')
  })

  it('reports results without claiming an authorization permit', () => {
    expect(replyForAction({ ok: true, reason: 'awaiting-sign-in' }, data).text).toMatch(/sign in/i)
    expect(replyForAction({ ok: true }, data, null, ['s1', 'd1', 'm1']).text).toMatch(/local backends/i)
    expect(replyForAction({ ok: true }, data, null, ['d1']).text).toMatch(/routing, not an authorization permit/i)
    expect(replyForAction({ ok: true }, { ...data, trace: [{ ...trace[1], detail: { decision: { matched: false } } }] }, null, ['d1']).text).toMatch(/no specialist/i)
    expect(replyForAction({ ok: false }, data).text).toMatch(/could not complete/i)
  })
})

// The Mock chat agent (rule 31): a fully OFFLINE interpreter over this lab's own step flow. It reads
// the visitor's message, runs the SAME flow.runStep hops the Hop buttons run — in order, with the
// lab's own refusals reachable by name — and answers with what the hops decided, quoting the lab's
// own step results. No model is called; the netguard's fetchImpl is never touched (rule 1).
import { decide } from './flow/router.js';
import { AGENT_LIMITS } from './chatAgent.js';

const HELP = [
  'I am this lab\'s mock concierge: I run the same hop walkthrough the page\'s buttons run — sign-in, the external agent\'s exchange, the concierge exchange and the Privilege door — one ask at a time, and I report what each hop decided.',
  'Say: "Show my recent payouts" (the happy path, end to end), "Pay someone $40" (routes to the payments specialist), "What if the agent comes from an unregistered platform?" (unknown-issuer refusal), "What if the exchange has no actor token?" (the actor chain refused), "What if the concierge skips the exchange?" (the door demands act.sub), "Pay through the wrong door" (tool-not-allowed), or "What can you do?".',
].join(' ');

// One alias class per ask family, in the visitor's words. First match wins; the payments router
// regex (/payment|pay someone|charge/) is the lab's own — the chat does not widen it.
const ALIASES = [
  { kind: 'unknown-iss', re: /unregistered platform|unknown issuer|never registered|untrusted platform|trust an issuer|no trusted-issuer row/i },
  { kind: 'no-actor-token', re: /no actor token|without an actor|actor token missing|omit the actor/i },
  { kind: 'skip-concierge', re: /skips? the exchange|without the exchange|no exchange|person'?s token (at|to) the door|skip the concierge/i },
  { kind: 'wrong-door', re: /wrong door|payments door|through the wrong|other specialist'?s tool|not allowed tool/i },
  { kind: 'walkthrough', re: /payout|payment|pay someone|charge|balance|account|show my|walkthrough|happy path|run the flow/i },
];

export function interpret(message) {
  const m = String(message ?? '');
  const hit = ALIASES.find((a) => a.re.test(m));
  if (!hit) return { kind: 'help' };
  return { kind: hit.kind };
}

// The intent text the concierge-decides hop receives for this ask (the lab's own router decides).
const INTENT = {
  walkthrough: 'Show my recent payouts',
  'skip-concierge': 'Show my recent payouts',
  'wrong-door': 'Take a payout through the payments door',
};

/**
 * One mock chat turn. deps: { flow, observe? } — the lab's own orchestrator (the object
 * /api/flow/run calls) and, when wired, the lab's own observeStep so a chat-driven hop leaves the
 * same run-observability decisions the button path leaves (rule 27). Returns
 * { reply, ok, steps } or { error: { status, code, message } }.
 * steps: one row per hop the ask ran: { step, ok, status?, refused?, decision?, headline }.
 */
export async function mockTurn({ message }, deps = {}) {
  const { flow } = deps;
  if (typeof message !== 'string') return { error: { status: 400, code: 'bad_message', message: 'message must be text.' } };
  if (message.length > AGENT_LIMITS.messageChars) return { error: { status: 400, code: 'bad_message', message: `A message longer than ${AGENT_LIMITS.messageChars} characters is refused.` } };
  const trimmed = message.trim();
  if (!trimmed) return { error: { status: 400, code: 'bad_message', message: 'The message is empty.' } };
  if (!flow) return { error: { status: 500, code: 'internal_error', message: 'The chat is not wired to the lab\'s flow.' } };

  const plan = interpret(trimmed);
  if (plan.kind === 'help') {
    return { reply: HELP, ok: false, steps: [] };
  }

  const steps = [];
  const runHop = async (stepId, overrides = {}, label) => {
    const result = await flow.runStep(stepId, overrides);
    deps.observe?.(stepId, result);
    const ok = result.ok !== false && !(typeof result.status === 'number' && result.status >= 400) && !result.refused;
    steps.push({
      step: stepId,
      ok,
      status: result.status,
      refused: result.refused ?? null,
      decision: result.decision ?? null,
      detail: result.result ?? result.response ?? null,
      headline: label ?? (ok ? 'went through' : 'refused'),
    });
    return { result, ok };
  };

  // The walkthrough's preconditions, run exactly as the buttons run them (unused since the
  // unconditional triple below covers every ask; kept only if a future ask needs a fresh state).
  const prime = async () => {
    await runHop('sign-in', {}, 'signed in');
    await runHop('external-agent', {}, 'external agent arrived');
    await runHop('third-party-exchange', {}, 'domain token minted');
  };

  try {
    // The walkthrough's preconditions for every ask that goes past the exchange hop: the person
    // signs in, the external agent arrives, the domain token is minted — the same three hops the
    // page's buttons run, in the same order, on the same flow object. Once per ask, never twice.
    await runHop('sign-in', {}, 'signed in');
    await runHop('external-agent', {}, 'external agent arrived');
    await runHop('third-party-exchange', {}, 'domain token minted');
    if (plan.kind === 'unknown-iss') {
      // The lab's own registry refusal (steps.js 'unknown-iss'): a subject token from an issuer
      // with no trusted-issuer row is refused at the exchange. Driven through the same
      // third-party-exchange hop the refusal chip teaches, with the lab's own words as the reply.
      const { result } = await runHop('third-party-exchange', {
        request: { method: 'POST', url: '{issuer}/as/token', headers: { Authorization: '{basic:meridian-concierge}', Accept: 'application/json' }, body: { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: 'not-a-token-from-this-registry', subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', actor_token: '{external_actor_token}', actor_token_type: 'urn:ietf:params:oauth:token-type:jwt', audience: 'meridian-concierge', scope: 'mp:concierge' } },
      }, 'unknown-issuer refusal');
      return {
        ok: false,
        reply: `The lab refused the exchange (HTTP ${result.status}, ${result.response?.error}): ${result.response?.error_description ?? 'no trusted-issuer row for it'}. Trust is established once at the authorization server — issuer string + JWKS — not by registering an app inside the platform.`,
        steps,
      };
    }
    if (plan.kind === 'no-actor-token') {
      const body = { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: '{external_subject_token}', subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', audience: 'meridian-concierge', scope: 'mp:concierge' };
      const { result } = await runHop('third-party-exchange', { request: { method: 'POST', url: '{issuer}/as/token', headers: { Authorization: '{basic:meridian-concierge}', Accept: 'application/json' }, body } }, 'no-actor-token refusal');
      return {
        ok: false,
        reply: `The lab refused the exchange (HTTP ${result.status}, ${result.response?.error}): ${result.response?.error_description ?? 'actor_token is required'}. The acting agent must present its own JWT: the actor chain is how the door later checks act.sub.`,
        steps,
      };
    }

    // The concierge decides (the lab's own deterministic router; its words, its regex). The visitor's
    // message IS the intent: the same decide() the concierge-decides hop runs, never a chat-side copy.
    const intent = plan.kind === 'wrong-door' ? INTENT[plan.kind] : trimmed;
    const concierge = await runHop('concierge-decides', { intent }, 'concierge decided');
    const decision = concierge.result.decision;

    if (plan.kind === 'skip-concierge') {
      // Present the person's own token at the payouts door (never exchanged): 401 required act.sub.
      const { result } = await runHop('mcp-payouts', { body: { door: 'meridian-payouts', token: '{token:person}', tool: decision.tool ?? 'query_account_payouts', arguments: {} } }, 'skip-concierge refusal');
      const refused = result.refused;
      return {
        ok: false,
        reply: refused
          ? `The door refused the call (HTTP ${refused.status}, ${refused.error}): ${refused.reason}`
          : 'The door let a never-exchanged person token through — that is a finding, not a pass.',
        steps,
      };
    }

    // Hop 5: the concierge exchanges for a specialist token (never passes the person's token).
    const ex = await runHop('exchange-payouts', {}, 'specialist token minted');
    if (!ex.ok) {
      return { ok: false, reply: `The exchange hop failed (HTTP ${ex.result.status ?? '?'}): ${ex.result.response?.error ?? 'unknown error'}.`, steps };
    }

    if (plan.kind === 'wrong-door') {
      const { result } = await runHop('mcp-payouts', { body: { door: 'meridian-payments', token: '{token:payouts}', tool: decision.tool ?? 'query_account_payouts', arguments: {} } }, 'wrong-door refusal');
      const refused = result.refused;
      return {
        ok: false,
        reply: refused
          ? `The lab refused the ask at the door hop: ${refused.error ?? 'refused'} — ${refused.reason ?? 'the policy lists only this specialist\'s tools, and that door is not this specialist\'s.'}`
          : 'The wrong door went through — that is a finding, not a pass.',
        steps,
      };
    }

    // The happy path: the specialist calls the door with its own token.
    // The happy path: the specialist calls the door with its own token. An unmatched walkthrough
    // intent (the router found no rule) never reaches the door with a null tool: answer first.
    if (!decision.matched) {
      return { ok: false, reply: `No specialist covers "${intent}": the concierge asks the person to rephrase (its own router's answer, quoted). Try "Show my recent payouts" or "Pay someone $40".`, steps };
    }
    const door = await runHop('mcp-payouts', { body: { door: 'meridian-payouts', token: '{token:payouts}', tool: decision.tool ?? 'query_account_payouts', arguments: {} } }, 'door decided');
    const refused = door.result.refused;
    if (refused) {
      return { ok: false, reply: `The door refused the call (HTTP ${refused.status}, ${refused.error}): ${refused.reason}`, steps };
    }
    const rows = Array.isArray(door.result.result?.payouts) ? door.result.result.payouts.length : 0;
    return {
      ok: true,
      reply: `Done: the concierge routed "${intent}" to the ${decision.specialist} (${decision.say}) — the exchange minted a specialist token (aud meridian-payouts-rs, act.sub meridian-concierge, scope mp:payouts) and the door let the call through: ${decision.tool} served ${rows} payout row${rows === 1 ? '' : 's'}. Every hop is in the captured-tokens panel and the run record.`,
      steps,
    };
  } catch (e) {
    // A hop can throw only on a lab bug; the chat must never 500 on a message. Report the hop's own
    // failure the way the page's error banner would, with the steps already run.
    return { ok: false, reply: `The walkthrough stopped early: ${String(e?.message || e).slice(0, 200)}`, steps };
  }
}

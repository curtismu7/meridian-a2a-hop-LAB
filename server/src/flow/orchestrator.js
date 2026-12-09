// The flow orchestrator: runs a step's request server-side, captures the token, decodes it,
// and records what changed vs the previous hop. In mock mode the "issuer" is in-process;
// no socket opens (the netguard proves it).
import { createIssuer } from '../../../stub-issuer/issuer.mjs'
import { createDoors } from '../../../stub-issuer/doors.mjs'
import { createBackends } from '../../../stub-issuer/backends.mjs'
import { resolvePlaceholders } from './placeholders.js'
import { decide } from './router.js'
import { STEPS, stepById } from './steps.js'
import { mockDoorExchange } from '../doorTrace.js'
import { noActorEvidence } from './noActor.js'

const EXPERIMENTS = new Set(['unknown-iss', 'actor-token-type-access', 'no-actor-token', 'skip-concierge'])

export class ExperimentBoundaryError extends Error {
  code = 'experiment_workspace_unsupported'
  status = 409
}

export function createFlow() {
  const issuer = createIssuer()
  const doors = createDoors({ platformKeys: issuer.platformKeys, iss: issuer.ISSUER })
  const backends = createBackends()

  // Captured tokens, in hop order. Each: { hop, label, raw, decoded, changed }.
  const captured = []
  const state = {}
  // Invalidate experiment state as well as ordinary sign-in/exchange completions that supplant it.
  let unknownIssuerGeneration = 0
  let exchangeQueue = Promise.resolve()
  let skipConciergeGeneration = 0

  // Keep an armed pair and its next Send together even though arming the issuer is asynchronous.
  function queuedExchange(task) {
    const result = exchangeQueue.then(task)
    exchangeQueue = result.then(() => {}, () => {})
    return result
  }

  function decode(raw) {
    try {
      const [, p] = raw.split('.')
      return JSON.parse(Buffer.from(p, 'base64url').toString('utf8'))
    } catch {
      return null
    }
  }

  function capture(label, raw) {
    const decoded = decode(raw)
    const prev = captured[captured.length - 1]?.decoded
    const changed = []
    if (prev && decoded) {
      for (const k of ['sub', 'aud', 'scope', 'client_id']) {
        if (JSON.stringify(prev[k]) !== JSON.stringify(decoded[k])) changed.push(k)
      }
      if (JSON.stringify(prev.act) !== JSON.stringify(decoded.act)) changed.push('act')
    }
    captured.push({ hop: captured.length + 1, label, raw, decoded, changed })
    return captured[captured.length - 1]
  }

  async function sendJson({ method, url, headers, body }) {
    // Mock mode: the only URLs are the in-process issuer routes and internal flow routes. No fetch.
    if (body?.actor_token_type === 'urn:ietf:params:oauth:token-type:access_token') return { status: 400, json: { error: 'invalid_request', error_description: 'Provided token type must be urn:ietf:params:oauth:token-type:jwt' } }
    if (url.endsWith('/as/token')) return tokenEndpoint(body, headers)
    if (url.endsWith('/jwks-external')) return { status: 200, json: issuer.externalJwks }
    return { status: 404, json: { error: 'unknown route' } }
  }

  async function tokenEndpoint(form, headers) {
    const grant = form.grant_type
    if (grant === 'urn:ietf:params:oauth:grant-type:token-exchange') {
      return exchange(form, headers)
    }
    if (grant === 'password') {
      const at = await issuer.issueAccessToken({
        sub: form.username || 'jordan',
        client_id: 'meridian-web',
        aud: 'meridian-web',
        scope: 'openid mp:concierge',
      })
      return { status: 200, json: { access_token: at, token_type: 'Bearer', expires_in: 300 } }
    }
    return { status: 400, json: { error: 'unsupported_grant_type' } }
  }

  async function exchange(form, _headers) {
    const isThirdParty = form.subject_token_type === 'urn:ietf:params:oauth:token-type:jwt'
    if (isThirdParty) {
      const problem = issuer.validateThirdPartyExchange(form)
      if (problem) return { status: problem.status, json: { error: problem.error, error_description: problem.error_description } }
      // Registry check: the issuer string must be a trusted issuer row.
      const decodedExt = decode(form.subject_token)
      if (!decodedExt || !issuer.trustedIssuers.has(decodedExt.iss)) {
        return { status: 400, json: { error: 'invalid_grant', error_description: 'Unknown issuer: no trusted-issuer row for it.' } }
      }
      const decodedActor = form.actor_token ? decode(form.actor_token) : null
      const at = await issuer.issueAccessToken({
        sub: decodedExt.sub,
        client_id: 'meridian-concierge',
        aud: form.audience || 'meridian-concierge',
        scope: form.scope || '',
        ...(decodedActor ? { act_sub: decodedActor.agent_id || 'external-agent', act_client_id: decodedExt.iss } : {}),
      })
      return { status: 200, json: { access_token: at, token_type: 'Bearer', expires_in: 300, issued_token_type: 'urn:ietf:params:oauth:token-type:access_token' } }
    }
    // Same-domain exchange (concierge -> specialist).
    const decoded = decode(form.subject_token)
    if (!decoded) return { status: 400, json: { error: 'invalid_grant', error_description: 'subject_token did not decode.' } }
    const audienceMap = { 'meridian-payouts-rs': 'meridian-payouts', 'meridian-payments-rs': 'meridian-payments' }
    const clientForAud = audienceMap[form.audience]
    if (!clientForAud) return { status: 400, json: { error: 'invalid_target', error_description: `Unknown audience ${form.audience}.` } }
    const at = await issuer.issueAccessToken({
      sub: decoded.sub,
      client_id: clientForAud,
      aud: form.audience,
      scope: form.scope || '',
      act_sub: 'meridian-concierge',
      act_client_id: 'meridian-concierge',
    })
    return { status: 200, json: { access_token: at, token_type: 'Bearer', expires_in: 300, issued_token_type: 'urn:ietf:params:oauth:token-type:access_token' } }
  }

  // Run one step: fill placeholders, send, capture tokens. Returns everything the UI renders.
  async function runStep(stepId, overrides = {}, ws) {
    const step = stepById(stepId)
    if (!step) return { ok: false, status: 404, error: 'unknown_step' }
    if (EXPERIMENTS.has(overrides.refusal) && ws?.id && ws.id !== 'default') throw new ExperimentBoundaryError('Named Mock experiments are available only in the default workspace because their in-memory tokens are not workspace-scoped.')
    if (['sign-in', 'external-agent', 'third-party-exchange', 'concierge-decides', 'exchange-payouts'].includes(stepId)) {
      skipConciergeGeneration += 1
      state.skipConciergeToken = null
    }

    if (stepId === 'concierge-decides') {
      const decision = decide(overrides.intent ?? 'Show my recent payouts')
      return { ok: true, step: stepId, decision }
    }

    if (stepId === 'external-agent' || (stepId === 'third-party-exchange' && !Object.hasOwn(overrides, 'refusal'))) {
      return queuedExchange(() => executeFlowStep(stepId, step, overrides))
    }
    return executeFlowStep(stepId, step, overrides)
  }

  async function executeFlowStep(stepId, step, overrides) {
    if (stepId === 'external-agent') {
      // A successful ordinary mint disarms the experiment; the untrusted pair never replaces the trusted state.
      const generation = ++unknownIssuerGeneration
      state.pendingUnknownIssuer = null
      if (overrides.refusal === 'unknown-iss') {
        const external = await mintExternalTokens({ issuer: 'https://unregistered-issuer.invalid' })
        if (generation !== unknownIssuerGeneration) return { ok: false, step: stepId, status: 409, response: { error: 'superseded_experiment', error_description: 'This experiment was superseded by a later mint or Reset; run it again.' } }
        state.pendingUnknownIssuer = external
        return { ok: true, step: stepId, external, response: { note: 'The mock simulation signed a separate pair with an unregistered issuer. No exchange has happened yet.', trustedIssuerRegistered: false, next: 'Open Third-party exchange and Send to use this pair once. The mock PingOne simulation will refuse it; a following normal Send uses the trusted pair again.' }, request: step.request }
      }
      // The external agent presents its platform-signed JWTs: mint them (stub for the real platform's key)
      // and stash them so the next hop's placeholders {external_subject_token}/{external_actor_token} resolve.
      if (!state.externalSubjectToken) await mintExternalTokens()
      const req = resolvePlaceholders({ ...step.request, ...overrides.request }, ctx())
      const res = await sendJson(req)
      return { ok: res.status < 400, step: stepId, status: res.status, response: res.json, request: req, external: { subject: state.externalSubjectToken, actor: state.externalActorToken } }
    }

    if (stepId === 'third-party-exchange' && ['actor-token-type-access', 'no-actor-token'].includes(overrides.refusal) && (!state.externalSubjectToken || !state.externalActorToken)) {
      return { ok: false, step: stepId, status: 400, refused: false, variant: overrides.refusal, variantOutcome: 'unknown', outcome: 'The mock simulation could not test this exchange: mint external-agent tokens first.', response: { error: 'missing_external_tokens', error_description: 'Mint external-agent tokens before testing this exchange.' } }
    }
    if (stepId === 'third-party-exchange' && overrides.refusal === 'actor-token-type-access') {
      const request = resolvePlaceholders({ ...step.request, ...overrides.request }, { ...ctx(), tokens: state.tokens ?? {} })
      request.body = { ...request.body, actor_token_type: 'urn:ietf:params:oauth:token-type:access_token' }
      const res = await sendJson(request)
      return { ok: false, step: stepId, status: res.status, refused: true, variant: 'actor-token-type-access', variantOutcome: 'refused', outcome: 'The mock PingOne simulation refused the non-JWT actor token type; the normal captured chain is unchanged.', response: res.json, request }
    }
    if (stepId === 'mcp-payouts') {
      const actorless = !Object.hasOwn(overrides, 'body') && typeof state.skipConciergeToken === 'string'
      const heldToken = actorless ? state.skipConciergeToken : null
      const variant = actorless ? 'skip-concierge' : overrides.body?.door === 'meridian-payments' ? 'wrong-door' : overrides.body?.tool !== undefined && overrides.body.tool !== step.request.body.tool ? 'other-specialist-tool' : null
      // Any explicit experiment or ordinary Send consumes the held token; it never silently alters a custom door request.
      state.skipConciergeToken = null
      const body = resolvePlaceholders(overrides.body ?? step.request.body, { ...ctx(), tokens: { ...(state.tokens ?? {}), ...(heldToken ? { payouts: heldToken } : {}) } })
      const detail = doors.checkDoorDetailed(body.door, body.token, body.tool)
      const exchange = (status, answer, extra) => ({ step, doorId: body.door, token: body.token, tool: body.tool, args: body.arguments, detail, status, body: answer, extra })
      if (actorless && !decode(heldToken)?.act?.sub) {
        const evidence = noActorEvidence(heldToken)
        const readable = typeof evidence.actClaimPresent === 'boolean'
        const refused = readable
          ? { status: 401, error: 'missing_act_sub', reason: 'The Mock lab requires an act.sub claim identifying the delegating agent.' }
          : { status: 401, error: 'invalid_token', reason: "The Mock lab's own claim check refused the call: the held token did not decode, so act.sub absence could not be established." }
        const check = readable
          ? { id: 'act.sub', label: 'Required claim: act.sub', outcome: 'fail', evidence: 'act.sub is absent' }
          : { id: 'token.decode', label: 'Token claims can be decoded', outcome: 'fail', evidence: 'act.sub presence is unknown because the token did not decode' }
        return { ok: true, step: stepId, variant: 'skip-concierge', variantOutcome: readable ? 'refused' : 'unknown', variantChecker: 'lab', variantCheck: 'claim', ...evidence, outcome: readable ? "The Mock lab's own claim check refused the actor-less token as expected: act.sub is missing. No real Privilege gateway was called; the one-shot token is consumed." : "The Mock lab's claim check cannot test required act.sub because this held token did not decode. The one-shot token is consumed; no real Privilege gateway was called and no missing-actor refusal was established.", refused, gatewayTrace: [mockDoorExchange({ ...exchange(401, refused), detail: { checks: [check] } })] }
      }
      if (detail.refusal) {
        const variantCheck = 'claim'
        const refused = variant ? { ...detail.refusal, reason: `The Mock lab's simulated local ${variantCheck} check refused this call: ${detail.refusal.reason.replace(/^Privilege refuses: /, '')}. No real Privilege gateway answered.` } : detail.refusal
        return { ok: true, step: stepId, ...(variant ? { variant, variantOutcome: 'refused', variantChecker: 'lab', variantCheck, outcome: `The Mock lab's simulated local ${variantCheck} check refused this call (${detail.refusal.error}). No real Privilege gateway answered.` } : {}), refused, gatewayTrace: [mockDoorExchange(exchange(refused.status, refused))] }
      }
      if (body.tool === 'query_account_payouts') {
        const result = { status: 200, payouts: backends.queryAccountPayouts(body.arguments) }
        return { ok: true, step: stepId, result, gatewayTrace: [mockDoorExchange(exchange(200, result))] }
      }
      const refused = { status: 403, error: 'tool_not_allowed', reason: `The policy lists only this specialist's tools, and ${body.tool} is not one.` }
      const extra = { id: 'backend', label: "Specialist's backend serves the call", outcome: 'fail', evidence: refused.reason }
      return { ok: true, step: stepId, refused, gatewayTrace: [mockDoorExchange(exchange(403, refused, extra))] }
    }

    if (stepId === 'exchange-payouts' && overrides.refusal === 'skip-concierge') {
      const generation = skipConciergeGeneration
      const person = state.tokens?.person
      if (!person) return { ok: false, step: stepId, status: 400, variant: 'skip-concierge', variantOutcome: 'unknown', outcome: 'The mock simulation could not test skip concierge: sign in first.', response: { error: 'no_person_token', error_description: 'Sign in first so the mock simulation can exchange the person token without a concierge actor.' } }
      const access_token = await issuer.issueAccessToken({ sub: decode(person)?.sub, client_id: 'meridian-payouts', aud: 'meridian-payouts-rs', scope: 'mp:payouts' })
      if (generation === skipConciergeGeneration) state.skipConciergeToken = access_token
      const actorlessBody = { ...step.request.body }
      delete actorlessBody.actor_token
      delete actorlessBody.actor_token_type
      const request = resolvePlaceholders({ ...step.request, body: actorlessBody }, { ...ctx(), tokens: state.tokens })
      return { ok: true, step: stepId, status: 200, refused: false, variant: 'skip-concierge', variantOutcome: 'accepted', outcome: 'The mock PingOne simulation accepted the actor-less exchange as expected. The next door Send uses its actor-less token once; the normal delegation chain is unchanged.', response: { access_token: '[Mock experiment token redacted from reply and logs]', token_type: 'Bearer', expires_in: 300, issued_token_type: 'urn:ietf:params:oauth:token-type:access_token' }, request, ...noActorEvidence(access_token) }
    }
    const request = { ...step.request, ...overrides.request }
    if (stepId === 'third-party-exchange' && !Object.hasOwn(overrides, 'refusal') && state.pendingUnknownIssuer) {
      const response = { error: 'invalid_request', error_description: 'token issuer does not match any Trusted Issuer assigned to the application' }
      const external = state.pendingUnknownIssuer
      state.pendingUnknownIssuer = null
      // Display the same experiment pair the simulated issuer refused, not the retained trusted pair.
      const attempt = resolvePlaceholders(request, { ...ctx(), externalSubjectToken: external.subject, externalActorToken: external.actor })
      return { ok: false, step: stepId, status: 400, refused: true, variant: 'unknown-iss', variantOutcome: 'refused', outcome: 'The mock PingOne simulation refused this exchange: its issuer is not in the trusted-issuer registry. The one-shot pair is consumed and the normal trusted chain is unchanged.', response, request: attempt }
    }
    const noActor = stepId === 'third-party-exchange' && overrides.refusal === 'no-actor-token'
    if (stepId === 'third-party-exchange' && ['actor-token-type-access', 'no-actor-token'].includes(overrides.refusal)) {
      // The browser sends named experiments; build their requests without client-built exchange fields.
      request.body = { ...request.body }
      if (overrides.refusal === 'actor-token-type-access') request.body.actor_token_type = 'urn:ietf:params:oauth:token-type:access_token'
      else {
        delete request.body.actor_token
        delete request.body.actor_token_type
      }
    }
    const req = resolvePlaceholders(request, { ...ctx(), tokens: state.tokens ?? {} })
    const res = await sendJson(req)

    if (res.status === 200 && res.json?.access_token && !noActor) {
      // A repeated Mock sign-in keeps the still-valid external exchange inputs.
      // The next explicit third-party exchange captures the new descendant token.
      const tokenKey = stepId === 'sign-in' ? 'person' : stepId === 'third-party-exchange' ? 'concierge' : 'payouts'
      state.tokens = { ...(state.tokens ?? {}), [tokenKey]: res.json.access_token }
      capture(step.title, res.json.access_token)
    }
    // An accepted experiment exposes decoded claims only and never replaces the normal captured chain.
    const evidence = noActor && res.status === 200 ? noActorEvidence(res.json?.access_token) : {}
    const outcome = noActor && res.status === 200
      ? evidence.actClaimPresent === false
        ? 'The mock PingOne simulation accepted as expected and issued a token without act. Nothing records which agent acted; consumers that need that identity must require act.sub. The normal delegation chain is unchanged, and this experiment was not sent to a door.'
        : evidence.actClaimPresent ? 'The exchange was accepted, but the returned token unexpectedly contains act; inspect its claims rather than assuming actor attribution is missing.'
          : 'The exchange was accepted, but its returned claims could not be decoded, so act absence could not be established.'
      : noActor ? 'The mock issuer refused the no-actor exchange; acceptance was expected. This is an actual refusal, not the measured behavior.' : undefined
    return { ok: res.status < 400, step: stepId, ...(noActor ? { variant: 'no-actor-token', variantOutcome: res.status < 400 ? 'accepted' : 'refused', refused: res.status >= 400, outcome, ...evidence } : {}), status: res.status, response: res.json, request: req }
  }

  function ctx() {
    return {
      issuer: issuer.ISSUER,
      externalSubjectToken: state.externalSubjectToken,
      externalActorToken: state.externalActorToken,
    }
  }

  function setExternalTokens({ subject, actor }) {
    state.externalSubjectToken = subject
    state.externalActorToken = actor
  }

  async function mintExternalTokens({ issuer: issuerId } = {}) {
    if (!issuerId) {
      // Both ordinary mint routes supplant an armed one-shot experiment.
      // Do this before signing so a late unknown-issuer reply cannot re-arm it.
      unknownIssuerGeneration += 1
      state.pendingUnknownIssuer = null
    }
    const external = {
      subject: await issuer.issueExternalToken({ sub: 'jordan', agent_id: 'northbridge-runner-01', aud: 'meridian-concierge', ...(issuerId ? { iss: issuerId } : {}) }),
      actor: await issuer.issueExternalToken({ sub: 'northbridge-runner-01', agent_id: 'northbridge-runner-01', aud: 'meridian-concierge', ...(issuerId ? { iss: issuerId } : {}) }),
    }
    if (issuerId) return external
    setExternalTokens(external)
    return external
  }

  function reset() {
    unknownIssuerGeneration += 1
    skipConciergeGeneration += 1
    captured.length = 0
    for (const k of Object.keys(state)) delete state[k]
    backends.reset()
  }

  return { STEPS, runStep, mintExternalTokens, reset, get captured() { return captured }, issuer, doors, backends }
}

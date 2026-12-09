// Real-mode flow: mirrors the mock step list, but every exchange hits real PingOne and every tool call
// goes through the live Privilege doors. The same step ids, the same refusal teaching points.
import { createPingOne } from '../pingone.js'
import { createDoors } from '../../../stub-issuer/doors.mjs' // reuse the same required-claims policy checks on real tokens
import { createKeys } from '../../../stub-issuer/keys.mjs'
import { realDoorExchange, failedDoorExchange } from '../doorTrace.js'
import { doorReplyOutcome } from '../runLog.js'
import { stepById } from './steps.js'
import { noActorEvidence } from './noActor.js'

const ISSUER = 'https://issuer.meridian.example' // only used to label mock tokens; real tokens carry PingOne iss
// These OAuth errors describe a rejected token-exchange request, not a transport, client-authentication or server failure.
const REQUEST_OAUTH_ERRORS = new Set(['invalid_request', 'invalid_grant', 'unsupported_token_type', 'invalid_target'])

function decode(raw) {
  try {
    const [, p] = raw.split('.')
    return JSON.parse(Buffer.from(p, 'base64url').toString('utf8'))
  } catch {
    return null
  }
}

export function createRealFlow({ netguard, pingone: injectedPingone } = {}) {
  let pingone = injectedPingone ?? null
  function getPingOne() {
    if (!pingone) {
      const envId = process.env.MERIDIAN_PINGONE_ENV_ID
      pingone = createPingOne({
        envId,
        fetchImpl: netguard.fetchImpl,
        externalSigner: realExternalSigner(),
      })
    }
    return pingone
  }
  // Real tokens come from PingOne (RS256) - we cannot verify them locally without the JWKS. For the demo
  // door checks we decode claims and enforce the policy rules (the gateway does cryptographic verification).
  const doors = createDoors({ platformKeys: localVerifierKeys(), iss: `https://auth.pingone.com/${process.env.MERIDIAN_PINGONE_ENV_ID || 'unset'}/as` })
  // In real mode client_id is the PingOne app UUID; map the door policy onto the live ids.
  const CLIENT_IDS = {
    'meridian-payouts': process.env.MERIDIAN_PAYOUTS_CLIENT_ID,
    'meridian-payments': process.env.MERIDIAN_PAYMENTS_CLIENT_ID,
    'meridian-concierge': process.env.MERIDIAN_CONCIERGE_CLIENT_ID,
  }
  for (const d of Object.values(doors.doors)) d.requiredClientId = CLIENT_IDS[d.requiredClientId] || d.requiredClientId
  // Patch verify to decode-only in real mode (signature verified by PingOne at issuance; doors re-verified live).
  doors.checkDoorReal = (doorId, token, tool) => checkDoorClaims(doors.doors[doorId], decode(token), tool)

  const captured = []
  const state = { tokens: {}, piFlow: null }
  let skipConciergeGeneration = 0
  function disarmSkipConcierge() {
    skipConciergeGeneration += 1
    state.skipConciergeToken = null
  }

  function capture(label, raw) {
    const decoded = decode(raw)
    const prev = captured.at(-1)?.decoded
    const changed = []
    if (prev && decoded) {
      for (const k of ['sub', 'aud', 'scope', 'client_id']) {
        if (JSON.stringify(prev[k]) !== JSON.stringify(decoded[k])) changed.push(k)
      }
      if (JSON.stringify(prev.act) !== JSON.stringify(decoded.act)) changed.push('act')
    }
    captured.push({ hop: captured.length + 1, label, raw, decoded, changed })
    return captured.at(-1)
  }

  function checkDoorClaims(door, p, tool) {
    if (!p) return { status: 401, error: 'invalid_token', reason: "The lab's own claim check refused the call: the token did not decode." }
    if (!p.act || !p.act.sub) {
      // The separate skip-concierge experiment may have act.sub null; either way, this door requires an actor.
      return {
        status: 401,
        error: 'missing_act_sub',
        reason: `The lab's own claim check refused the call: this door requires act.sub. A person's own token checks the person, not the chain. (test H-4)`,
      }
    }
    const scopeName = door.tools.includes('query_account_payouts') ? 'mp:payouts' : 'mp:payments'
    const scopedOk = (p.scope || '').includes(scopeName)
    if (!scopedOk) {
      return {
        status: 403,
        error: 'insufficient_scope',
        reason: `The lab's own claim check refused the call: this token is not scoped for this specialist's door (aud ${JSON.stringify(p.aud)}, scope ${p.scope || 'none'}). (test H-7)`,
      }
    }
    if (p.client_id !== door.requiredClientId) {
      return {
        status: 403,
        error: 'not_scoped_for_specialist',
        reason: `The lab's own claim check refused the call: this token was issued to another client (client_id ${p.client_id ?? 'absent'}); this door's claim check lists only ${door.requiredClientId}'s tools. (test H-3)`,
      }
    }
    if (tool && !door.tools.includes(tool)) {
      return {
        status: 403,
        error: 'tool_not_allowed',
        reason: `The lab's own claim check refused the call: this door's claim check lists only this specialist's tools, and ${tool} is not one. (test H-5)`,
      }
    }
    return null
  }

  async function runStep(stepId, overrides = {}) {
    // An accepted actor-less token is an experiment, not the normal chain. Only a normal Send of step 6 may consume it.
    // Other steps, request bodies, or door/tool variants disarm it. Only the fixed UI's payouts door/token/tool may carry it.
    const supplied = overrides && typeof overrides === 'object' && !Array.isArray(overrides) ? overrides : {}
    const door = supplied.body?.door || supplied.door
    const tool = supplied.body?.tool || supplied.tool
    const tokenRef = supplied.body?.token || supplied.token
    const doorExperiment = stepId !== 'mcp-payouts' || supplied.refusal ||
      (door && door !== 'meridian-payouts') || (tool && tool !== 'query_account_payouts') || (tokenRef && tokenRef !== '{token:payouts}')
    if (doorExperiment) disarmSkipConcierge()
    const C = (n) => process.env[`MERIDIAN_${n}_CLIENT_ID`]
    const S = (n) => process.env[`MERIDIAN_${n}_CLIENT_SECRET`]

    // Validate the complete request envelope before any PingOne call, including sign-in.
    if (!allowedRealOverrides(stepId, overrides)) {
      return { ok: false, step: stepId, status: 400, response: { error: 'unsupported_real_override', error_description: 'Real mode accepts only the fixed refusal variants; request bodies, URLs, headers, grant types and scopes are built by the server.' } }
    }

    if (stepId === 'sign-in') {
      // pi.flow native sign-in: open the flow and hand the UI its state. The UI collects credentials and
      // calls /api/flow/real/sign-in-submit, then resume+exchange happens server-side.
      const opened = await getPingOne().openFlow({
        clientId: C('WEB'),
        clientSecret: S('WEB'),
        redirectUri: process.env.MERIDIAN_WEB_REDIRECT_URI || 'http://127.0.0.1:7720/api/auth/callback',
        loginHint: process.env.MERIDIAN_USER_USERNAME || 'jordan.ellis',
      })
      if (opened.transportError) return { ok: false, step: stepId, status: opened.status, response: { error: 'signin_unreachable', error_description: opened.error_description } }
      if (!opened.flow?.id) return { ok: false, step: stepId, status: opened.status, response: opened.flow }
      state.piFlow = { flowId: opened.flow.id, cookies: opened.cookies, codeVerifier: opened.codeVerifier }
      return { ok: true, step: stepId, piFlow: { id: opened.flow.id, status: opened.flow.status, _embedded: opened.flow._embedded } }
    }

    // Console's journal owns run-generation evidence boundaries. The ordinary
    // downstream token remains usable as in the classic Door flow; only the
    // one-shot experiment token is cleared by a repeat sign-in.

    if (stepId === 'external-agent') {
      const unknownIssuer = overrides.refusal === 'unknown-iss'
      const { subject, actor } = await getPingOne().mintExternalTokens({ aud: process.env.MERIDIAN_RESOURCE_AUD || 'meridian-api', issuer: unknownIssuer ? 'https://unregistered-issuer.invalid' : undefined })
      // Both mint buttons replace the previous armed experiment; a normal mint restores the trusted pair.
      state.pendingUnknownIssuer = null
      if (unknownIssuer) {
        // One-shot only: never poison the trusted generation or captured descendants.
        state.pendingUnknownIssuer = { subject, actor }
        return { ok: true, step: stepId, external: { subject, actor }, response: { note: 'A separate pair was signed with an unregistered issuer. No PingOne exchange has happened at this minting step.', trustedIssuerRegistered: false, next: 'Open Third-party exchange and Send to use this pair once. PingOne decides whether to refuse that exchange; a following normal Send uses the trusted pair again.' } }
      }
      // Replacing the external generation starts a fresh descendant chain.
      state.tokens = { person: state.tokens.person }
      state.externalSubjectToken = subject
      state.externalActorToken = actor
      return { ok: true, step: stepId, renewsChain: true, external: { subject, actor }, response: { note: 'Platform-signed JWTs minted; trusted issuer is registered in PingOne.' } }
    }

    if (stepId === 'third-party-exchange') {
      const explicit = Object.hasOwn(overrides, 'refusal')
      // An explicit actor fault never borrows or consumes the issuer experiment.
      const variant = explicit ? overrides.refusal : state.pendingUnknownIssuer ? 'unknown-iss' : null
      const unknownPair = explicit ? null : state.pendingUnknownIssuer
      if (!explicit) state.pendingUnknownIssuer = null
      const { subject, actor } = unknownPair ?? { subject: state.externalSubjectToken, actor: state.externalActorToken }
      if (typeof subject !== 'string' || !subject || (variant !== 'no-actor-token' && (typeof actor !== 'string' || !actor))) {
        return { ok: false, step: stepId, ...(variant ? { variant, variantOutcome: 'unknown', outcome: 'Could not test this exchange: mint external-agent tokens first.' } : {}), status: 400, response: { error: 'missing_external_tokens', error_description: 'Mint external-agent tokens before testing this exchange.' } }
      }
      const now = Math.floor(Date.now() / 1000)
      const expired = (raw) => {
        const exp = decode(raw)?.exp
        return typeof exp === 'number' && exp <= now
      }
      if (expired(subject) || (variant !== 'no-actor-token' && expired(actor))) {
        return { ok: false, step: stepId, ...(variant ? { variant, variantOutcome: 'unknown' } : {}), status: 400, response: { error: 'expired_external_tokens', error_description: 'The external-agent tokens have expired. Mint a new pair before testing this exchange.' } }
      }
      const res = await getPingOne().thirdPartyExchange({
        clientId: C('CONCIERGE'),
        clientSecret: S('CONCIERGE'),
        subjectToken: subject,
        actorToken: variant === 'no-actor-token' ? undefined : actor,
        actorTokenType: variant === 'no-actor-token' ? undefined : variant === 'actor-token-type-access' ? 'urn:ietf:params:oauth:token-type:access_token' : 'urn:ietf:params:oauth:token-type:jwt',
        scope: 'mp:concierge',
      })
      const accepted = res.status >= 200 && res.status < 300
      const refused = res.status === 400 && REQUEST_OAUTH_ERRORS.has(res.json?.error)
      const reply = res.json && typeof res.json === 'object' && !Array.isArray(res.json) ? res.json : {}
      const ok = accepted
      if (!variant && accepted && reply.access_token) capture('Third-party exchange: external agent -> domain token', reply.access_token)
      const evidence = variant === 'no-actor-token' && accepted ? noActorEvidence(reply.access_token) : {}
      const outcome = variant === 'no-actor-token' && accepted
        ? evidence.actClaimPresent === false
          ? 'PingOne accepted as expected and issued a token without act. Nothing records which agent acted; consumers that need that identity must require act.sub. The normal delegation chain is unchanged, and this experiment was not sent to a door.'
          : evidence.actClaimPresent ? 'PingOne accepted the no-actor exchange, but the returned token unexpectedly contains act; inspect its claims rather than assuming actor attribution is missing.'
            : 'PingOne accepted the no-actor exchange, but its returned claims could not be decoded, so act absence could not be established.'
        : variant === 'no-actor-token' && refused ? 'PingOne refused the no-actor exchange; acceptance was expected. This is an actual refusal, not the measured behavior.'
          : accepted ? 'PingOne accepted this variant; it was not refused.'
            : refused ? 'PingOne refused this OAuth token-exchange request.'
              : res.transportError ? 'Could not establish whether PingOne refused this variant because the exchange did not answer.'
                : `HTTP ${res.status}${reply.error ? ` (${reply.error})` : ''} could not establish whether PingOne refused this variant.`
      return { ok, step: stepId, ...(variant ? { variant, refused, variantOutcome: accepted ? 'accepted' : refused ? 'refused' : 'unknown', outcome, ...evidence } : {}), status: res.status, response: reply, request: res.request }
    }

    if (stepId === 'concierge-decides') {
      // Same deterministic router (the Real LLM toggle is a v1.1 item); the decision inputs are the intent only.
      const { decide } = await import('./router.js')
      return { ok: true, step: stepId, decision: decide(overrides.intent ?? 'Show my recent payouts') }
    }

    if (stepId === 'exchange-payouts') {
      const variant = overrides.refusal === 'skip-concierge' ? overrides.refusal : null
      // A new exchange disarms the held token and prevents any earlier, still-running exchange from arming its late reply.
      disarmSkipConcierge()
      const generation = skipConciergeGeneration
      const person = state.tokens.person
      if (!person) return { ok: false, step: stepId, ...(variant ? { variant, variantOutcome: 'unknown', outcome: 'Could not test the skip-concierge variant: sign in first.' } : {}), status: 400, response: { error: 'no_person_token', error_description: variant ? 'Sign in first so the person token can be exchanged without a concierge actor.' : 'Sign in first.' } }
      // The third-party agent token rides as actor_token (jwt type): the resource's act attribute maps
      // actorToken.sub, so the specialist token carries act.sub = the external agent. The fixed
      // skip-concierge fault omits that actor; its actual returned claims and next-door result are shown separately.
      const res = await getPingOne().specialistExchange({
        clientId: C('PAYOUTS'),
        clientSecret: S('PAYOUTS'),
        subjectToken: person,
        scope: 'mp:payouts',
        actorToken: variant ? undefined : state.externalActorToken, // third-party jwt: act.sub maps from its sub (measured live)
      })
      const accepted = res.status >= 200 && res.status < 300
      const refused = res.status === 400 && REQUEST_OAUTH_ERRORS.has(res.json?.error)
      const reply = res.json && typeof res.json === 'object' && !Array.isArray(res.json) ? res.json : {}
      if (!variant && reply.access_token) {
        state.tokens.payouts = reply.access_token
        capture('Exchange: concierge -> payouts', reply.access_token)
      }
      if (generation === skipConciergeGeneration && variant === 'skip-concierge' && accepted && typeof reply.access_token === 'string' && reply.access_token) {
        state.skipConciergeToken = reply.access_token
      }
      const evidence = accepted && variant === 'skip-concierge' ? noActorEvidence(reply.access_token) : {}
      const outcome = accepted && variant === 'skip-concierge'
        ? 'PingOne accepted the actor-less exchange as expected. The delegated-access check is at the next door Send, which uses this token once; the normal delegation chain is unchanged.'
        : accepted ? 'PingOne accepted this variant; it was not refused.'
        : refused ? 'PingOne refused this OAuth token-exchange request.'
          : res.transportError ? 'Could not establish whether PingOne refused this variant because the exchange did not answer.'
            : `HTTP ${res.status}${reply.error ? ` (${reply.error})` : ''} could not establish whether PingOne refused this variant.`
      return { ok: variant ? accepted : res.status < 400, step: stepId, ...(variant ? { variant, refused, variantOutcome: accepted ? 'accepted' : refused ? 'refused' : 'unknown', outcome, ...evidence } : {}), status: res.status, response: reply, request: res.request, actorTokenPresent: !variant && Boolean(state.externalActorToken) }
    }

    if (stepId === 'mcp-payouts') {
      // Honor the same override shape as mock mode: overrides.body { door, token, tool } (the refusal chips use it).
      const body = overrides.body || {}
      const doorId = body.door || overrides.door || 'meridian-payouts'
      const actorless = !doorExperiment && (!body.token || body.token === '{token:payouts}') && typeof state.skipConciergeToken === 'string'
      // Consume before any local check so a refusal or a malformed reply can never make the experiment repeat.
      const heldToken = actorless ? state.skipConciergeToken : null
      disarmSkipConcierge()
      const token = heldToken || (tokenRef ? resolveTokenRef(tokenRef) : state.tokens.payouts)
      if (!token) return { ok: false, step: stepId, status: 400, response: { error: 'no_payouts_token', error_description: 'Exchange for payouts first.' } }
      const tool = body.tool || overrides.tool || 'query_account_payouts'
      const doorCheck = doors.checkDoorReal(doorId, token, tool)
      // The retained token can precede the newest sign-in. Let run observability
      // attribute this exact call from the token sent, not another capture.
      const variant = { sentToken: token, ...(actorless ? { variant: 'skip-concierge', variantChecker: 'lab', ...noActorEvidence(heldToken) } : {}) }
      // Nothing below this line is sent to the gateway when this lab refuses first or no door URL is set: no trace, and the page says why.
      if (doorCheck) {
        const unreadableHeldToken = actorless && doorCheck.error === 'invalid_token'
        return { ok: true, step: stepId, ...variant, ...(actorless ? unreadableHeldToken
          ? { variantOutcome: 'unknown', outcome: "The lab's claim check could not decode the held token, so required act.sub presence is unknown; no missing-actor refusal was established. The one-shot token is consumed and nothing was sent to the Privilege gateway." }
          : { variantOutcome: 'refused', outcome: `The lab's own claim check refused the actor-less token before anything was sent to the Privilege gateway: ${doorCheck.reason}` } : {}), refused: doorCheck, traceNote: actorless ? unreadableHeldToken ? "The lab's claim check could not decode the held token; no allow or refusal was established before anything was sent to the Privilege gateway." : "The lab's own claim check refused the actor-less token before anything was sent to the Privilege gateway." : "This lab's own claim check refused the call before anything was sent to the gateway, so the gateway did nothing here." }
      }
      // Live door: POST the tools/call to the configured Privilege door URL. Until doors are registered,
      // return the tool result from the local backends and say so (honest banner covers mode).
      const doorUrl = process.env.MERIDIAN_MCP_DOOR_PAYOUTS_URL
      if (!doorUrl) {
        const { createBackends } = await import('../../../stub-issuer/backends.mjs')
        if (!state.backends) state.backends = createBackends()
        return { ok: true, step: stepId, ...variant, ...(actorless ? { variantOutcome: 'unknown', outcome: 'No Privilege gateway door is configured. The local backend answered, but that does not establish whether the gateway would allow the actor-less token.' } : {}), result: { status: 200, payouts: state.backends.queryAccountPayouts(overrides.arguments || { pageSize: 5 }), via: 'local backends (doors not registered yet)' }, traceNote: actorless ? 'No door URL is set, so the local backend answered the actor-less token call and nothing was sent to the gateway. No Privilege allow or refusal was established.' : 'No door URL is set, so the lab answered from its local backends and nothing was sent to the gateway.' }
      }
      const rpc = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: overrides.arguments || { pageSize: 5 } } }
      const traceStep = stepById(stepId)
      let res
      let text
      try {
        res = await netguard.fetchImpl(doorUrl, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
          body: JSON.stringify(rpc),
        })
        text = await res.text()
      } catch (error) {
        return { ok: false, step: stepId, ...variant, ...(actorless ? { variantChecker: 'gateway', variantOutcome: 'unknown', outcome: 'The Privilege gateway did not answer, so no allow or refusal was established for the actor-less token.' } : {}), status: 502, response: { error: 'door_unreachable', error_description: 'The call to the door did not complete.' }, gatewayTrace: [failedDoorExchange({ step: traceStep, url: doorUrl, token, rpc, error })] }
      }
      let response
      try { response = JSON.parse(text) } catch { response = {} }
      const doorOutcome = doorReplyOutcome(res.status, response)
      const gatewayOutcome = doorOutcome === 'info' ? 'unknown' : doorOutcome
      const outcome = gatewayOutcome === 'allowed' ? 'The Privilege gateway allowed the actor-less token; its own gate did not require act.sub for this call.'
        : gatewayOutcome === 'refused' ? `The Privilege gateway refused the actor-less token call (HTTP ${res.status}).`
        : `The Privilege gateway answered HTTP ${res.status}, but that did not establish an allow or refusal for the actor-less token.`
      return { ok: res.status < 400, step: stepId, ...variant, ...(actorless ? { ...variant, variantChecker: 'gateway', variantOutcome: gatewayOutcome, outcome } : {}), status: res.status, response, gatewayTrace: [realDoorExchange({ step: traceStep, url: doorUrl, token, rpc, res, text })] }
    }

    return { ok: false, status: 404, error: 'unknown_step' }
  }

  async function signInSubmit({ username, password }) {
    // A different sign-in submission must never use the previous person's held experiment token.
    disarmSkipConcierge()
    if (!state.piFlow) return { ok: false, error: 'no_flow' }
    const submit = await getPingOne().submitFlow({
      flowId: state.piFlow.flowId,
      cookies: state.piFlow.cookies,
      // The vendor content-type selects the credential-check action; plain application/json is refused.
      contentType: 'application/vnd.pingidentity.usernamePassword.check+json',
      body: { username, password },
    })
    if (submit.transportError) return { ok: false, status: submit.status, response: { error: 'signin_unreachable', error_description: submit.error_description } }
    const status = submit.flow?.status
    if (submit.status >= 400 || !status) {
      return { ok: false, status: submit.status, flow: submit.flow }
    }
    state.piFlow.cookies = submit.cookies
    state.piFlow.flowId = submit.flow?.id || state.piFlow.flowId
    if (status !== 'COMPLETED') {
      return { ok: true, flow: submit.flow, needsMore: true }
    }
    const resume = await getPingOne().resumeFlow({ flowId: state.piFlow.flowId, cookies: state.piFlow.cookies })
    if (resume.transportError) return { ok: false, status: resume.status, response: { error: 'signin_unreachable', error_description: resume.error_description } }
    if (!resume.code) return { ok: false, status: resume.status, error: 'no_code' }
    const C = (n) => process.env[`MERIDIAN_${n}_CLIENT_ID`]
    const S = (n) => process.env[`MERIDIAN_${n}_CLIENT_SECRET`]
    const exchanged = await getPingOne().exchangeCode({
      code: resume.code,
      codeVerifier: state.piFlow.codeVerifier,
      redirectUri: process.env.MERIDIAN_WEB_REDIRECT_URI || 'http://127.0.0.1:7720/api/auth/callback',
      clientId: C('WEB'),
      clientSecret: S('WEB'),
    })
    if (exchanged.json.access_token) {
      // The one-shot experiment token was already invalidated on submission;
      // repeat sign-in leaves the ordinary downstream chain unchanged.
      state.tokens.person = exchanged.json.access_token
      capture('Sign in', exchanged.json.access_token)
    }
    return { ok: exchanged.status < 400, status: exchanged.status, response: exchanged.json }
  }

  function resolveTokenRef(ref) {
    // '{token:person}' / '{token:payouts}' -> the captured token of that hop's key.
    const m = /^\{token:(\w+)\}$/.exec(ref || '')
    if (m) return state.tokens[m[1]] ?? null
    return ref || null
  }

  function reset() {
    captured.length = 0
    state.tokens = {}
    state.piFlow = null
    state.externalSubjectToken = null
    state.externalActorToken = null
    // Reset also discards the journal generation in the app route.
    state.pendingUnknownIssuer = null
    disarmSkipConcierge()
  }

  return { runStep, signInSubmit, reset, get captured() { return captured } }
}

// The external signer: real mode signs with the SAME keypair registered as the trusted issuer's JWKS in PingOne
// (private key from the shared env, base64-encoded JWK).
import { createPrivateKey, sign } from 'node:crypto'

function allowedRealOverrides(stepId, overrides = {}) {
  if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides)) return false
  const fixed = {
    'external-agent': ['unknown-iss'],
    'third-party-exchange': ['actor-token-type-access', 'no-actor-token'],
    'exchange-payouts': ['skip-concierge'],
  }
  if (Object.keys(overrides).length === 0) return true
  if (stepId === 'concierge-decides') return Object.keys(overrides).every((key) => key === 'intent') && typeof overrides.intent === 'string'
  if (stepId === 'mcp-payouts') return true // Existing Privilege-door inputs are separate from PingOne exchange overrides.
  return Object.keys(overrides).every((key) => key === 'refusal') && Object.hasOwn(fixed, stepId) && fixed[stepId].includes(overrides.refusal)
}

function realExternalSigner() {
  const b64 = process.env.MERIDIAN_EXTERNAL_PRIVATE_JWK_B64
  if (!b64) return null
  const jwk = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'))
  return (payload) => {
    const key = createPrivateKey({ key: jwk, format: 'jwk' })
    const b64u = (b) => Buffer.from(b).toString('base64url')
    const header = { alg: 'ES256', typ: 'JWT', kid: jwk.kid }
    const now = Math.floor(Date.now() / 1000)
    const { iss, ...claims } = payload
    const full = { iss: iss || process.env.MERIDIAN_TRUSTED_ISSUER || 'https://agents.northbridge.example', iat: now, exp: now + 600, ...claims }
    const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(full))}`
    const sig = sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' })
    return `${input}.${b64u(sig)}`
  }
}

// Real-mode door checks decode claims (PingOne verified the signature at issuance; the real gateway re-verifies live).
function localVerifierKeys() {
  // keys.mjs verifyJwt needs a KeyObject; in real mode we never call it (checkDoorReal decodes only).
  return createKeys()
}

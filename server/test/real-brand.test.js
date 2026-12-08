import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createECDH, createPublicKey, verify } from 'node:crypto'
import { AIRLINE } from '../src/brand/airlineBrand.js'
import { createRealFlow } from '../src/flow/realFlow.js'
import { stepById } from '../src/flow/steps.js'

const ENV = {
  MERIDIAN_PINGONE_ENV_ID: 'stub-environment',
  MERIDIAN_WEB_CLIENT_ID: 'stub-web-client',
  MERIDIAN_WEB_CLIENT_SECRET: 'stub-web-secret',
  MERIDIAN_CONCIERGE_CLIENT_ID: 'stub-concierge-client',
  MERIDIAN_CONCIERGE_CLIENT_SECRET: 'stub-concierge-secret',
  MERIDIAN_PAYOUTS_CLIENT_ID: 'stub-payouts-client',
  MERIDIAN_PAYOUTS_CLIENT_SECRET: 'stub-payouts-secret',
  MERIDIAN_MCP_DOOR_PAYOUTS_URL: 'https://door.example/payouts/mcp',
  MERIDIAN_USER_USERNAME: 'jordan.ellis',
}
const b64u = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const fakeJwt = (claims) => `${b64u({ alg: 'none' })}.${b64u(claims)}.stub`

function externalKey() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const point = ecdh.getPublicKey()
  const enc = (b) => Buffer.from(b).toString('base64url')
  return { kty: 'EC', crv: 'P-256', x: enc(point.subarray(1, 33)), y: enc(point.subarray(33, 65)), d: enc(ecdh.getPrivateKey()), kid: 'stub-external' }
}

const normalize = (value) => String(value).replace(/(?:[A-Za-z0-9_-]{2,}\.){2}[A-Za-z0-9_-]{2,}/g, '<JWT>')
const claims = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'))

function signedClaims(jwt, jwk) {
  const [header, payload, signature, ...extra] = jwt.split('.')
  expect(extra).toEqual([])
  expect(JSON.parse(Buffer.from(header, 'base64url').toString('utf8'))).toEqual({ alg: 'ES256', typ: 'JWT', kid: jwk.kid })
  const publicJwk = { ...jwk }
  delete publicJwk.d
  const key = createPublicKey({ key: publicJwk, format: 'jwk' })
  expect(verify('sha256', Buffer.from(`${header}.${payload}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))).toBe(true)
  return claims(jwt)
}

describe('Real mode airline text and unchanged request contracts', () => {
  const saved = {}
  beforeEach(() => {
    Object.assign(ENV, { MERIDIAN_EXTERNAL_PRIVATE_JWK_B64: Buffer.from(JSON.stringify(externalKey())).toString('base64') })
    for (const [key, value] of Object.entries(ENV)) {
      saved[key] = process.env[key]
      process.env[key] = value
    }
  })
  afterEach(() => {
    for (const key of Object.keys(ENV)) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })

  it('shows the same PingAir steps as Mock', () => {
    expect(stepById('sign-in').blurb).toContain(`${AIRLINE.shortName} web app identity`)
    expect(stepById('mcp-payouts').blurb).toContain(`${AIRLINE.shortName} payouts' Privilege door`)
  })

  it('keeps token/door field names and non-JWT values unchanged with every upstream stubbed', async () => {
    const requests = []
    const responses = [
      { id: 'stub-flow', status: 'USERNAME_PASSWORD_REQUIRED', _embedded: {} },
      { id: 'stub-flow', status: 'COMPLETED' },
      new Response('', { status: 302, headers: { location: 'https://app.example/callback?code=stub-code' } }),
      { access_token: fakeJwt({ sub: 'jordan.ellis', client_id: ENV.MERIDIAN_WEB_CLIENT_ID, scope: 'openid mp:concierge', aud: 'meridian-web' }), token_type: 'Bearer', expires_in: 3600 },
      { access_token: fakeJwt({ sub: 'jordan.ellis', client_id: ENV.MERIDIAN_CONCIERGE_CLIENT_ID, scope: 'mp:concierge', aud: 'meridian-api', act: { sub: 'northbridge-runner-01' } }), token_type: 'Bearer', expires_in: 3600 },
      { access_token: fakeJwt({ sub: 'jordan.ellis', client_id: ENV.MERIDIAN_PAYOUTS_CLIENT_ID, scope: 'mp:payouts', aud: 'meridian-payouts-rs', act: { sub: 'northbridge-runner-01' } }), token_type: 'Bearer', expires_in: 3600 },
      { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'stub output' }] } },
    ]
    const fetchImpl = async (url, init = {}) => {
      requests.push({ url: String(url), init })
      const body = responses.shift()
      if (!body) throw new Error('unexpected stub request')
      return body instanceof Response ? body : new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const flow = createRealFlow({ netguard: { fetchImpl } })

    expect((await flow.runStep('sign-in')).piFlow.id).toBe('stub-flow')
    const authorize = new URL(requests[0].url)
    expect(Object.fromEntries([...authorize.searchParams].filter(([key]) => key !== 'code_challenge'))).toEqual({
      response_type: 'code', client_id: 'stub-web-client', redirect_uri: 'http://127.0.0.1:7720/api/auth/callback',
      scope: 'openid mp:concierge', response_mode: 'pi.flow', code_challenge_method: 'S256', login_hint: 'jordan.ellis',
    })
    await flow.signInSubmit({ username: 'jordan.ellis', password: 'stub-password' })
    const external = await flow.runStep('external-agent')
    const jwk = JSON.parse(Buffer.from(process.env.MERIDIAN_EXTERNAL_PRIVATE_JWK_B64, 'base64').toString('utf8'))
    expect(signedClaims(external.external.subject, jwk)).toMatchObject({
      sub: 'jordan.ellis', agent_id: 'northbridge-runner-01', aud: 'meridian-api', iss: 'https://agents.northbridge.example',
    })
    expect(signedClaims(external.external.actor, jwk)).toMatchObject({
      sub: 'northbridge-runner-01', agent_id: 'northbridge-runner-01', aud: 'meridian-api', iss: 'https://agents.northbridge.example',
    })
    await flow.runStep('third-party-exchange')
    await flow.runStep('exchange-payouts')
    await flow.runStep('mcp-payouts', { body: { door: 'meridian-payouts', tool: 'query_account_payouts', arguments: { pageSize: 5 } } })

    const forms = requests.filter(({ url }) => url.endsWith('/as/token')).map(({ init }) => Object.fromEntries(new URLSearchParams(init.body)))
    expect(forms.map((form) => Object.fromEntries(Object.entries(form).map(([key, value]) => [key, key === 'code_verifier' ? '<PKCE>' : key === 'code' || key.endsWith('token') ? normalize(value) : value])))).toEqual([
      { grant_type: 'authorization_code', code: 'stub-code', redirect_uri: 'http://127.0.0.1:7720/api/auth/callback', client_id: 'stub-web-client', code_verifier: '<PKCE>' },
      { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: '<JWT>', subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', actor_token: '<JWT>', actor_token_type: 'urn:ietf:params:oauth:token-type:jwt', scope: 'mp:concierge' },
      { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: '<JWT>', subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', scope: 'mp:payouts', actor_token: '<JWT>', actor_token_type: 'urn:ietf:params:oauth:token-type:jwt' },
    ])
    expect(requests.filter(({ url }) => url.endsWith('/as/token')).map(({ init }) => init.headers.Authorization)).toEqual([
      `Basic ${Buffer.from('stub-web-client:stub-web-secret').toString('base64')}`,
      `Basic ${Buffer.from('stub-concierge-client:stub-concierge-secret').toString('base64')}`,
      `Basic ${Buffer.from('stub-payouts-client:stub-payouts-secret').toString('base64')}`,
    ])
    const door = requests.find(({ url }) => url === ENV.MERIDIAN_MCP_DOOR_PAYOUTS_URL)
    expect(JSON.parse(door.init.body)).toEqual({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'query_account_payouts', arguments: { pageSize: 5 } } })
    expect(responses).toHaveLength(0)
  })
})

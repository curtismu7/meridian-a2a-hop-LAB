import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import request from 'supertest'
import { createApp } from '../src/app.js'

const PROXY_HOST = 'meridian-a2a-hop.local.ping-devops.com'
const saved = {}

beforeEach(() => {
  saved.LAB_ALLOWED_HOSTS = process.env.LAB_ALLOWED_HOSTS
  saved.DEMO_MODE = process.env.DEMO_MODE
  delete process.env.DEMO_MODE
  process.env.LAB_ALLOWED_HOSTS = `${PROXY_HOST}, local.ping-devops.com, allowed.example`
})

afterEach(() => {
  for (const key of Object.keys(saved)) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})

const hostCases = [
  ['127.0.0.1:7720', 200],
  ['localhost:63999', 200],
  ['[::1]:7720', 200],
  [`${PROXY_HOST}:7720`, 200],
  [`${PROXY_HOST.toUpperCase()}:7720`, 200],
  ['local.ping-devops.com:8443', 200],
  ['allowed.example', 200],
]

describe('Host header allow-list', () => {
  it.each(hostCases)('serves allowed Host %s without depending on its port', async (host, status) => {
    const res = await request(createApp()).get('/api/flow/captured').set('Host', host)
    expect(res.status).toBe(status)
  })

  it.each([
    ['GET', '/api/flow/captured'],
    ['POST', '/api/flow/run'],
    ['GET', '/'],
  ])('%s %s refuses evil.example before its route or static hosting', async (method, route) => {
    const res = await request(createApp())[method.toLowerCase()](route)
      .set('Host', 'evil.example:7720')
      .set('X-Forwarded-Host', PROXY_HOST)
      .send({ step: 'sign-in' })
    expect(res.status).toBe(403)
    expect(res.body.error).toBe('bad_host')
  })

  it('does not accept a foreign Host named only by X-Forwarded-Host', async () => {
    const res = await request(createApp()).get('/api/health')
      .set('Host', 'evil.example')
      .set('X-Forwarded-Host', `127.0.0.1:7720, ${PROXY_HOST}`)
    expect(res.status).toBe(403)
  })

  it('refuses malformed LAB_ALLOWED_HOSTS entries instead of comparing arbitrary authority strings', async () => {
    process.env.LAB_ALLOWED_HOSTS = 'https://evil.example'
    const res = await request(createApp()).get('/api/health').set('Host', 'evil.example')
    expect(res.status).toBe(403)
    expect(res.body.error).toBe('bad_host')
  })

  it('docker-compose supplies the Host that the shared lab-proxy sends to this lab', () => {
    const compose = readFileSync(new URL('../../docker-compose.yml', import.meta.url), 'utf8')
    expect(compose).toContain(`LAB_ALLOWED_HOSTS: \${LAB_ALLOWED_HOSTS:-${PROXY_HOST}}`)
  })
})

describe('Host allow-list protects the Real route with every upstream stubbed', () => {
  it('blocks reads and Real runs on a foreign Host but allows the proxy Host', async () => {
    process.env.DEMO_MODE = 'real'
    const realFlow = { captured: [{ decoded: { sub: 'stub-person' } }], runStep: vi.fn(async () => ({ ok: true })), reset: vi.fn() }
    const app = createApp({ realFlow, runLogWrite: () => {} })

    const read = await request(app).get('/api/flow/captured').set('Host', 'evil.example')
    expect(read.status).toBe(403)
    expect(read.body).not.toHaveProperty('tokens')

    const run = await request(app).post('/api/flow/run').set('Host', 'evil.example').send({ step: 'mcp-payouts' })
    expect(run.status).toBe(403)
    expect(realFlow.runStep).not.toHaveBeenCalled()

    const allowed = await request(app).post('/api/flow/run').set('Host', `${PROXY_HOST}:7720`).send({ step: 'mcp-payouts' })
    expect(allowed.status).toBe(200)
    expect(realFlow.runStep).toHaveBeenCalledOnce()
  })
})

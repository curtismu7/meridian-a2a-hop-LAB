// Pure, typed projection shared by Console's token list and Details evidence.
// This module deliberately has no runtime, flow or crypto imports: the web bundle
// consumes the same allow-list as the server without pulling in signing code.
const claimKey = /^(?:sub|act|aud|scope|client_id|iss|exp|iat|nbf|agent_id)$/

function claimString(value, max = 200) {
  return typeof value === 'string' ? value.slice(0, max) : undefined
}
function issuerClaim(value) {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? `${url.origin}${url.pathname}`.slice(0, 200) : undefined
  } catch { return undefined }
}
function claimValue(key, value) {
  if (key === 'aud') {
    const audiences = (Array.isArray(value) ? value : [value]).map((item) => claimString(item)).filter((item) => item !== undefined).slice(0, 20)
    if (!audiences.length) return undefined
    return Array.isArray(value) ? audiences : audiences[0]
  }
  if (key === 'sub' || key === 'client_id' || key === 'agent_id' || key === 'scope') return claimString(value, key === 'scope' ? 500 : 200)
  if (key === 'iss') return issuerClaim(value)
  if (['exp', 'iat', 'nbf'].includes(key)) return typeof value === 'number' && Number.isFinite(value) ? value : undefined
  if (key === 'act' && value && typeof value === 'object' && !Array.isArray(value)) {
    const actor = {}
    for (const name of ['sub', 'client_id']) {
      const item = name === 'sub' && value.sub === null ? null : claimString(value[name])
      if (item !== undefined) actor[name] = item
    }
    return Object.keys(actor).length ? actor : undefined
  }
  return undefined
}

export const allowedTokenClaim = (key) => claimKey.test(key)

export function safeClaims(decoded) {
  const claims = {}
  for (const [key, value] of Object.entries(decoded ?? {}).slice(0, 20)) {
    if (claimKey.test(key)) {
      const safe = claimValue(key, value)
      if (safe !== undefined) claims[key] = safe
    }
  }
  return claims
}

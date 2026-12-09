// A returned token yields evidence only when its payload is a claim object.
// Keep this boundary as strict as the Console projection: experiments expose
// selected claims, never an arbitrary decoded upstream payload.
const text = (value, max = 200) => typeof value === 'string' ? value.slice(0, max) : undefined
function safeClaims(decoded) {
  const claims = {}
  for (const [key, value] of Object.entries(decoded).slice(0, 20)) {
    if (['sub', 'client_id', 'agent_id'].includes(key)) {
      const safe = text(value)
      if (safe !== undefined) claims[key] = safe
    } else if (key === 'scope') {
      const safe = text(value, 500)
      if (safe !== undefined) claims[key] = safe
    } else if (key === 'aud') {
      const audience = (Array.isArray(value) ? value : [value]).map((item) => text(item)).filter((item) => item !== undefined).slice(0, 20)
      if (audience.length) claims.aud = Array.isArray(value) ? audience : audience[0]
    } else if (key === 'iss') {
      try {
        const url = new URL(value)
        if (['https:', 'http:'].includes(url.protocol)) claims.iss = `${url.origin}${url.pathname}`.slice(0, 200)
      } catch { /* Not an issuer URL that this lab can show. */ }
    } else if (['exp', 'iat', 'nbf'].includes(key) && typeof value === 'number' && Number.isFinite(value)) claims[key] = value
    else if (key === 'act' && value && typeof value === 'object' && !Array.isArray(value)) {
      // act.sub: null is a measured issuer result, not a string claim. Keep
      // that bounded fact while excluding every other actor-payload field.
      const actor = Object.fromEntries(['sub', 'client_id'].map((name) => [name, name === 'sub' && value.sub === null ? null : text(value[name])]).filter(([, item]) => item !== undefined))
      if (Object.keys(actor).length) claims.act = actor
    }
  }
  return claims
}

export function noActorEvidence(raw) {
  let decoded = null
  try {
    if (typeof raw === 'string') {
      const payload = JSON.parse(Buffer.from(raw.split('.')[1], 'base64url').toString('utf8'))
      if (payload && typeof payload === 'object' && !Array.isArray(payload)) decoded = payload
    }
  } catch { /* An accepted non-JWT cannot prove whether act is absent. */ }
  return { ...(decoded ? { variantClaims: safeClaims(decoded) } : {}), actClaimPresent: decoded ? Object.hasOwn(decoded, 'act') : undefined }
}

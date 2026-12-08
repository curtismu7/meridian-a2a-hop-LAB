// A returned token yields evidence only when its payload is a claim object.
export function noActorEvidence(raw) {
  let variantClaims = null
  try {
    if (typeof raw === 'string') {
      const decoded = JSON.parse(Buffer.from(raw.split('.')[1], 'base64url').toString('utf8'))
      if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) variantClaims = decoded
    }
  } catch { /* An accepted non-JWT cannot prove whether act is absent. */ }
  return { ...(variantClaims ? { variantClaims } : {}), actClaimPresent: variantClaims ? Object.hasOwn(variantClaims, 'act') : undefined }
}

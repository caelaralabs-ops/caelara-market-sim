// Signed receipts: a compact JWS (RFC 7515) with an Ed25519 key (RFC 8037), made with WebCrypto, so any JOSE library can check one.
// Keys carry not_before, not_after and revoked, the fields Open Edge Network receipts are checked against.
// A receipt shows that these inputs gave this result and that nobody changed it since. It does not show that the result is right.
const enc = new TextEncoder(), dec = new TextDecoder()
export const canonical = (v) => (Array.isArray(v) ? `[${v.map((x) => canonical(x ?? null)).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : JSON.stringify(v ?? null))
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
export const sha256 = async (v) => hex(await crypto.subtle.digest('SHA-256', enc.encode(typeof v === 'string' ? v : canonical(v))))
export const VERSION = 'market-sim-receipt/1'

/** A new private key as a JWK. Keep it secret; publish publicJwk(key). */
export async function newKey({ now = Date.now() } = {}) {
  const k = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']), { x, d } = await crypto.subtle.exportKey('jwk', k.privateKey)
  const kid = b64u(await crypto.subtle.digest('SHA-256', enc.encode(canonical({ crv: 'Ed25519', kty: 'OKP', x })))) // RFC 7638 thumbprint
  return { kty: 'OKP', crv: 'Ed25519', x, d, kid, not_before: new Date(Math.floor(now / 1000) * 1000).toISOString() }
}
export const publicJwk = ({ x, kid, not_before = null, not_after = null, revoked = false }) => ({ kty: 'OKP', crv: 'Ed25519', x, kid, alg: 'EdDSA', use: 'sig', not_before, not_after, revoked })
/** kind: simulation_run, claim_audit, approved_variant. Returns { token, hash, kid }: hash is the SHA-256 of the token. */
export async function signReceipt(kind, body, jwk, { now = Date.now(), issuer = 'market-sim' } = {}) {
  const part = (o) => b64u(enc.encode(canonical(o)))
  const head = `${part({ alg: 'EdDSA', kid: jwk.kid, typ: 'JWT' })}.${part({ v: VERSION, kind, iss: issuer, iat: Math.floor(now / 1000), body })}`
  const key = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: jwk.x, d: jwk.d }, { name: 'Ed25519' }, false, ['sign'])
  const token = `${head}.${b64u(await crypto.subtle.sign('Ed25519', key, enc.encode(head)))}`
  return { token, hash: await sha256(token), kid: jwk.kid }
}
/** jwks: the signer's published key set. Get it from the signer, not from whoever handed you the receipt. */
export async function verifyReceipt(token, jwks) {
  const no = (reason) => ({ ok: false, reason }), parts = String(token ?? '').trim().split('.')
  if (parts.length !== 3) return no('not a compact JWS')
  let header, claims
  try { header = JSON.parse(dec.decode(unb64u(parts[0]))); claims = JSON.parse(dec.decode(unb64u(parts[1]))) } catch { return no('the receipt does not decode') }
  if (header.alg !== 'EdDSA') return no('unexpected algorithm')
  const jwk = (jwks?.keys ?? []).find((k) => k.kid === header.kid && k.kty === 'OKP' && k.crv === 'Ed25519')
  if (!jwk) return no('the key is not in the key set')
  let good = false
  try { good = await crypto.subtle.verify('Ed25519', await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: jwk.x }, { name: 'Ed25519' }, false, ['verify']), unb64u(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`)) } catch { return no('the signature is not readable') }
  if (!good) return no('the signature does not match')
  if (claims.v !== VERSION || !Number.isInteger(claims.iat)) return no('not a market-sim receipt')
  if (jwk.revoked) return no('the key was revoked')
  if (jwk.not_before && claims.iat * 1000 < Date.parse(jwk.not_before)) return no('signed before the key was valid')
  if (jwk.not_after && claims.iat * 1000 > Date.parse(jwk.not_after)) return no('signed after the key had ended')
  return { ok: true, kid: header.kid, hash: await sha256(String(token).trim()), claims }
}

// Pure PKCE + redirect helpers. No native imports, so they run under jest as is;
// the expo-crypto bindings live in auth.tsx.

export const VERIFIER_CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'
export const STATE_CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'

/**
 * Map random bytes onto a charset without modulo bias: bytes at or above the
 * largest multiple of the charset size are skipped, so `bytes` should carry
 * some slack (callers pass 2x the wanted length and top up if short).
 */
export function bytesToCharset(bytes: Uint8Array, charset: string, length: number): string {
  const limit = 256 - (256 % charset.length)
  let out = ''
  for (let i = 0; i < bytes.length && out.length < length; i++) {
    if (bytes[i] < limit) out += charset[bytes[i] % charset.length]
  }
  return out
}

export function randomString(length: number, charset: string, randomBytes: (n: number) => Uint8Array): string {
  let out = ''
  while (out.length < length) {
    out += bytesToCharset(randomBytes(length * 2), charset, length - out.length)
  }
  return out
}

export function base64ToBase64Url(b64: string): string {
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** code_challenge = base64url(sha256(verifier)), no padding. `sha256Base64` returns standard base64. */
export async function challengeFromVerifier(verifier: string, sha256Base64: (s: string) => Promise<string>): Promise<string> {
  return base64ToBase64Url(await sha256Base64(verifier))
}

export function isValidVerifier(v: string): boolean {
  return /^[A-Za-z0-9\-._~]{43,128}$/.test(v)
}

/** Parse the query of a URL without relying on the RN URL polyfill. */
export function parseQuery(url: string): Record<string, string> {
  const q = url.indexOf('?')
  if (q < 0) return {}
  const hash = url.indexOf('#', q)
  const query = url.slice(q + 1, hash < 0 ? undefined : hash)
  const out: Record<string, string> = {}
  for (const part of query.split('&')) {
    if (!part) continue
    const eq = part.indexOf('=')
    const k = eq < 0 ? part : part.slice(0, eq)
    const v = eq < 0 ? '' : part.slice(eq + 1)
    try {
      out[decodeURIComponent(k.replace(/\+/g, ' '))] = decodeURIComponent(v.replace(/\+/g, ' '))
    } catch {
      // A malformed escape: skip the pair rather than throwing out the whole URL.
    }
  }
  return out
}

/** Constant-time over the content (length is not secret: the app chose it). */
export function stateMatches(expected: string, got: string | null | undefined): boolean {
  if (typeof got !== 'string' || expected.length === 0 || got.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i)
  return diff === 0
}

export type AuthRedirectResult =
  | { ok: true; code: string }
  | { ok: false; reason: 'state_mismatch' | 'missing_code' | 'denied' }

/** Read `?code=&state=` from the redirect and check the state is ours. */
export function readAuthRedirect(url: string, expectedState: string): AuthRedirectResult {
  const q = parseQuery(url)
  if (!stateMatches(expectedState, q.state)) return { ok: false, reason: 'state_mismatch' }
  if (q.error) return { ok: false, reason: 'denied' }
  if (!q.code) return { ok: false, reason: 'missing_code' }
  return { ok: true, code: q.code }
}

export function buildConnectUrl(
  apiBaseUrl: string,
  p: { redirectUri: string; state: string; platform: 'ios' | 'android'; device: string | null; codeChallenge: string },
): string {
  const params: [string, string][] = [
    ['redirect_uri', p.redirectUri],
    ['state', p.state],
    ['platform', p.platform],
  ]
  if (p.device) params.push(['device', p.device])
  params.push(['code_challenge', p.codeChallenge], ['code_challenge_method', 'S256'])
  const qs = params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
  return `${apiBaseUrl}/mobile/connect?${qs}`
}

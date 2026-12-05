import { createHash, randomBytes } from 'crypto'
import {
  STATE_CHARSET,
  VERIFIER_CHARSET,
  base64ToBase64Url,
  buildConnectUrl,
  bytesToCharset,
  challengeFromVerifier,
  isValidVerifier,
  parseQuery,
  randomString,
  readAuthRedirect,
  stateMatches,
} from '../src/pkce'

const nodeSha256Base64 = async (s: string) => createHash('sha256').update(s).digest('base64')
const nodeRandom = (n: number) => new Uint8Array(randomBytes(n))

describe('PKCE', () => {
  it('matches the RFC 7636 appendix B vector', async () => {
    await expect(challengeFromVerifier('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk', nodeSha256Base64)).resolves.toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    )
  })

  it('strips padding and maps + and / for base64url', () => {
    expect(base64ToBase64Url('ab+/cd==')).toBe('ab-_cd')
  })

  it('makes 64-char verifiers from the RFC charset', () => {
    for (let i = 0; i < 50; i++) {
      const v = randomString(64, VERIFIER_CHARSET, nodeRandom)
      expect(v).toHaveLength(64)
      expect(isValidVerifier(v)).toBe(true)
    }
  })

  it('makes states the server accepts ([A-Za-z0-9_-], 8-128)', () => {
    const s = randomString(43, STATE_CHARSET, nodeRandom)
    expect(s).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('skips biased bytes instead of folding them', () => {
    // 66 chars: bytes >= 198 are rejected.
    expect(bytesToCharset(new Uint8Array([255, 198, 0, 65]), VERIFIER_CHARSET, 4)).toBe('A~')
  })

  it('tops up when random bytes run short', () => {
    let calls = 0
    const stingy = (n: number) => {
      calls++
      return calls === 1 ? new Uint8Array(n).fill(255) : new Uint8Array(n).fill(1)
    }
    expect(randomString(10, VERIFIER_CHARSET, stingy)).toBe('BBBBBBBBBB')
    expect(calls).toBe(2)
  })
})

describe('state check and redirect', () => {
  const state = 'abcDEF123_-xyzabcDEF123_-xyzabcDEF123_-xyz'

  it('accepts only the exact state', () => {
    expect(stateMatches(state, state)).toBe(true)
    expect(stateMatches(state, state.slice(0, -1) + 'Q')).toBe(false)
    expect(stateMatches(state, state + 'x')).toBe(false)
    expect(stateMatches(state, null)).toBe(false)
    expect(stateMatches('', '')).toBe(false)
  })

  it('reads code + state from the redirect', () => {
    expect(readAuthRedirect(`botinbox://auth?code=abc123&state=${state}`, state)).toEqual({ ok: true, code: 'abc123' })
  })

  it('rejects a redirect whose state differs, even with a code', () => {
    expect(readAuthRedirect('botinbox://auth?code=abc123&state=someone-elses-state', state)).toEqual({
      ok: false,
      reason: 'state_mismatch',
    })
    expect(readAuthRedirect('botinbox://auth?code=abc123', state)).toEqual({ ok: false, reason: 'state_mismatch' })
  })

  it('reports a missing code', () => {
    expect(readAuthRedirect(`exp://192.168.1.2:8081/--/auth?state=${state}`, state)).toEqual({ ok: false, reason: 'missing_code' })
  })

  it('parses encoded query values and ignores fragments', () => {
    expect(parseQuery('x://a?b=%2Fc%20d&e=1#frag')).toEqual({ b: '/c d', e: '1' })
    expect(parseQuery('x://a')).toEqual({})
  })

  it('builds the connect URL the server parses', () => {
    const url = buildConnectUrl('https://openclawlaunch.com', {
      redirectUri: 'botinbox://auth',
      state,
      platform: 'ios',
      device: "Sam's iPhone",
      codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    })
    expect(url.startsWith('https://openclawlaunch.com/mobile/connect?')).toBe(true)
    expect(parseQuery(url)).toEqual({
      redirect_uri: 'botinbox://auth',
      state,
      platform: 'ios',
      device: "Sam's iPhone",
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
    })
  })
})

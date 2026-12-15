import { createHash, randomBytes } from 'node:crypto'

const random = () => randomBytes(32).toString('base64url')
const digest = (value: string) => createHash('sha256').update(value).digest('base64url')
const endpoints = {
  google: [
    'https://accounts.google.com/o/oauth2/v2/auth',
    'https://oauth2.googleapis.com/token',
    'https://openidconnect.googleapis.com/v1/userinfo',
    'openid email',
  ],
  github: [
    'https://github.com/login/oauth/authorize',
    'https://github.com/login/oauth/access_token',
    'https://api.github.com/user/emails',
    'user:email',
  ],
}
type Provider = keyof typeof endpoints
function config(provider: string) {
  const prefix = 'TELLSQUAD_' + provider.toUpperCase()
  return { client_id: process.env[prefix + '_ID'] || '', client_secret: process.env[prefix + '_SECRET'] || '' }
}
export function providers() {
  return Object.keys(endpoints).filter((p) => config(p).client_id && config(p).client_secret)
}
const cookie = '__Host-tsLogin'
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
}
const setCookie = (value: string) =>
  cookie + '=' + value + '; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + (value ? 600 : 0)
const fail = () => new Response('Sign-in failed. Return to Tellsquad and try again.', { status: 400, headers })
async function json(url: string, options: RequestInit) {
  const res = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10000) })
  if (!res.ok) throw Error('Provider unavailable')
  return res.json()
}

export async function login(
  req: Request,
  redirect_uri: string,
  grant: (email: string, id: string, code: string, challenge: string) => void,
) {
  const q = new URL(req.url).searchParams
  const state = q.get('state')
  const provider = (state ? state.split('.')[0] : q.get('provider')) as Provider
  if (!providers().includes(provider)) return fail()
  const [start, exchange, profile, scope] = endpoints[provider]
  const credentials = config(provider)
  // Bind the browser result to the app that started this login. A copied code alone cannot sign in.
  const challenge = state ? state.split('.')[1] : q.get('challenge')
  if (!challenge || !/^[a-f0-9]{64}$/.test(challenge)) return fail()
  const binding = (key: string) =>
    provider + '.' + challenge + '.' + digest(provider + ':' + challenge + ':' + key)
  if (!state) {
    const key = random()
    const params = new URLSearchParams({
      client_id: credentials.client_id,
      redirect_uri,
      scope,
      response_type: 'code',
      state: binding(key),
      code_challenge: digest(key),
      code_challenge_method: 'S256',
    })
    return new Response(null, {
      status: 302,
      headers: { ...headers, Location: start + '?' + params, 'Set-Cookie': setCookie(key) },
    })
  }
  const code = q.get('code')
  const key = req.headers.get('cookie')?.match(/(?:^|; *)__Host-tsLogin=([\w-]{43})(?:;|$)/)?.[1]
  if (!code || !key || state !== binding(key)) return fail()
  try {
    const token = await json(exchange, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({
        ...credentials,
        code,
        redirect_uri,
        code_verifier: key,
        grant_type: 'authorization_code',
      }),
    })
    if (typeof token.access_token !== 'string') return fail()
    const info = await json(profile, {
      headers: {
        Authorization: 'Bearer ' + token.access_token,
        'User-Agent': 'Tellsquad',
        Accept: 'application/json',
      },
    })
    const email =
      provider === 'github'
        ? info.find((v: { primary: boolean; verified: boolean }) => v.primary === true && v.verified === true)
            ?.email
        : info.email_verified === true && (info.hd || info.email.endsWith('@gmail.com'))
          ? info.email
          : null
    if (!email) return fail()
    const id = random(),
      proof = random()
    grant(email, id, proof, challenge)
    return new Response(
      'Paste this single-use code into Tellsquad for ' +
        new URL(redirect_uri).origin +
        ' within 10 minutes. Never share it.\n\n' +
        id +
        '.' +
        proof +
        '\n',
      { headers: { ...headers, 'Set-Cookie': setCookie(''), 'Content-Type': 'text/plain; charset=utf-8' } },
    )
  } catch {
    return fail()
  }
}

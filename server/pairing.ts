import { createHash } from 'node:crypto'
import type { agentStore, Grant } from './mcp'

type Store = ReturnType<typeof agentStore>
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
}
const json = (data: unknown, status = 200) => Response.json(data, { status, headers })
const invalid = (error = 'invalid_request') => json({ error }, 400)
const opaque = /^[\w-]{43}$/
function callback(uri: unknown): uri is string {
  if (typeof uri !== 'string') return false
  const local =
    /^http:\/\/(?:127\.0\.0\.1|localhost):([1-9]\d{3,4})\/(?:oauth\/)?callback(?:\/[\w-]{1,128})?$/.exec(uri)
  if (local) return Number(local[1]) >= 1024 && Number(local[1]) <= 65535
  return (
    [
      'https://chatgpt.com/connector_platform_oauth_redirect',
      'https://claude.ai/api/mcp/auth_callback',
      'https://claude.com/api/mcp/auth_callback',
    ].includes(uri) || /^https:\/\/chatgpt\.com\/connector\/oauth\/[\w-]{1,128}$/.test(uri)
  )
}
async function body(request: Request, type: string) {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== type || !request.body) return ''
  const reader = request.body.getReader()
  const chunks = []
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.length
    if (size > 8192) {
      void reader.cancel()
      return ''
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString()
}
function page(content: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Connect Tellsquad</title><style>body{font:17px/1.5 system-ui;margin:10vh auto;padding:0 24px;max-width:420px;color:#162338}
  b{color:#245bd6}h1{line-height:1.15;letter-spacing:-.03em}input,button,a{font:inherit;width:100%;display:block;padding:14px;border-radius:12px;box-sizing:border-box;margin:8px 0 20px}
  input{border:1px solid #aab8cc;letter-spacing:.1em}button,a{color:white;background:#245bd6;text-align:center;text-decoration:none;border:none;font-weight:600;cursor:pointer}</style>
  <main><b>Tellsquad</b>${content}</main></html>`,
    { status, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } },
  )
}
const unique = (p: URLSearchParams) => [...p.keys()].every((k) => p.getAll(k).length === 1)

// Each issuer has exactly one resource and a separate database. The owner
// already selected chats and approved permissions in the signed-in app.
export async function pairing(
  req: Request,
  origin: string,
  service: 'launch' | 'v1',
  action: string,
  store: Store,
  sessionActive?: (grant: Grant) => Promise<boolean>,
) {
  async function active(kind: 'pin' | 'code', value: string) {
    if (service === 'v1') return true // Session expiry caps the grant. Logout deletes it.
    const grant = store.pending(kind, value)
    return !!grant && !!sessionActive && (await sessionActive(grant))
  }
  const issuer = origin + '/api/tellsquad/oauth/' + service
  const resource = origin + '/api/tellsquad/' + service + '/mcp'
  if (action === 'resource' && req.method === 'GET')
    return json({ resource, authorization_servers: [issuer], bearer_methods_supported: ['header'] })
  if (action === 'metadata' && req.method === 'GET')
    return json({
      issuer,
      authorization_endpoint: issuer + '/authorize',
      registration_endpoint: issuer + '/register',
      token_endpoint: issuer + '/token',
      grant_types_supported: ['authorization_code'],
      response_types_supported: ['code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    })
  if (req.headers.has('origin') && req.headers.get('origin') !== origin) return invalid()
  if (action === 'register' && req.method === 'POST') {
    const data = await body(req, 'application/json')
      .then(JSON.parse)
      .catch(() => null)
    const redirects = data?.redirect_uris
    if (
      !Array.isArray(redirects) ||
      redirects.length < 1 ||
      redirects.length > 6 ||
      !redirects.every(callback) ||
      (data.token_endpoint_auth_method !== undefined && data.token_endpoint_auth_method !== 'none')
    )
      return invalid('invalid_client_metadata')
    const id = store.register(redirects)
    return id
      ? json(
          {
            client_id: id,
            redirect_uris: redirects,
            token_endpoint_auth_method: 'none',
            grant_types: ['authorization_code'],
            response_types: ['code'],
          },
          201,
        )
      : json({ error: 'temporarily_unavailable' }, 503)
  }
  const form =
    req.method === 'POST'
      ? new URLSearchParams(await body(req, 'application/x-www-form-urlencoded'))
      : new URLSearchParams()
  const params = action === 'authorize' ? new URL(req.url).searchParams : form
  const client = params.get('client_id') || '',
    redirect = params.get('redirect_uri') || ''
  if (!unique(form) || !unique(params) || !opaque.test(client) || !callback(redirect)) return invalid()
  const registered = store.registered(client)
  if (!registered) return invalid('invalid_client')
  // A native app may pick a new loopback port. Keep its exact host and path,
  // then bind the full authorization redirect, including port, to the code.
  const normalized = (uri: string) => uri.replace(/^http:\/\/127\.0\.0\.1:\d+\//, 'http://127.0.0.1/')
  if (!registered.some((uri) => normalized(uri) === normalized(redirect))) return invalid()
  if (params.has('resource') && params.get('resource') !== resource) return invalid('invalid_target')
  if (params.get('scope')) return invalid('invalid_scope')
  const binding = (pkce: string) => JSON.stringify([issuer, resource, client, redirect, pkce])
  if (action === 'token' && req.method === 'POST') {
    const verifier = form.get('code_verifier') || '',
      code = form.get('code') || ''
    if (
      form.get('grant_type') !== 'authorization_code' ||
      !opaque.test(code) ||
      !/^[a-zA-Z0-9._~-]{43,128}$/.test(verifier)
    )
      return invalid()
    if (!(await active('code', code))) return invalid('invalid_grant')
    const result = store.redeem(
      code,
      binding(createHash('sha256').update(verifier).digest('base64url')),
      client,
    )
    return result ? json(result) : invalid('invalid_grant')
  }
  if (action !== 'authorize' || !['GET', 'POST'].includes(req.method)) return invalid()
  const challenge = params.get('code_challenge') || '',
    state = params.get('state') || ''
  if (
    params.get('response_type') !== 'code' ||
    params.get('code_challenge_method') !== 'S256' ||
    !opaque.test(challenge) ||
    state.length > 1024 ||
    params.has('pin')
  )
    return invalid()
  const target = new URL(redirect)
  if (req.method === 'GET') {
    return page(`<h1>Connect your agent</h1><p>Continue only if you started this sign-in. The app at <strong>${target.host}</strong> will get the permissions you selected in Tellsquad.</p>
    <form method="post"><label>Enter the code from Tellsquad<input name="pin" placeholder="XXXX XXXX XXXX" required autocomplete="off" maxlength="16" autocapitalize="characters" spellcheck="false"></label>
    <button>Allow access</button></form><p>To cancel, close this tab. Never send your code to an agent.</p>`)
  }
  if (req.headers.get('origin') !== origin) return invalid()
  const pin = (form.get('pin') || '').replace(/[ -]/g, '').toUpperCase()
  const code =
    /^[0-9A-F]{12}$/.test(pin) && (await active('pin', pin)) && store.approve(pin, binding(challenge))
  if (!code)
    return page(
      '<h1>Check your code</h1><p>Go back and enter the code again. Used or expired codes require a new connection in Tellsquad.</p>',
      400,
    )
  target.searchParams.set('code', code)
  if (state) target.searchParams.set('state', state)
  // A user navigation also works behind a proxy enforcing form-action self.
  return page(
    `<h1>Access approved</h1><p>Return to your agent now to finish signing in.</p><a rel="noreferrer" href="${target.href.replaceAll('&', '&amp;')}">Return to agent</a>`,
  )
}

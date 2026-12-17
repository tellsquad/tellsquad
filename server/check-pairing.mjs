import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes } from 'node:crypto'
import { agentStore } from './mcp.ts'
import { pairing } from './pairing.ts'

const origin = 'https://chat.example.org'
const redirect = 'http://127.0.0.1:1455/callback'
const other = 'http://localhost:42000/callback'

async function fixture(t, service = 'launch') {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const store = agentStore(db)
  const issuer = origin + '/api/tellsquad/oauth/' + service
  const resource = origin + '/api/tellsquad/' + service + '/mcp'
  let active = true
  const call = (action, init, params = '') =>
    pairing(
      new Request(issuer + '/' + action + params, init),
      origin,
      service,
      action,
      store,
      async (g) => active && g.owner === 'owner' && g.session === 'session',
    )
  const register = (redirect_uris) =>
    call('register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris, token_endpoint_auth_method: 'none' }),
    })
  const registration = await register([redirect, other])
  assert.equal(registration.status, 201)
  const { client_id } = await registration.json()
  const client = { client_id, resource, redirect_uri: redirect }
  const verifier = randomBytes(32).toString('base64url')
  const params = {
    ...client,
    state: 'a&b=c',
    response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  }
  const grant = store.manage(
    'owner',
    'session',
    { action: 'addAgent', pair: true, label: 'MCP', chats: ['a', 'b'], sendChats: ['a'], write: true },
    ['a', 'b'],
    Infinity,
    ['a'],
  )
  assert.match(grant.pin, /^[A-F0-9]{12}$/)
  assert.ok(grant.until <= Date.now() + 600000)
  const approve = (overrides = {}, from = origin, pin = grant.pin) =>
    call(
      'authorize',
      { method: 'POST', headers: { origin: from }, body: new URLSearchParams({ pin }) },
      '?' + new URLSearchParams({ ...params, ...overrides }),
    )
  const token = (code, overrides = {}) =>
    call('token', {
      method: 'POST',
      body: new URLSearchParams({
        ...client,
        grant_type: 'authorization_code',
        code_verifier: verifier,
        code,
        ...overrides,
      }),
    })
  async function authorize() {
    const response = await approve({}, origin, grant.pin.toLowerCase().match(/.{4}/g).join(' '))
    assert.equal(response.status, 200)
    const html = await response.text()
    assert.ok(!html.includes(grant.pin) && !html.includes(grant.key))
    const target = new URL(/href="([^"]+)"/.exec(html)[1].replaceAll('&amp;', '&'))
    assert.equal(target.origin + target.pathname, redirect)
    assert.equal(target.searchParams.get('state'), params.state)
    return target.searchParams.get('code')
  }
  const revoke = () => store.manage('owner', 'session', { action: 'revokeAgent', id: grant.id }, [])
  return {
    db,
    store,
    issuer,
    resource,
    call,
    register,
    params,
    grant,
    approve,
    authorize,
    token,
    revoke,
    logout: () => {
      active = false
    },
  }
}

test('discovery and browser approval stay scoped to the intended account service', async (t) => {
  const f = await fixture(t, 'v1')
  const metadata = await (await f.call('metadata')).json()
  assert.equal(metadata.issuer, f.issuer)
  assert.deepEqual(metadata.code_challenge_methods_supported, ['S256'])
  const info = await (await f.call('resource')).json()
  assert.deepEqual(info.authorization_servers, [f.issuer])
  assert.equal(info.resource, f.resource)
  for (const uri of [
    'https://other.example/callback',
    'http://localhost:80/callback',
    'http://localhost:1234/other',
    redirect + '?next=x',
  ]) {
    assert.equal((await f.register([uri])).status, 400)
  }
  const page = await f.call('authorize', {}, '?' + new URLSearchParams(f.params))
  assert.equal(page.status, 200)
  assert.equal(page.headers.get('cache-control'), 'no-store')
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.equal((await f.approve({}, 'https://other.example')).status, 400)
  assert.equal((await f.approve({ pin: f.grant.pin })).status, 400)
  assert.equal((await f.approve({ resource: origin + '/api/tellsquad/launch/mcp' })).status, 400)
  assert.equal((await f.approve({ code_challenge_method: 'plain' })).status, 400)
  assert.equal((await f.approve({ redirect_uri: 'http://localhost:9999/callback' })).status, 400)
  assert.equal(
    (await f.call('authorize', {}, '?' + new URLSearchParams(f.params) + '&state=duplicate')).status,
    400,
  )
  const code = await f.authorize()
  assert.equal((await f.token(code)).status, 200)
})
test('one-time browser pairing binds PKCE, redirect, resource and chat permissions, then rotates the key', async (t) => {
  const f = await fixture(t)
  const code = await f.authorize()
  assert.equal((await f.approve()).status, 400)
  for (const args of [
    { code_verifier: 'x'.repeat(43) },
    { redirect_uri: other },
    { redirect_uri: 'http://127.0.0.1:12345/callback' },
    { resource: origin + '/api/tellsquad/v1/mcp' },
  ]) {
    assert.equal((await f.token(code, args)).status, 400)
  }
  const response = await f.token(code)
  assert.equal(response.status, 200)
  const { access_token, expires_in } = await response.json()
  assert.ok(expires_in > 0 && expires_in <= 30 * 86400)
  assert.equal(f.store.lookup(f.grant.key), null)
  assert.deepEqual(f.store.lookup(access_token), {
    owner: 'owner',
    session: 'session',
    chats: ['a', 'b'],
    write: true,
    sendChats: ['a'],
  })
  assert.equal((await f.token(code)).status, 400)
  f.revoke()
  assert.equal(f.store.lookup(access_token), null)
})
test('manual use, expiry, revoked sessions and disconnect stop outstanding pairings', async (t) => {
  for (const event of ['manual', 'expired', 'session', 'disconnect']) {
    for (const approved of [false, true]) {
      const f = await fixture(t)
      const code = approved ? await f.authorize() : null
      if (event === 'manual') assert.ok(f.store.lookup(f.grant.key))
      if (event === 'expired') f.db.exec('UPDATE agent_pairs SET until=0')
      if (event === 'session') f.logout()
      if (event === 'disconnect') f.revoke()
      assert.equal((code ? await f.token(code) : await f.approve()).status, 400, event)
    }
  }
})

test('registered native clients may use a new IP loopback port but must keep the callback path', async (t) => {
  const f = await fixture(t)
  const page = (redirect_uri) =>
    f.call('authorize', {}, '?' + new URLSearchParams({ ...f.params, redirect_uri }))
  assert.equal((await page('http://127.0.0.1:2345/callback')).status, 200)
  assert.equal((await page('http://127.0.0.1:2345/callback/other')).status, 400)
  f.db.exec('UPDATE agent_clients SET until=0')
  assert.deepEqual(await (await page(redirect)).json(), { error: 'invalid_client' })
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { openInbox, path, hash } from './core.ts'
import { login, providers } from './social.ts'
const url = 'https://chat.example.org' + path
function fixture(t) {
  const sent = new Map()
  const app = openInbox(':memory:', async (to, code) => {
    sent.set(to, code)
  })
  t.after(() => app.close())
  async function call(action, params = {}, token = '', status = 200) {
    const res = await app.handle(
      new Request(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({ action, ...params }),
      }),
      '127.0.0.1',
    )
    assert.equal(res.status, status, action)
    return res.json()
  }
  async function user(email) {
    const { id } = await call('email', { email })
    const code = sent.get(email)
    assert.match(code, /^\d{8}$/)
    const { token } = await call('verify', { id, code })
    await call('verify', { id, code }, '', 401)
    return token
  }
  return { app, call, user, sent }
}

test('one-time login, retry limits, isolated servers and revocation', async (t) => {
  const { call, user, sent } = fixture(t)
  const email = 'person@example.org'
  const { id } = await call('email', { email })
  for (let i = 0; i < 5; i++) await call('verify', { id, code: '0' }, '', 401)
  await call('verify', { id, code: sent.get(email) }, '', 401)
  const token = await user(email)
  const again = await user(email)
  assert.deepEqual(await call('list', {}, token), await call('list', {}, again))
  await call('email', { email }, '', 429)
  await fixture(t).call('list', {}, token, 401)
  await call('list', {}, 'launch', 401)
  await call('logout', {}, token)
  await call('list', {}, token, 401)
  await call('list', {}, again)
  await call('info', { large: 'x'.repeat(16384) }, '', 400)
})

test('only direct participants can read and send, invites rotate and are consumed once', async (t) => {
  const { call, user } = fixture(t)
  const a = await user('a@example.org'),
    b = await user('b@example.org'),
    c = await user('c@example.org')
  const { room } = await call('create', { title: 'Pair', kind: 'direct' }, a)
  await call('send', { room, body: 'private' }, a)
  await call('read', { room }, b, 404)
  await call('send', { room, body: 'spoof' }, b, 404)
  const old = await call('invite', { room }, a)
  const invitation = await call('invite', { room }, a)
  await call('join', old, b, 404)
  assert.equal((await call('read', { room }, a)).inviteActive, true)
  await call('join', invitation, b)
  assert.equal((await call('read', { room }, a)).inviteActive, false)
  await call('join', invitation, c, 404)
  await call('invite', { room }, b, 403)
  await call('invite', { room }, a, 409)
  assert.equal((await call('read', { room }, b)).messages[0].body, 'private')
  const group = await call('create', { title: 'Team', kind: 'group' }, a)
  for (const member of [b, c]) await call('join', await call('invite', group, a), member)
  await call('send', { ...group, body: 'hi' }, c)
  assert.equal((await call('list', {}, b)).rooms[0].preview, 'hi')
})

test('bot key is restricted to one room and can be replaced', async (t) => {
  const { call, user } = fixture(t)
  const owner = await user('a@example.org')
  const { room, key } = await call('create', { title: 'Monitor', kind: 'bot' }, owner)
  const other = await call('create', { title: 'Private', kind: 'direct' }, owner)
  await call('send', { ...other, body: 'healthy' }, key)
  assert.equal((await call('read', other, owner)).messages.length, 0)
  assert.equal((await call('read', { room }, owner)).messages[0].sender, 'bot')
  await call('invite', { room }, owner, 403)
  await call('rotate', { room }, key, 403)
  const replacement = await call('rotate', { room }, owner)
  await call('read', {}, key, 401)
  await call('read', {}, replacement.key)
})

for (const provider of ['google', 'github'])
  test(provider + ' checks state, verified email and single-use grant', async (t) => {
    const prefix = 'TELLSQUAD_' + provider.toUpperCase()
    process.env[prefix + '_ID'] = 'test'
    process.env[prefix + '_SECRET'] = 'test'
    t.after(() => {
      delete process.env[prefix + '_ID']
      delete process.env[prefix + '_SECRET']
    })
    const { app, call } = fixture(t)
    assert.ok(providers().includes(provider))
    const verifier = 'x'.repeat(43)
    const start = await login(
      new Request(url + '?provider=' + provider + '&challenge=' + hash(verifier)),
      url,
      app.grant,
    )
    const state = new URL(start.headers.get('location')).searchParams.get('state')
    const cookie = start.headers.get('set-cookie').split(';')[0]
    const callback = url + '?state=' + state + '&code=abc'
    assert.equal((await login(new Request(callback), url, app.grant)).status, 400)
    let verified = false
    t.mock.method(globalThis, 'fetch', async (_, opts) =>
      Response.json(
        opts.method === 'POST'
          ? { access_token: 'test' }
          : provider === 'github'
            ? [{ email: 'x@example.org', verified, primary: true }]
            : { email: 'x@gmail.com', email_verified: verified },
      ),
    )
    const finish = () => login(new Request(callback, { headers: { cookie } }), url, app.grant)
    assert.equal((await finish()).status, 400)
    verified = true
    const [id, code] = (await (await finish()).text()).trim().split('\n').at(-1).split('.')
    await call('verify', { id, code }, '', 401)
    await call('verify', { id, code, verifier })
    await call('verify', { id, code, verifier }, '', 401)
  })

test('room-local ordering, leaving and restoring capacity', async (t) => {
  const { call, user } = fixture(t)
  const a = await user('owner@example.org'),
    b = await user('guest@example.org')
  const one = await call('create', { kind: 'direct', title: 'One' }, a)
  await call('join', await call('invite', one, a), b)
  const other = await call('create', { kind: 'group', title: 'Other' }, a)
  for (const r of [one, other, one]) await call('send', { ...r, body: 'hi' }, a)
  assert.deepEqual(
    (await call('read', one, b)).messages.map((m) => m.seq),
    [1, 2],
  )
  await call('leave', one, b)
  await call('read', one, b, 404)
  await call('invite', one, a, 403)
  assert.equal((await call('read', one, a)).inviteOpen, false)
  assert.equal((await call('list', {}, a)).rooms.find((r) => r.id === one.room).inviteOpen, 0)
  const create = (status = 200) => call('create', { kind: 'group', title: 'room' }, a, status)
  for (let i = 0; i < 98; i++) await create()
  await create(409)
  await call('leave', one, a)
  await create()
})

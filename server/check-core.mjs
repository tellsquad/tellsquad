import test from 'node:test'
import assert from 'node:assert/strict'
import { fileStore } from './files.ts'
import * as agentTools from './mcp.ts'
import { openInbox, path, hash } from './core.ts'
import { login, providers } from './social.ts'
const url = 'https://chat.example.org' + path
function fixture(t, policy = {}) {
  const sent = new Map()
  const app = openInbox(
    ':memory:',
    async (to, code) => {
      sent.set(to, code)
    },
    [],
    agentTools,
    policy,
  )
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

test('MCP is limited to the chosen chats, permissions, membership and session', async (t) => {
  const { app, user, call } = fixture(t)
  const a = await user('owner@example.org'),
    b = await user('other@example.org')
  const bot = await call('create', { kind: 'bot', title: 'Builds' }, a)
  const hidden = await call('create', { kind: 'direct', title: 'Private' }, a)
  const group = await call('create', { kind: 'group', title: 'Shared' }, b)
  const rpc = rpcFor(app)
  const use = async (key, name, args = {}) => await rpc(key, 'tools/call', { name, arguments: args })
  const value = async (...args) => JSON.parse((await use(...args)).result.content[0].text)
  const proposal = { label: 'Claude Code', write: false, chats: [bot.room] }
  await call('addAgent', proposal, b, 400)
  await call('addAgent', proposal, bot.key, 403)
  await call('addAgent', { ...proposal, write: 'false' }, a, 400)
  const ro = await call('addAgent', proposal, a)
  assert.ok(!JSON.stringify(await call('agents', {}, a)).includes(ro.key))
  await rpc(a, 'ping', {}, 401)
  await rpc(bot.key, 'ping', {}, 401)
  await rpc(ro.key, 'ping', {}, 403, { Origin: 'https://unrelated.example' })
  await call('list', {}, ro.key, 401)
  assert.equal(
    (await rpc(ro.key, 'initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion,
    '2025-06-18',
  )
  await rpc(ro.key, 'notifications/initialized', {}, 202, {}, null)
  assert.equal((await rpc(ro.key, 'tools/list')).result.tools.length, 2)
  assert.deepEqual(await value(ro.key, 'list_chats'), [
    { id: bot.room, title: 'Builds', kind: 'bot', canSend: false },
  ])
  assert.ok((await use(ro.key, 'send_message', { chat: bot.room, text: 'no' })).error)
  assert.ok((await use(ro.key, 'read_messages', { chat: hidden.room })).error)
  await call('revokeAgent', { id: ro.id }, b)
  await rpc(ro.key, 'ping')
  await call('revokeAgent', { id: ro.id }, a)
  await rpc(ro.key, 'ping', {}, 401)
  await call('join', await call('invite', group, b), a)
  const { key } = await call('addAgent', { ...proposal, write: true, chats: [bot.room, group.room] }, a)
  assert.equal((await rpc(key, 'tools/list')).result.tools.length, 3)
  assert.ok((await use(key, 'send_message', { chat: hidden.room, text: 'no' })).error)
  assert.ok((await use(key, 'send_message', { chat: bot.room, text: 'a', action: 'leave' })).error)
  await rpc(
    key,
    'tools/call',
    { name: 'send_message', arguments: { chat: bot.room, text: 'no' } },
    202,
    {},
    null,
  )
  assert.deepEqual(await value(key, 'send_message', { chat: bot.room, text: 'Build status?' }), {
    sent: true,
  })
  const messages = (await call('read', {}, bot.key)).messages
  assert.equal(messages.length, 1)
  assert.equal(messages[0].body, 'Build status?')
  await call('send', { body: 'Passed' }, bot.key)
  assert.equal((await value(key, 'read_messages', { chat: bot.room, limit: 1 }))[0].body, 'Passed')
  await call('leave', group, a)
  await call('join', await call('invite', group, b), a)
  assert.ok((await use(key, 'read_messages', { chat: group.room })).error)
  await call('logout', {}, a)
  await rpc(key, 'ping', {}, 401)
})

test('agent connections expire with the issuing session and never store usable keys', async (t) => {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const store = agentTools.agentStore(db)
  const proposal = { action: 'addAgent', label: 'Codex', chats: ['bot'], write: false }
  const add = (data, until) => store.manage('me', 'session', data, ['bot'], until)
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  assert.equal(add(proposal, now), null)
  assert.equal(add({ ...proposal, chats: [] }), null)
  assert.equal(add({ ...proposal, chats: ['bot', 'bot'] }), null)
  const short = add(proposal, now + 1000)
  assert.equal(short.expires, now + 1000)
  assert.equal(store.lookup(short.key).owner, 'me')
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM agent_access').all()).includes(short.key))
  const long = add(proposal)
  assert.equal(long.expires, now + 30 * 86400000)
  Date.now.mock.mockImplementation(() => now + 1000)
  assert.equal(store.lookup(short.key), null)
  assert.ok(store.lookup(long.key))
  for (let i = 1; i < 25; i++) assert.ok(add(proposal))
  assert.equal(add(proposal), null)
  assert.deepEqual(store.sessions('me'), ['session'])
  assert.deepEqual(store.sessions('other'), [])
  store.disconnect('session', 'other')
  assert.ok(store.lookup(long.key))
  store.disconnect('session', 'me')
  assert.equal(store.lookup(long.key), null)
})

test('bulk grants enforce the original send subset even when a read-only bot becomes writable', async (t) => {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const store = agentTools.agentStore(db)
  const chats = Array.from({ length: 100 }, (_, i) => 'bot-' + i)
  const data = { action: 'addAgent', label: 'Test', chats, write: true, sendChats: [chats[0]] }
  const manage = (params) => store.manage('me', 'session', params, chats, Infinity, [chats[0]])
  for (const sendChats of [undefined, [], [chats[1]], ['other'], [chats[0], chats[0]], 'all'])
    assert.equal(manage({ ...data, sendChats }), null)
  assert.equal(manage({ ...data, write: false }), null)
  assert.equal(manage({ ...data, chats: [chats[1]] }), null)
  const tooMany = [...chats, 'extra']
  assert.equal(store.manage('me', 'session', { ...data, chats: tooMany }, tooMany), null)
  const { key, id } = manage(data)
  const legacy = manage({ action: 'agents' }).agents[0]
  assert.equal(legacy.chats.length, 20)
  assert.equal(legacy.write, true)
  assert.equal(legacy.sendChats, undefined)
  const listed = manage({ action: 'agents', scopeVersion: 2 }).agents[0]
  assert.deepEqual(listed.chats, chats)
  assert.deepEqual(listed.sendChats, data.sendChats)
  const grant = store.lookup(key)
  const sent = []
  const access = {
    list: async () => chats.slice(0, 2).map((id) => ({ id, canSend: true })),
    send: async (chat) => sent.push(chat),
    read: async (chat) => chat,
  }
  async function use(name, args) {
    const req = new Request(url, { method: 'POST', headers: { Authorization: 'Bearer ' + key } })
    const rpc = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
    return (
      await agentTools.mcp(
        req,
        async () => ({ grant, access }),
        async () => rpc,
      )
    ).json()
  }
  const targets = JSON.parse((await use('list_chats', {})).result.content[0].text)
  assert.deepEqual(
    targets.map((t) => t.canSend),
    [true, false],
  )
  assert.ok((await use('read_messages', { chat: chats[1] })).result)
  assert.ok((await use('send_message', { chat: chats[1], text: 'blocked' })).error)
  assert.ok((await use('send_message', { chat: chats[0], text: 'approved' })).result)
  assert.deepEqual(sent, [chats[0]])
  manage({ action: 'revokeAgent', id })
  assert.equal(store.lookup(key), null)
  assert.equal(db.prepare('SELECT count(*) AS n FROM agent_send_scope').get().n, 0)
})

test('a failing created() hook, sync or async, never breaks sign-in or the process', async (t) => {
  const stray = []
  const onStray = (e) => stray.push(e)
  process.on('unhandledRejection', onStray)
  t.after(() => process.off('unhandledRejection', onStray))
  const seen = []
  const { user } = fixture(t, {
    created: async (info) => {
      seen.push(info.email)
      throw new Error('hook down')
    },
  })
  assert.ok(await user('async-hook@example.org'))
  const { user: user2 } = fixture(t, {
    created: () => {
      throw new Error('hook down')
    },
  })
  assert.ok(await user2('sync-hook@example.org'))
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(seen, ['async-hook@example.org'])
  assert.deepEqual(stray, [])
})

test('owned bot access starts empty, follows bots only and never upgrades an old connection', async (t) => {
  const { app, call, user } = fixture(t)
  const owner = await user('owner@example.org')
  const other = await user('elsewhere@example.org')
  const foreign = await call('create', { kind: 'bot', title: 'Private' }, other)
  const direct = await call('create', { kind: 'direct', title: 'Human' }, owner)
  const data = { scopeVersion: 3, label: 'Agent', allBots: true, chats: [], write: true }
  for (const patch of [{ scopeVersion: 2 }, { chats: [direct.room] }, { allBots: 'true' }, { sendChats: [] }])
    await call('addAgent', { ...data, ...patch }, owner, 400)
  const rw = await call('addAgent', data, owner)
  const ro = await call('addAgent', { ...data, write: false }, owner)
  const legacy = await call('addAgent', { label: 'Legacy', chats: [direct.room], write: true }, owner)
  const list = await call('agents', { scopeVersion: 3 }, owner)
  assert.equal(list.scopeVersion, 3)
  assert.equal(list.agents.find((a) => a.id === rw.id).allBots, true)
  assert.equal(list.agents.find((a) => a.id === legacy.id).allBots, undefined)
  async function rpc(key, name, args = {}) {
    const res = await app.handleMcp(
      new Request(url + '/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: name ? 'tools/call' : 'tools/list',
          params: { name, arguments: args },
        }),
      }),
      '127.0.0.1',
    )
    const { result, error } = await res.json()
    if (error || result.isError) return null
    return name ? JSON.parse(result.content[0].text) : result.tools.map((t) => t.name)
  }
  assert.deepEqual(await rpc(rw.key, 'list_chats'), [])
  assert.ok((await rpc(rw.key)).includes('create_bot'))
  for (const restricted of [ro, legacy]) {
    assert.ok(!(await rpc(restricted.key)).includes('create_bot'))
    assert.equal(await rpc(restricted.key, 'create_bot', { name: 'No' }), null)
  }
  for (const chat of [direct.room, foreign.room]) {
    assert.equal(await rpc(rw.key, 'read_messages', { chat }), null)
    assert.equal(await rpc(rw.key, 'send_message', { chat, text: 'No' }), null)
    assert.equal(await rpc(rw.key, 'post_alert', { chat, text: 'No' }), null)
    assert.equal(await rpc(rw.key, 'rename_bot', { chat, name: 'No' }), null)
  }
  assert.equal(await rpc(rw.key, 'create_bot', { name: 'No', owner: other }), null)
  const bot = await rpc(rw.key, 'create_bot', { name: 'Updates' })
  assert.deepEqual(bot, { id: bot.id, title: 'Updates', kind: 'bot', canSend: true })
  const chat = bot.id
  await rpc(rw.key, 'rename_bot', { chat, name: 'Reports' })
  assert.deepEqual(await rpc(ro.key, 'list_chats'), [{ ...bot, title: 'Reports', canSend: false }])
  assert.equal(await rpc(ro.key, 'post_alert', { chat, text: 'No' }), null)
  assert.equal(await rpc(legacy.key, 'send_message', { chat, text: 'No' }), null)
  assert.deepEqual(await rpc(rw.key, 'post_alert', { chat, text: 'Finished' }), { sent: true })
  assert.equal((await rpc(ro.key, 'read_messages', { chat }))[0].author, 'bot')
  assert.deepEqual(await rpc(rw.key, 'send_message', { chat, text: 'Status?' }), { sent: true })
  await call('leave', { room: chat }, owner)
  assert.equal(await rpc(rw.key, 'read_messages', { chat }), null)
  const later = await call('create', { kind: 'bot', title: 'Later' }, owner)
  assert.equal((await rpc(rw.key, 'list_chats'))[0].id, later.room)
  await call('revokeAgent', { id: rw.id }, owner)
  assert.equal(app.agents.lookup(rw.key), null)
})

test('bot scope survives pairing and remains revocable on earlier clients', async (t) => {
  const { app, call, user } = fixture(t)
  const owner = await user('owner@example.org')
  const capable = await call('agents', { scopeVersion: 2, supportsAllBots: true }, owner)
  assert.equal(capable.scopeVersion, 3)
  const data = { scopeVersion: 3, label: 'Agent', allBots: true, chats: [], write: true, pair: true }
  const agent = await call('addAgent', data, owner)
  assert.equal(app.agents.pending('pin', agent.pin).allBots, true)
  const code = app.agents.approve(agent.pin, 'binding')
  assert.equal(app.agents.pending('code', code).allBots, true)
  const { access_token } = app.agents.redeem(code, 'binding', 'client')
  assert.equal(app.agents.lookup(agent.key), null)
  assert.equal(app.agents.lookup(access_token).allBots, true)
  const older = await call('agents', { scopeVersion: 2 }, owner)
  for (const response of [older, await call('agents', {}, owner)]) {
    assert.equal(response.agents[0].label, 'Manage all my bots · Agent')
    assert.match(response.agents[0].chats[0], /create, rename, post alerts, send messages and add supported sub-bots/)
    assert.ok(response.agents[0].chats[0].length <= 160)
  }
  await call('revokeAgent', { id: older.agents[0].id }, owner)
  assert.equal(app.agents.lookup(access_token), null)
})

function rpcFor(app) {
  return async (key, method, params = {}, status = 200, headers = {}, id = 1) => {
    const res = await app.handleMcp(
      new Request(url + '/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + key, ...headers },
        body: JSON.stringify({ jsonrpc: '2.0', ...(id ? { id } : {}), method, params }),
      }),
      '127.0.0.1',
    )
    assert.equal(res.status, status, method)
    return status === 200 ? res.json() : null
  }
}

test('standalone file sending requires operator consent and a writable direct grant', async (t) => {
  const { user, call } = fixture(t)
  const a = await user('a@example.org')
  const { room } = await call('create', { kind: 'direct', title: 'Pair' }, a)
  assert.equal((await call('agents', {}, a)).supportsFiles, undefined)
  await call('addAgent', { label: 'Agent', chats: [room], write: true, files: true }, a, 400)
})

test('agent attachments are private, scoped, revocable and bounded', async (t) => {
  let db
  const { user, call, app } = fixture(t, { fileStore: (handle) => {
    db = handle
    return fileStore(handle)
  } })
  const a = await user('a@example.org'), b = await user('b@example.org'), c = await user('c@example.org')
  const { room } = await call('create', { kind: 'direct', title: 'Pair' }, a)
  const group = await call('create', { kind: 'group', title: 'Shared' }, a)
  const other = await call('create', { kind: 'direct', title: 'Other' }, a)
  await call('join', await call('invite', other, a), c)
  const grant = { label: 'Agent', write: true, chats: [room, group.room, other.room], sendChats: [room, group.room] }
  assert.deepEqual((await call('agents', {}, a)).fileChats, [other.room])
  await call('addAgent', { ...grant, files: true }, a, 400)
  await call('join', await call('invite', { room }, a), b)
  const rpc = rpcFor(app)
  const tools = async (key) => (await rpc(key, 'tools/list')).result.tools.map((t) => t.name)
  const contentBase64 = Buffer.alloc(32768, 173).toString('base64')
  const args = { chat: room, filename: 'sample.bin', contentBase64, caption: 'Sample' }
  const send = (key, patch = {}, status = 200) =>
    rpc(key, 'tools/call', { name: 'send_file', arguments: { ...args, ...patch } }, status)
  for (const data of [grant, { label: 'Reader', chats: [room], write: false },
    { label: 'Bots', chats: [], allBots: true, scopeVersion: 3, write: true }]) {
    const { key } = await call('addAgent', data, a)
    assert.ok(!(await tools(key)).includes('send_file'))
    assert.ok((await send(key, { contentBase64: 'QQ==' })).error)
    await send(key, {}, 400)
  }
  const { key, id } = await call('addAgent', { ...grant, files: true }, a)
  const list = await call('agents', { scopeVersion: 3 }, a)
  assert.equal(list.supportsFiles, true)
  assert.ok(list.fileChats.includes(room))
  assert.deepEqual(list.agents.filter((x) => x.files).map((x) => x.id), [id])
  assert.ok((await tools(key)).includes('send_file'))
  for (const patch of [{ chat: other.room }, { chat: group.room }, { filename: '../bad' }, { filename: '.env' },
    { contentBase64: 'a?' }, { contentBase64: Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64') }]) {
    const res = await send(key, patch)
    assert.ok(res.error || res.result.isError)
  }
  assert.equal((await call('read', { room }, b)).messages.length, 0)
  const result = await send(key)
  assert.equal(JSON.parse(result.result.content[0].text).sent, true)
  const [message] = (await call('read', { room }, b)).messages
  assert.equal(message.body, args.caption)
  assert.deepEqual(message.file, { name: args.filename, size: 32768 })
  const target = { room, seq: message.seq }
  assert.deepEqual(await call('download', target, b), { contentBase64 })
  await call('download', target, c, 404)
  await call('download', { ...target, room: other.room }, a, 404)
  db.prepare('UPDATE attachments SET expires=?').run(Date.now() - 1)
  await call('download', target, b, 404)
  assert.equal((await call('read', { room }, b)).messages[0].file, undefined)
  fileStore(db).sweep(Date.now())
  assert.equal(db.prepare('SELECT count(*) AS n FROM attachments').get().n, 0)
  assert.ok((await send(key)).result)
  await call('block', { person: message.sender }, b)
  assert.ok((await send(key)).result.isError)
  await call('leave', { room }, b)
  await call('download', { room, seq: 2 }, b, 404)
  assert.ok(!(await tools(key)).includes('send_file'))
  await call('revokeAgent', { id }, a)
  await send(key, {}, 401)
  assert.equal(db.prepare('SELECT count(*) AS n FROM agent_file_scope').get().n, 0)
  await call('leave', { room }, a)
  assert.equal(db.prepare('SELECT count(*) AS n FROM attachments').get().n, 0)
})

test('leaving the only writable direct chat keeps the remaining grant visible and revocable', async (t) => {
  const { user, call } = fixture(t, { fileStore })
  const a = await user('a@example.org'), b = await user('b@example.org')
  const pair = await call('create', { title: 'Pair', kind: 'direct' }, a)
  await call('join', await call('invite', pair, a), b)
  const group = await call('create', { title: 'Group', kind: 'group' }, a)
  const { id } = await call('addAgent', {
    label: 'Assistant', chats: [pair.room, group.room], write: true, sendChats: [pair.room], files: true,
  }, a)
  await call('leave', pair, a)
  const { agents } = await call('agents', { scopeVersion: 3 }, a)
  assert.equal(agents[0].id, id)
  assert.equal(agents[0].write, false)
  assert.equal(agents[0].files, undefined)
  assert.deepEqual(agents[0].chats, [group.room])
  await call('revokeAgent', { id }, a)
  assert.deepEqual((await call('agents', {}, a)).agents, [])
})

test('withdrawal needs separate consent, respects sender and scope, and never reuses IDs', async (t) => {
  const { user, call, app } = fixture(t, { fileStore })
  const a = await user('a@example.org'), b = await user('b@example.org')
  const { room } = await call('create', { kind: 'direct', title: 'Pair' }, a)
  await call('join', await call('invite', { room }, a), b)
  const group = await call('create', { kind: 'group', title: 'Group' }, a)
  const other = await call('create', { kind: 'direct', title: 'Other' }, a)
  for (const chat of [room, group.room, other.room]) await call('send', { room: chat, body: 'Original' }, a)
  const grant = { label: 'Writer', write: true, chats: [room, group.room, other.room], sendChats: [room, group.room] }
  const rpc = rpcFor(app)
  const tools = async (key) => (await rpc(key, 'tools/list')).result.tools
  const invoke = (key, args = {}) => rpc(key, 'tools/call', {
    name: 'withdraw_message', arguments: { chat: room, messageId: '1', ...args },
  })
  const rejected = (res) => assert.ok(res.error || res.result.isError)
  for (const data of [{ label: 'Reader', chats: [room], write: false },
    { label: 'Bots', chats: [], allBots: true, scopeVersion: 3, write: true },
    { label: 'Group', chats: [group.room], write: true }]) {
    await call('addAgent', { ...data, withdraw: true }, a, 400)
  }
  const old = await call('addAgent', grant, a)
  assert.ok(!(await tools(old.key)).some((tool) => tool.name === 'withdraw_message'))
  rejected(await invoke(old.key))
  const { key, id } = await call('addAgent', { ...grant, files: true, withdraw: true }, a)
  const list = await call('agents', { scopeVersion: 2, supportsAllBots: true }, a)
  assert.equal(list.supportsWithdraw, true)
  assert.deepEqual(list.agents.filter((g) => g.withdraw).map((g) => g.id), [id])
  assert.equal((await tools(key)).find((tool) => tool.name === 'withdraw_message').annotations.destructiveHint, true)
  for (const patch of [{ chat: other.room }, { chat: group.room }, { messageId: '01' }, { messageId: 1 }, { extra: true }])
    rejected(await invoke(key, patch))
  for (const chat of [room, group.room, other.room]) assert.equal((await call('read', { room: chat }, a)).messages.length, 1)
  assert.deepEqual(JSON.parse((await invoke(key)).result.content[0].text), { withdrawn: true, messageId: '1' })
  assert.equal((await call('read', { room }, b)).messages.length, 0)
  const sent = await rpc(key, 'tools/call', { name: 'send_file',
    arguments: { chat: room, filename: 'sample.bin', contentBase64: 'QQ==' } })
  const { seq } = JSON.parse(sent.result.content[0].text)
  assert.ok(seq > 1)
  rejected(await invoke(key))
  await call('download', { room, seq }, b)
  assert.equal(JSON.parse((await invoke(key, { messageId: String(seq) })).result.content[0].text).withdrawn, true)
  await call('download', { room, seq }, b, 404)
  await call('send', { room, body: 'Theirs' }, b)
  await call('send', { room, body: 'New' }, a)
  const [theirs, mine] = (await call('read', { room }, b)).messages
  assert.ok(theirs.seq > seq)
  rejected(await invoke(key, { messageId: String(theirs.seq) }))
  await call('block', { person: mine.sender }, b)
  rejected(await invoke(key, { messageId: String(mine.seq) }))
  assert.deepEqual((await call('read', { room }, a)).messages.map((m) => m.body), ['Theirs', 'New'])
  await call('revokeAgent', { id }, a)
  await rpc(key, 'tools/list', {}, 401)
})

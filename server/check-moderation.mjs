import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import * as agentTools from './mcp.ts'
import { hash, openInbox, path } from './core.ts'
const url = 'https://chat.example.org' + path

function fixture(t, policy = {}, file = ':memory:') {
  const sent = new Map()
  const app = openInbox(file, async (to, code) => void sent.set(to, code), [], agentTools, policy)
  t.after(() => app.close())
  async function call(action, params = {}, token = '', status = 200) {
    const res = await app.handle(
      new Request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ action, ...params }),
      }),
      '127.0.0.1',
    )
    assert.equal(res.status, status, action)
    return res.json()
  }
  async function user(email) {
    const { id } = await call('email', { email })
    const { token } = await call('verify', { id, code: sent.get(email) })
    return { token, id: (await call('list', {}, token)).user }
  }
  async function mcp(key, name, args) {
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
  // Two people sharing a direct chat and a group.
  async function pair() {
    const a = await user('alice@example.com'),
      b = await user('bob@example.com')
    const direct = await call('create', { kind: 'direct', title: 'Pair' }, a.token)
    await call('join', await call('invite', direct, a.token), b.token)
    const group = await call('create', { kind: 'group', title: 'Team' }, a.token)
    await call('join', await call('invite', group, a.token), b.token)
    return { a, b, direct, group }
  }
  return { app, call, user, mcp, pair }
}
function tempFile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tellsquad-moderation-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'chat.sqlite')
}
const settle = () => new Promise((r) => setTimeout(r, 20))

test('moderation needs a person session: bot keys and agents cannot block, report or accept terms', async (t) => {
  const { call, mcp, pair } = fixture(t)
  const { a, b, group } = await pair()
  const bot = await call('create', { kind: 'bot', title: 'Builds' }, a.token)
  await call('send', { body: 'status' }, bot.key)
  for (const [action, params] of [
    ['terms', { version: '2026-12-26' }],
    ['blocks', {}],
    ['block', { person: b.id }],
    ['unblock', { person: b.id }],
    ['report', { room: bot.room, seq: 1, reason: 'spam' }],
    ['report', { room: group.room, person: b.id, reason: 'spam' }],
  ])
    await call(action, params, bot.key, 403)
  const agent = await call('addAgent', { label: 'Agent', chats: [group.room], write: true }, a.token)
  await call('block', { person: b.id }, agent.key, 401)
  const tools = await mcp(agent.key)
  assert.ok(tools.every((name) => !/block|report|terms/.test(name)))
})

test('message reports derive the author, refuse forgeries, dedupe, rate-limit and alert without content', async (t) => {
  const file = tempFile(t)
  const alerts = []
  const { call, user, pair } = fixture(t, { reported: async (info) => void alerts.push(info) }, file)
  const { a, b, group } = await pair()
  const c = await user('carol@example.com')
  const bot = await call('create', { kind: 'bot', title: 'Builds' }, a.token)
  await call('send', { body: 'from bot' }, bot.key)
  await call('send', { ...group, body: 'mine' }, a.token)
  for (let i = 0; i < 12; i++) await call('send', { ...group, body: 'secret text ' + i }, b.token)
  const report = (params, token = a.token, status = 200) =>
    call('report', { room: group.room, reason: 'harassment', ...params }, token, status)
  await report({ seq: 2, person: a.id }, a.token, 400) // forged author
  await report({ seq: 1 }, a.token, 400) // own message
  await report({ seq: 99 }, a.token, 400)
  await report({ seq: '2' }, a.token, 400)
  await report({ seq: 2, reason: 'rude' }, a.token, 400)
  await report({ seq: 2, note: 'x'.repeat(501) }, a.token, 400)
  await report({ seq: 2, block: 'yes' }, a.token, 400)
  await report({ seq: 2 }, c.token, 404) // not a member
  await call('report', { room: bot.room, seq: 1, reason: 'spam' }, a.token, 400) // bot author
  await report({ seq: 2, person: b.id, note: 'Please look', reason: 'child_safety' })
  await report({ seq: 2, reason: 'child_safety' }) // same message, same reason within 24h: no new row
  await settle()
  assert.equal(alerts.length, 1)
  assert.deepEqual(Object.keys(alerts[0]).sort(), ['at', 'id', 'reason', 'urgent'])
  assert.equal(alerts[0].reason, 'child_safety')
  assert.equal(alerts[0].urgent, true)
  const text = JSON.stringify(alerts)
  for (const hidden of ['secret', 'Please', a.id, b.id, group.room]) assert.ok(!text.includes(hidden), hidden)
  const db = new DatabaseSync(file)
  t.after(() => db.close())
  const row = db.prepare('SELECT * FROM reports').get()
  assert.equal(row.id, alerts[0].id)
  assert.equal(row.reporter, a.id)
  assert.equal(row.reported, b.id)
  assert.equal(row.body, 'secret text 0')
  assert.equal(row.note, 'Please look')
  assert.equal(row.status, 'open')
  assert.ok(row.notified_at >= row.at)
  for (let seq = 3; seq <= 11; seq++) await report({ seq })
  await report({ seq: 12 }, a.token, 429)
  assert.equal(db.prepare('SELECT count(*) AS n FROM reports').get().n, 10)
  assert.equal(alerts.filter((x) => x.urgent).length, 1)
})

test('a new reason for the same message is an escalation, not a duplicate', async (t) => {
  const alerts = []
  const { call, pair } = fixture(t, { reported: (info) => void alerts.push(info) })
  const { a, b, group } = await pair()
  await call('send', { room: group.room, body: 'first' }, b.token)
  const report = (extra, token = a.token, want = 200) => call('report', { room: group.room, reason: 'spam', ...extra }, token, want)
  await report({ seq: 1 })
  await report({ seq: 1 }) // the same: nothing new
  await report({ seq: 1, reason: 'child_safety', note: 'More detail' }) // escalation: a new report
  await settle()
  assert.deepEqual(alerts.map((x) => [x.reason, x.urgent]), [['spam', false], ['child_safety', true]])
})

test('a full day of routine reports server-wide still leaves room for urgent ones', async (t) => {
  const file = tempFile(t)
  const alerts = []
  const { call, pair } = fixture(t, { reported: (info) => void alerts.push(info) }, file)
  const { a, b, group } = await pair()
  await call('send', { room: group.room, body: 'one' }, b.token)
  await call('send', { room: group.room, body: 'two' }, b.token)
  const db = new DatabaseSync(file)
  t.after(() => db.close())
  db.prepare('INSERT INTO limits VALUES(?,?,?)').run(hash('report-total'), Date.now() + 86400000, 500)
  await call('report', { room: group.room, seq: 1, reason: 'spam' }, a.token, 429)
  await call('report', { room: group.room, seq: 2, reason: 'child_safety' }, a.token)
  await settle()
  assert.deepEqual(alerts.map((x) => [x.reason, x.urgent]), [['child_safety', true]])
  assert.equal(db.prepare('UPDATE limits SET n=? WHERE k=?').run(500, hash('report-total-urgent')).changes, 1)
  await call('report', { room: group.room, seq: 1, reason: 'violence' }, a.token, 429)
})

test('person reports need someone seen in that room, and can also block', async (t) => {
  const file = tempFile(t)
  const { call, user, pair } = fixture(t, {}, file)
  const { a, b, group } = await pair()
  const c = await user('carol@example.com')
  const elsewhere = await call('create', { kind: 'group', title: 'Elsewhere' }, c.token)
  await call('report', { room: group.room, person: c.id, reason: 'spam' }, a.token, 400)
  await call('report', { room: group.room, person: a.id, reason: 'spam' }, a.token, 400)
  await call('report', { room: group.room, reason: 'spam' }, a.token, 400)
  await call('report', { room: elsewhere.room, person: b.id, reason: 'spam' }, a.token, 404)
  await call('report', { room: group.room, person: b.id, reason: 'other', block: true }, a.token)
  assert.deepEqual(
    (await call('blocks', {}, a.token)).blocked.map((x) => x.person),
    [b.id],
  )
  // A former member who wrote in the room can still be reported.
  await call('send', { ...group, body: 'bye' }, b.token)
  await call('leave', group, b.token)
  await call('report', { room: group.room, seq: 1, reason: 'spam' }, a.token)
  await call('block', { person: c.id }, a.token, 400) // never met
  await call('block', { person: a.id }, a.token, 400)
  const db = new DatabaseSync(file)
  t.after(() => db.close())
  assert.equal(db.prepare('SELECT count(*) AS n FROM reports WHERE seq IS NULL AND body IS NULL').get().n, 1)
})

test('a block makes a direct chat read-only both ways, for agents too, until unblocked', async (t) => {
  const file = tempFile(t)
  const { call, mcp, pair } = fixture(t, {}, file)
  const { a, b, direct, group } = await pair()
  const read = await call('read', direct, a.token)
  assert.deepEqual(read.members, [a.id, b.id])
  assert.equal(read.canSend, true)
  const agent = await call('addAgent', { label: 'Agent', chats: [direct.room], write: true }, a.token)
  await call('block', { person: b.id }, a.token)
  await call('block', { person: b.id }, a.token) // same answer when already blocked
  const db = new DatabaseSync(file)
  t.after(() => db.close())
  const stored = () => db.prepare('SELECT count(*) AS n FROM messages WHERE room=?').get(direct.room).n
  for (const who of [a, b]) {
    await call('send', { ...direct, body: 'hello' }, who.token, 403)
    assert.equal((await call('read', direct, who.token)).canSend, false)
  }
  assert.equal(await mcp(agent.key, 'send_message', { chat: direct.room, text: 'hello' }), null)
  assert.equal((await mcp(agent.key, 'list_chats', {}))[0].canSend, false)
  assert.equal(stored(), 0)
  // Group chats stay usable; the blocked person's lines remain visible.
  await call('send', { ...group, body: 'still here' }, b.token)
  assert.equal((await call('read', group, a.token)).canSend, true)
  await call('unblock', { person: b.id }, a.token)
  assert.deepEqual((await call('blocks', {}, a.token)).blocked, [])
  await call('send', { ...direct, body: 'hello again' }, b.token)
  assert.deepEqual(await mcp(agent.key, 'send_message', { chat: direct.room, text: 'hi' }), { sent: true })
  // The other direction works the same way.
  await call('block', { person: a.id }, b.token)
  await call('send', { ...direct, body: 'no' }, a.token, 403)
  assert.equal((await call('read', direct, a.token)).canSend, false)
  assert.equal(stored(), 2)
})

test('invites are refused between blocked people in either direction', async (t) => {
  const { call, pair, user } = fixture(t)
  const { a, b } = await pair()
  const c = await user('carol@example.com')
  await call('block', { person: b.id }, a.token)
  const room = await call('create', { kind: 'direct', title: 'Again' }, a.token)
  const invite = await call('invite', room, a.token)
  await call('join', invite, b.token, 404)
  const theirs = await call('create', { kind: 'group', title: 'Bob' }, b.token)
  await call('join', await call('invite', theirs, b.token), a.token, 404)
  await call('join', invite, c.token)
  await call('unblock', { person: b.id }, a.token)
  await call('join', await call('invite', theirs, b.token), a.token)
})

test('info advertises moderation and only http(s) links; terms are recorded and listed', async (t) => {
  const { call, user } = fixture(t, {
    links: { terms: 'https://chat.example.org/terms', privacy: 'javascript:alert(1)' },
  })
  const info = await call('info')
  assert.equal(info.moderation, 1)
  assert.equal(info.terms, 'https://chat.example.org/terms')
  assert.equal(info.privacy, undefined)
  const plain = await fixture(t).call('info')
  assert.equal(plain.moderation, 1)
  assert.ok(!('terms' in plain) && !('privacy' in plain))
  const a = await user('alice@example.com')
  assert.equal((await call('list', {}, a.token)).termsVersion, null)
  await call('terms', {}, a.token, 400)
  await call('terms', { version: 'x'.repeat(33) }, a.token, 400)
  await call('terms', { version: 'unsupported' }, a.token, 400) // a version is a date
  await call('terms', { version: '2026-12-26' }, a.token)
  assert.equal((await call('list', {}, a.token)).termsVersion, '2026-12-26')
})

test('a failing reported() hook, sync or async, never breaks the report or the process', async (t) => {
  const stray = []
  const onStray = (e) => stray.push(e)
  process.on('unhandledRejection', onStray)
  t.after(() => process.off('unhandledRejection', onStray))
  for (const reported of [
    () => {
      throw new Error('hook down')
    },
    async () => {
      throw new Error('hook down')
    },
  ]) {
    const file = tempFile(t)
    const { call, pair } = fixture(t, { reported }, file)
    const { a, b, group } = await pair()
    await call('report', { room: group.room, person: b.id, reason: 'violence' }, a.token)
    await settle()
    const db = new DatabaseSync(file)
    assert.equal(db.prepare('SELECT notified_at FROM reports').get().notified_at, null)
    db.close()
  }
  assert.deepEqual(stray, [])
})

test('moderate.mjs lists, shows, closes and suspends; closed reports are swept after 180 days', async (t) => {
  const file = tempFile(t)
  const { call, pair } = fixture(t, {}, file)
  const { a, b, group } = await pair()
  await call('send', { ...group, body: 'bad \x1b[2Jtext' }, b.token)
  await call('report', { room: group.room, seq: 1, reason: 'spam', note: 'see this' }, a.token)
  const cli = (...args) =>
    execFileSync(process.execPath, ['moderate.mjs', ...args], {
      cwd: import.meta.dirname,
      env: { DATABASE: file },
      encoding: 'utf8',
    })
  const id = cli('list').split(/\s+/)[0]
  assert.match(id, /^[0-9a-f]{16}$/)
  const shown = cli('show', id)
  assert.match(shown, /bad \?\[2Jtext/)
  assert.ok(!shown.includes('\x1b'))
  assert.match(shown, /bob@example\.com/)
  cli('close', id, 'Warned', 'the', 'sender')
  assert.equal(cli('list').trim(), 'No open reports.')
  assert.match(cli('list', '--all'), /closed/)
  assert.throws(() => cli('close', id, 'again'))
  assert.throws(() => cli('frobnicate'))
  cli('suspend', b.id)
  await call('list', {}, b.token, 401)
  cli('unsuspend', b.id)
  // Age the closed report past retention; a fresh server sweeps it on first use.
  const db = new DatabaseSync(file)
  t.after(() => db.close())
  db.prepare('UPDATE reports SET closed_at=?').run(Date.now() - 181 * 86400000)
  await call('report', { room: group.room, person: b.id, reason: 'spam' }, a.token)
  db.prepare("UPDATE reports SET status='closed',closed_at=? WHERE seq IS NULL").run(Date.now() - 179 * 86400000)
  const again = fixture(t, {}, file)
  await again.call('info')
  assert.deepEqual(
    db.prepare('SELECT seq FROM reports').all().map((r) => r.seq),
    [null],
  )
})

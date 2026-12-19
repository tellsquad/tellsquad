import { createHash, randomBytes, randomInt } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

export const path = '/api/tellsquad/v1'
export const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const secret = () => randomBytes(32).toString('base64url')
export type Mailer = (address: string, code: string) => Promise<void>
export type SignupInfo = { email: string; ip: string; ua: string; country: string; today: number }
// Optional host hooks. refuse() is awaited before a code is sent; created() fires after a NEW account commits.
export type Policy = { refuse?: (email: string) => Promise<boolean>; created?: (info: SignupInfo) => void | Promise<void> }
type Data = Record<string, unknown>
const headers = {
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': 'app://bot-inbox',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'X-Content-Type-Options': 'nosniff',
}
export const reply = (data: Data, status = 200) => Response.json(data, { status, headers })
const deny = (status = 400) => reply({ error: 'request_failed' }, status)
function field(value: unknown, max = 64) {
  return typeof value === 'string' && value.trim().length <= max && !value.includes('\0') ? value.trim() : ''
}
function address(value: unknown) {
  const email = field(value, 254).toLowerCase()
  return /^[a-z0-9_+.-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email) ? email : ''
}

export async function read(req: Request): Promise<Data | null> {
  if (!req.body || req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return null
  const reader = req.body.getReader()
  const parts = []
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.length
    if (size > 16384) {
      void reader.cancel().catch(() => {})
      return null
    }
    parts.push(value)
  }
  const data = JSON.parse(Buffer.concat(parts).toString())
  return data && typeof data === 'object' && !Array.isArray(data) ? data : null
}

// Dedicated database: no Launch users, billing tables, cloud sessions or platform keys.
export function openInbox(
  file: string,
  mail: Mailer,
  providers: string[] = [],
  agentTools?: typeof import('./mcp'),
  policy: Policy = {},
) {
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA busy_timeout=2500;
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS limits(k TEXT PRIMARY KEY,until INTEGER,n INTEGER);
    CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY,email TEXT,proof TEXT,until INTEGER,tries INTEGER);
    CREATE TABLE IF NOT EXISTS people(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,person TEXT REFERENCES people,until INTEGER);
    CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY,owner TEXT REFERENCES people,title TEXT,kind TEXT,invite TEXT UNIQUE,expires INTEGER,bot TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS members(person TEXT REFERENCES people,room TEXT REFERENCES rooms,PRIMARY KEY(person,room));
    CREATE INDEX IF NOT EXISTS members_room ON members(room);
    CREATE TABLE IF NOT EXISTS messages(seq INTEGER,room TEXT REFERENCES rooms,sender TEXT,body TEXT,at INTEGER, PRIMARY KEY(room,seq));

  `)
  // In-code migration for databases created before signup records existed. Adds columns only; never rewrites rows.
  const have = new Set(db.prepare('PRAGMA table_info(people)').all().map((c) => String(c.name)))
  for (const [name, type] of [
    ['created_at', 'INTEGER'],
    ['ip', 'TEXT'],
    ['ua', 'TEXT'],
    ['blocked_at', 'INTEGER'],
  ])
    if (!have.has(name))
      try {
        db.exec('ALTER TABLE people ADD COLUMN ' + name + ' ' + type)
      } catch (e) {
        // A second process may have added it between the check and the ALTER.
        if (!/duplicate column/i.test(String(e))) throw e
      }
  const agents = agentTools?.agentStore(db)
  function limit(key: string, max: number, ms = 60000) {
    const now = Date.now()
    if (now >= sweepAt) {
      for (const table of ['limits', 'grants', 'sessions'])
        db.prepare('DELETE FROM ' + table + ' WHERE until<=?').run(now)
      sweepAt = now + 60000
    }
    const row = db
      .prepare(
        `INSERT INTO limits VALUES(?,?,1) ON CONFLICT(k) DO UPDATE SET
      n=CASE WHEN until<=? THEN 1 ELSE n+1 END, until=CASE WHEN until<=? THEN excluded.until ELSE until END
      RETURNING n`,
      )
      .get(hash(key), now + ms, now, now)
    return Number(row?.n) <= max
  }
  function transaction<T>(fn: () => T) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  function grant(email: string, id: string, code: string, challenge = '') {
    if (!address(email)) throw Error('Invalid address')
    db.prepare('INSERT INTO grants VALUES(?,?,?,?,0)').run(
      hash(id),
      address(email),
      hash(id + ':' + code + ':' + challenge),
      Date.now() + 600000,
    )
  }
  let sweepAt = 0
  let mailFailedAt = 0
  async function handle(req: Request, ip: string) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (req.method !== 'POST') return deny(405)
    if (!limit('ip:' + ip, 600)) return deny(429)
    const data = await read(req).catch(() => null)
    if (!data) return deny()
    const { action } = data
    if (action === 'info') return reply({ protocol: 'tellsquad-1', providers })
    if (action === 'email') {
      const email = address(data.email)
      if (!email) return deny()
      if (
        !limit('request:' + ip, 8, 600000) ||
        !limit('mail:' + email, 3, 900000) ||
        !limit('total', 100, 3600000)
      )
        return deny(429)
      const id = secret()
      // A blocked account or a refused domain gets the same answer as a real send, so nothing can be probed.
      if (
        db.prepare('SELECT 1 FROM people WHERE email=? AND blocked_at IS NOT NULL').get(email) ||
        (await policy.refuse?.(email).catch(() => false))
      ) {
        // Real sends wait on DNS and SMTP; pad so latency does not reveal a refusal.
        await new Promise((r) => setTimeout(r, 400 + randomInt(0, 800)))
        // While mail is failing, real sends answer 503, so a refusal must too.
        if (Date.now() - mailFailedAt < 300000) return deny(503)
        return reply({ id })
      }
      const code = randomInt(10000000, 100000000).toString()
      grant(email, id, code)
      try {
        await mail(email, code)
      } catch {
        mailFailedAt = Date.now()
        db.prepare('DELETE FROM grants WHERE id=?').run(hash(id))
        return deny(503)
      }
      mailFailedAt = 0
      return reply({ id })
    }
    if (action === 'verify' && policy.refuse) {
      // Covers every grant source (email code and social callbacks): a refused domain never gets an account.
      const peek = db.prepare('SELECT email FROM grants WHERE id=? AND until>?').get(hash(field(data.id)), Date.now())
      // Same lookup for unknown ids (dummy address) so timing does not reveal which ids were refused.
      const refused = await policy.refuse(peek ? String(peek.email) : 'nobody@example.invalid').catch(() => false)
      if (peek && refused) return deny(401)
    }
    let created: SignupInfo | undefined
    const result = transaction(() => {
      if (action === 'verify') {
        const id = field(data.id)
        const code = field(data.code)
        const row = db
          .prepare('UPDATE grants SET tries=tries+1 WHERE id=? AND until>? AND tries<5 RETURNING email,proof')
          .get(hash(id), Date.now())
        const verifier = field(data.verifier)
        if (!row || row.proof !== hash(id + ':' + code + ':' + (verifier ? hash(verifier) : '')))
          return deny(401)
        db.prepare('DELETE FROM grants WHERE id=?').run(hash(id))
        if (db.prepare('SELECT 1 FROM people WHERE email=? AND blocked_at IS NOT NULL').get(row.email))
          return deny(401)
        const now = Date.now()
        const made = db
          .prepare('INSERT OR IGNORE INTO people(id,email,created_at,ip,ua) VALUES(?,?,?,?,?)')
          .run(
            randomBytes(8).toString('hex'),
            row.email,
            now,
            ip.slice(0, 64),
            (req.headers.get('user-agent') ?? '').slice(0, 200),
          )
        if (made.changes) {
          const day = now - (now % 86400000)
          created = {
            email: String(row.email),
            ip,
            ua: (req.headers.get('user-agent') ?? '').slice(0, 200),
            country: (req.headers.get('cf-ipcountry') ?? '').slice(0, 2),
            today: Number(db.prepare('SELECT count(*) AS n FROM people WHERE created_at>=?').get(day)?.n),
          }
        }
        const person = db.prepare('SELECT id FROM people WHERE email=?').get(row.email)!
        const token = 'ts1_' + secret()
        db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(
          hash(token),
          person.id,
          Date.now() + 30 * 86400000,
        )
        return reply({ token })
      }
      const token = req.headers.get('authorization')?.match(/^Bearer ((?:ts1|tb1)_[\w-]{43})$/)?.[1]
      if (!token) return deny(401)
      const digest = hash(token)
      const bot = token.startsWith('tb1_') ? db
            .prepare(
              'SELECT id FROM rooms WHERE bot=? AND NOT EXISTS (SELECT 1 FROM people WHERE id=rooms.owner AND blocked_at IS NOT NULL)',
            )
            .get(digest)
        : null
      const user = bot
        ? 'bot'
        : db
            .prepare(
              'SELECT s.person FROM sessions s JOIN people p ON p.id=s.person WHERE s.id=? AND s.until>? AND p.blocked_at IS NULL',
            )
            .get(digest, Date.now())?.person
      if (typeof user !== 'string') return deny(401)
      if (!bot && agents && ['agents', 'addAgent', 'revokeAgent'].includes(String(action))) {
        const session = db.prepare('SELECT until FROM sessions WHERE id=?').get(digest)!
        const rooms = db
          .prepare('SELECT room FROM members WHERE person=?')
          .all(user)
          .map((row) => String(row.room))
        const dataOut = agents.manage(user, digest, data, rooms, Number(session.until))
        return dataOut ? reply(dataOut) : deny()
      }
      if (action === 'logout' && !bot) {
        agents?.disconnect(digest, user)
        db.prepare('DELETE FROM sessions WHERE id=?').run(digest)
        return reply({ ok: true })
      }
      if (!bot && action === 'list') {
        const rooms = db
          .prepare(
            `SELECT r.id,title,kind,owner,
          CASE WHEN r.kind!='bot' AND coalesce(r.expires,0)!=-1 AND
            (SELECT count(*) FROM members WHERE room=r.id) < (CASE r.kind WHEN 'direct' THEN 2 ELSE 50 END)
          THEN 1 ELSE 0 END AS inviteOpen,
          (SELECT at FROM messages WHERE room=r.id ORDER BY seq DESC LIMIT 1) AS latest,
          (SELECT substr(body,1,90) FROM messages WHERE room=r.id ORDER BY seq DESC LIMIT 1) AS preview
          FROM rooms r JOIN members m ON m.room=r.id WHERE m.person=? ORDER BY latest DESC,r.rowid DESC`,
          )
          .all(user)
        return reply({ user, rooms })
      }
      if (!bot && (action === 'create' || action === 'join')) {
        if (Number(db.prepare('SELECT count(*) AS n FROM members WHERE person=?').get(user)?.n) >= 100)
          return deny(409)
        let room: string
        let key: string | undefined
        if (action === 'create') {
          const title = field(data.title)
          const kind = field(data.kind)
          if (!title || !['direct', 'group', 'bot'].includes(kind)) return deny()
          room = secret()
          if (kind === 'bot') key = 'tb1_' + secret()
          db.prepare('INSERT INTO rooms VALUES(?,?,?,?,NULL,NULL,?)').run(
            room,
            user,
            title,
            kind,
            key ? hash(key) : null,
          )
        } else {
          const row = db
            .prepare('SELECT id,owner FROM rooms WHERE invite=? AND expires>?')
            .get(hash(field(data.invite)), Date.now())
          if (!row || row.owner === user) return deny(404)
          room = String(row.id)
          if (db.prepare('SELECT 1 FROM members WHERE person=? AND room=?').get(user, room)) return deny(409)
          db.prepare('UPDATE rooms SET invite=NULL WHERE id=?').run(room)
        }
        db.prepare('INSERT INTO members VALUES(?,?)').run(user, room)
        return reply({ room, key })
      }
      const room = String(bot?.id ?? field(data.room))
      const access =
        bot ||
        db
          .prepare(
            'SELECT owner,kind,expires,invite FROM rooms JOIN members ON rooms.id=members.room WHERE person=? AND room=?',
          )
          .get(user, room)
      if (!access) return deny(404)
      if (!bot && action === 'leave') {
        agents?.leave(user, room)
        db.prepare('DELETE FROM members WHERE room=? AND person=?').run(room, user)
        const next = db.prepare('SELECT person FROM members WHERE room=? ORDER BY rowid LIMIT 1').get(room)
        if (!next) {
          db.prepare('DELETE FROM messages WHERE room=?').run(room)
          db.prepare('DELETE FROM rooms WHERE id=?').run(room)
        } else {
          // A direct chat must never admit a replacement reader of its past messages.
          db.prepare('UPDATE rooms SET owner=?,invite=NULL,expires=? WHERE id=?').run(
            access.owner === user ? next.person : access.owner,
            access.kind === 'direct' ? -1 : null,
            room,
          )
        }
        return reply({ ok: true })
      }
      if (
        !bot &&
        action === 'invite' &&
        access.expires !== -1 &&
        access.owner === user &&
        access.kind !== 'bot'
      ) {
        const n = Number(db.prepare('SELECT count(*) AS n FROM members WHERE room=?').get(room)?.n)
        if (n >= (access.kind === 'direct' ? 2 : 50)) return deny(409)
        const invite = secret()
        db.prepare('UPDATE rooms SET invite=?,expires=? WHERE id=?').run(
          hash(invite),
          Date.now() + 86400000,
          room,
        )
        return reply({ invite })
      }
      if (!bot && action === 'rotate' && access.owner === user && access.kind === 'bot') {
        const key = 'tb1_' + secret()
        db.prepare('UPDATE rooms SET bot=? WHERE id=?').run(hash(key), room)
        return reply({ key })
      }
      if (action === 'send') {
        const body = field(data.body, 3000)
        if (!body) return deny()
        if (!send(user, room, body)) return deny(429)
        return reply({ ok: true })
      }
      if (action === 'read') {
        const before = Number.isSafeInteger(data.before) ? Number(data.before) : Number.MAX_SAFE_INTEGER
        const messages = db
          .prepare(
            'SELECT seq,sender,body,at FROM messages WHERE room=? AND seq<? ORDER BY seq DESC LIMIT 50',
          )
          .all(room, before)
          .reverse()
        const inviteOpen =
          !bot &&
          access.owner === user &&
          access.kind !== 'bot' &&
          access.expires !== -1 &&
          Number(db.prepare('SELECT count(*) AS n FROM members WHERE room=?').get(room)?.n) <
            (access.kind === 'direct' ? 2 : 50)
        return reply({
          messages,
          inviteOpen,
          inviteActive: inviteOpen && !!access.invite && Number(access.expires) > Date.now(),
        })
      }
      return deny(403)
    })
    if (created) {
      const info = created
      // The hook may be async: a throw or a rejection is the host's problem, never the sign-in's,
      // and never an unhandled rejection that would end the server.
      void Promise.resolve()
        .then(() => policy.created?.(info))
        .catch(() => {})
    }
    return result
  }
  function send(user: string, room: string, body: string) {
    if (
      !limit('send:' + user + ':' + room, 60) ||
      !limit('daily:' + (user === 'bot' ? room : user), 2000, 86400000)
    )
      return false
    db.prepare(
      'INSERT INTO messages(room,sender,body,at,seq) SELECT ?,?,?,?,coalesce(max(seq),0)+1 FROM messages WHERE room=?',
    ).run(room, user, body, Date.now(), room)
    db.prepare(
      'DELETE FROM messages WHERE room=? AND seq <= (SELECT seq FROM messages WHERE room=? ORDER BY seq DESC LIMIT 1 OFFSET 2000)',
    ).run(room, room)

    return true
  }
  async function handleMcp(req: Request, ip: string, expectedOrigin?: string) {
    if (!agentTools || !agents) return deny(404)
    if (!limit('mcp-ip:' + ip, 600)) return deny(429)
    return agentTools.mcp(
      req,
      async (key) => {
        const current = () => {
          const g = agents.lookup(key)
          return g &&
            db
              .prepare(
                'SELECT 1 FROM sessions s JOIN people p ON p.id=s.person WHERE s.id=? AND s.person=? AND s.until>? AND p.blocked_at IS NULL',
              )
              .get(g.session, g.owner, Date.now())
            ? g
            : null
        }
        const g = current()
        if (!g) return null
        if (!limit('mcp:' + g.owner, 120)) return 'limited'
        function check(chat: string) {
          if (
            !current()?.chats.includes(chat) ||
            !db.prepare('SELECT 1 FROM members WHERE room=? AND person=?').get(chat, g!.owner)
          )
            throw Error('Unavailable')
        }
        return {
          grant: g,
          access: {
            list: async () =>
              transaction(() => {
                const active = current()
                if (!active) throw Error('Revoked')
                return db
                  .prepare(
                    'SELECT id,title,kind FROM rooms JOIN members ON rooms.id=members.room WHERE person=?',
                  )
                  .all(g.owner)
                  .filter((row) => active.chats.includes(String(row.id)))
                  .map((row) => ({
                    id: String(row.id),
                    title: String(row.title),
                    kind: String(row.kind),
                    canSend: true,
                  }))
              }),
            read: async (chat, n) =>
              transaction(() => {
                check(chat)
                return db
                  .prepare(
                    'SELECT seq,CASE WHEN sender=? THEN ? WHEN sender=? THEN ? ELSE ? END AS author,body,at FROM messages WHERE room=? ORDER BY seq DESC LIMIT ?',
                  )
                  .all(g.owner, 'me', 'bot', 'bot', 'member', chat, n)
                  .reverse()
              }),
            send: async (chat, text) =>
              transaction(() => {
                check(chat)
                if (!g.write || !send(g.owner, chat, text)) throw Error('Unavailable')
                return { sent: true }
              }),
          },
        }
      },
      read,
      expectedOrigin,
    )
  }
  return { handle, handleMcp, agents, grant, limit, close: () => db.close() }
}

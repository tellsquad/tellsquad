import { createHash, randomBytes, randomInt } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

export const path = '/api/tellsquad/v1'
export const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const secret = () => randomBytes(32).toString('base64url')
export type Mailer = (address: string, code: string) => Promise<void>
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
      const code = randomInt(10000000, 100000000).toString()
      grant(email, id, code)
      try {
        await mail(email, code)
      } catch {
        db.prepare('DELETE FROM grants WHERE id=?').run(hash(id))
        return deny(503)
      }
      return reply({ id })
    }
    return transaction(() => {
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
        db.prepare('INSERT OR IGNORE INTO people VALUES(?,?)').run(randomBytes(8).toString('hex'), row.email)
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
      const bot = token.startsWith('tb1_') ? db.prepare('SELECT id FROM rooms WHERE bot=?').get(digest) : null
      const user = bot
        ? 'bot'
        : db.prepare('SELECT person FROM sessions WHERE id=? AND until>?').get(digest, Date.now())?.person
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
              .prepare('SELECT 1 FROM sessions WHERE id=? AND person=? AND until>?')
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

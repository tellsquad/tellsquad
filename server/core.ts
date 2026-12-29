import { createHash, randomBytes, randomInt } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

export const path = '/api/tellsquad/v1'
export const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const secret = () => randomBytes(32).toString('base64url')
export type Mailer = (address: string, code: string) => Promise<void>
export type SignupInfo = { email: string; ip: string; ua: string; country: string; today: number }
// Reports carry a reference, a category and a priority only: never message text or the reporter.
export type ReportInfo = { id: string; reason: string; urgent: boolean; at: number }
// Optional host hooks. refuse() is awaited before a code is sent; created() fires after a NEW account commits;
// reported() fires after a report commits. links are public http(s) pages shown in the app.
export type Policy = {
  fileStore?: typeof import('./files').fileStore
  refuse?: (email: string) => Promise<boolean>
  created?: (info: SignupInfo) => void | Promise<void>
  reported?: (info: ReportInfo) => unknown
  links?: { terms?: string; privacy?: string; rules?: string }
}
export const reasons = ['spam', 'harassment', 'sexual', 'child_safety', 'violence', 'illegal', 'other']
const urgentReasons = ['child_safety', 'violence']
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

export async function read(req: Request, maxBytes = 16384): Promise<Data | null> {
  if (!req.body || req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return null
  const reader = req.body.getReader()
  const parts = []
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.length
    if (size > maxBytes) {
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
    CREATE TABLE IF NOT EXISTS withdrawn_seq(room TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE, seq INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS messages(seq INTEGER,room TEXT REFERENCES rooms,sender TEXT,body TEXT,at INTEGER, PRIMARY KEY(room,seq));
    CREATE TABLE IF NOT EXISTS blocks(person TEXT REFERENCES people,blocked TEXT REFERENCES people,at INTEGER,PRIMARY KEY(person,blocked));
    CREATE INDEX IF NOT EXISTS blocks_blocked ON blocks(blocked);
    CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY,reporter TEXT,reported TEXT,room TEXT,seq INTEGER,reason TEXT,note TEXT,
      body TEXT,sent_at INTEGER,at INTEGER,status TEXT NOT NULL DEFAULT 'open',outcome TEXT,closed_at INTEGER,notified_at INTEGER);
    CREATE INDEX IF NOT EXISTS reports_reporter ON reports(reporter,at);
  `)
  // In-code migration for databases created before signup records existed. Adds columns only; never rewrites rows.
  const have = new Set(db.prepare('PRAGMA table_info(people)').all().map((c) => String(c.name)))
  for (const [name, type] of [
    ['created_at', 'INTEGER'],
    ['ip', 'TEXT'],
    ['ua', 'TEXT'],
    ['blocked_at', 'INTEGER'],
    ['terms_version', 'TEXT'],
    ['terms_at', 'INTEGER'],
  ])
    if (!have.has(name))
      try {
        db.exec('ALTER TABLE people ADD COLUMN ' + name + ' ' + type)
      } catch (e) {
        // A second process may have added it between the check and the ALTER.
        if (!/duplicate column/i.test(String(e))) throw e
      }
  const agents = agentTools?.agentStore(db)
  const files = agents && policy.fileStore?.(db)
  let uploads = 0
  const links: Record<string, string> = {}
  for (const [name, value] of Object.entries(policy.links ?? {}))
    if (['terms', 'privacy', 'rules'].includes(name) && typeof value === 'string' && /^https?:\/\//i.test(value))
      try {
        links[name] = new URL(value).href
      } catch {}
  // Either direction: a block ends all one-to-one contact.
  const blockedEither = (a: string, b: string) =>
    !!db.prepare('SELECT 1 FROM blocks WHERE (person=? AND blocked=?) OR (person=? AND blocked=?)').get(a, b, b, a)
  // A direct chat becomes read-only for both members once either blocked the other.
  const isDirect = (id: string) => !!db.prepare("SELECT 1 FROM rooms WHERE id=? AND kind='direct'").get(id)
  const directBlocked = (room: string) =>
    !!db
      .prepare(
        `SELECT 1 FROM rooms r JOIN members a ON a.room=r.id JOIN members b ON b.room=r.id AND b.person!=a.person
        JOIN blocks k ON k.person=a.person AND k.blocked=b.person WHERE r.id=? AND r.kind='direct' LIMIT 1`,
      )
      .get(room)
  // Only someone the user has met here: a current member of a shared room, or a sender in one.
  const related = (user: string, person: string) =>
    !!db
      .prepare(
        `SELECT 1 FROM members WHERE person=? AND room IN (SELECT room FROM members WHERE person=?)
        UNION ALL SELECT 1 FROM messages WHERE sender=? AND room IN (SELECT room FROM members WHERE person=?) LIMIT 1`,
      )
      .get(person, user, person, user)
  function block(user: string, person: string) {
    if (db.prepare('SELECT 1 FROM blocks WHERE person=? AND blocked=?').get(user, person)) return true
    if (!person || person === user || person === 'bot' || !related(user, person)) return false
    if (Number(db.prepare('SELECT count(*) AS n FROM blocks WHERE person=?').get(user)?.n) >= 1000) return false
    db.prepare('INSERT INTO blocks VALUES(?,?,?)').run(user, person, Date.now())
    return true
  }
  function limit(key: string, max: number, ms = 60000) {
    const now = Date.now()
    if (now >= sweepAt) {
      for (const table of ['limits', 'grants', 'sessions'])
        db.prepare('DELETE FROM ' + table + ' WHERE until<=?').run(now)
      // Closed reports are kept 180 days; open ones stay until an operator closes them.
      db.prepare("DELETE FROM reports WHERE status='closed' AND closed_at<=?").run(now - 180 * 86400000)
      files?.sweep(now)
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
    if (action === 'info') return reply({ protocol: 'tellsquad-1', providers, moderation: 1, ...links })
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
    let reported: ReportInfo | undefined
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
        if (action === 'addAgent' && data.files !== undefined) {
          const targets = data.sendChats ?? data.chats
          if (!files || data.files !== true || data.write !== true || data.allBots !== undefined ||
              !Array.isArray(targets) || !targets.some((id) => rooms.includes(id) && files.direct(id))) return deny()
        }
        const dataOut = agents.manage(user, digest, data, rooms, Number(session.until), rooms,
          data.withdraw === true ? rooms.filter(isDirect) : [])
        if (files && dataOut) {
          if (typeof dataOut.id === 'string' && data.files === true) files.grant(dataOut.id)
          if (dataOut.agents) return reply({
            ...dataOut, supportsFiles: true, fileChats: rooms.filter(files.direct),
            agents: dataOut.agents.map((agent) => {
              if (!agent.write || !files.granted(String(agent.id))) return agent
              const writable = 'sendChats' in agent && agent.sendChats ? agent.sendChats : agent.chats
              return writable.some(files.direct) ? { ...agent, files: true } : agent
            }),
          })
        }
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
        const terms = db.prepare('SELECT terms_version FROM people WHERE id=?').get(user)?.terms_version
        return reply({ user, rooms, termsVersion: terms ?? null })
      }
      if (!bot && action === 'terms') {
        // A rules version is the date it took effect, e.g. 2026-12-26.
        const version = field(data.version, 32)
        if (!version || !/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(version)) return deny()
        db.prepare('UPDATE people SET terms_version=?,terms_at=? WHERE id=?').run(version, Date.now(), user)
        return reply({ ok: true })
      }
      if (!bot && action === 'blocks') {
        const blocked = db.prepare('SELECT blocked AS person,at FROM blocks WHERE person=? ORDER BY at DESC').all(user)
        return reply({ blocked })
      }
      if (!bot && action === 'block') {
        if (!limit('block:' + user, 60, 3600000) || !block(user, field(data.person))) return deny()
        return reply({ ok: true })
      }
      if (!bot && action === 'unblock') {
        const person = field(data.person)
        if (!person) return deny()
        db.prepare('DELETE FROM blocks WHERE person=? AND blocked=?').run(user, person)
        return reply({ ok: true })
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
          if (!row || row.owner === user || blockedEither(String(row.owner), user)) return deny(404)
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
      if (!bot && files && action === 'download' && access.kind === 'direct' && Number.isSafeInteger(data.seq)) {
        if (!limit('download:' + user, 30)) return deny(429)
        const contentBase64 = files.download(room, Number(data.seq))
        return contentBase64 ? reply({ contentBase64 }) : deny(404)
      }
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
        const sent = send(user, room, body)
        if (sent === 'blocked') return deny(403)
        if (!sent) return deny(429)
        return reply({ ok: true })
      }
      if (!bot && action === 'report') {
        const reason = field(data.reason, 32)
        const note = data.note == null ? '' : field(data.note, 500)
        if (
          !reasons.includes(reason) ||
          (data.note != null && !note && String(data.note).trim()) ||
          (data.block != null && typeof data.block !== 'boolean')
        )
          return deny()
        // The author always comes from the stored message, never from the client.
        let target: { person: string; seq: number | null; body: unknown; at: unknown }
        if (data.seq != null) {
          if (!Number.isSafeInteger(data.seq)) return deny()
          const message = db
            .prepare('SELECT sender,body,at FROM messages WHERE room=? AND seq=?')
            .get(room, Number(data.seq))
          if (
            !message ||
            message.sender === 'bot' ||
            message.sender === user ||
            (data.person != null && field(data.person) !== message.sender)
          )
            return deny()
          target = { person: String(message.sender), seq: Number(data.seq), body: message.body, at: message.at }
        } else {
          const person = field(data.person)
          if (
            !person ||
            person === user ||
            person === 'bot' ||
            !db
              .prepare(
                'SELECT 1 FROM members WHERE room=? AND person=? UNION ALL SELECT 1 FROM messages WHERE room=? AND sender=? LIMIT 1',
              )
              .get(room, person, room, person)
          )
            return deny()
          target = { person, seq: null, body: null, at: null }
        }
        const now = Date.now()
        // The same report again within a day (a message in its own room, a person in any room,
        // for the same reason) is not a new one. A new reason is: an escalation must be seen.
        const repeat =
          target.seq == null
            ? db
                .prepare('SELECT 1 FROM reports WHERE reporter=? AND reported=? AND seq IS NULL AND reason=? AND at>?')
                .get(user, target.person, reason, now - 86400000)
            : db
                .prepare('SELECT 1 FROM reports WHERE reporter=? AND reported=? AND room=? AND seq=? AND reason=? AND at>?')
                .get(user, target.person, room, target.seq, reason, now - 86400000)
        if (!repeat) {
          if (
            !limit('report:' + user, 10, 3600000) ||
            !limit('report-day:' + user, 30, 86400000) ||
            // Urgent reasons have their own server-wide budget, so a flood of routine reports
            // cannot use up the day's capacity for child-safety and violence reports.
            !limit(urgentReasons.includes(reason) ? 'report-total-urgent' : 'report-total', 500, 86400000)
          )
            return deny(429)
          const id = randomBytes(8).toString('hex')
          db.prepare(
            'INSERT INTO reports(id,reporter,reported,room,seq,reason,note,body,sent_at,at) VALUES(?,?,?,?,?,?,?,?,?,?)',
          ).run(
            id,
            user,
            target.person,
            room,
            target.seq,
            reason,
            note || null,
            target.body as string | null,
            target.at as number | null,
            now,
          )
          reported = { id, reason, urgent: urgentReasons.includes(reason), at: now }
        }
        // blocked: false when the block could not be made (the block list is full, say).
        if (data.block) return reply({ ok: true, blocked: block(user, target.person) })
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
        if (!bot && access.kind === 'direct') files?.describe(room, messages)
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
          members: db
            .prepare('SELECT person FROM members WHERE room=? ORDER BY rowid')
            .all(room)
            .map((row) => String(row.person)),
          canSend: !directBlocked(room),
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
    if (reported && policy.reported) {
      const info = reported
      const hook = policy.reported
      // Never fails the request or the process; notified_at records a delivered alert.
      void Promise.resolve()
        .then(() => hook({ ...info }))
        .then(() => db.prepare('UPDATE reports SET notified_at=? WHERE id=?').run(Date.now(), info.id))
        .catch(() => {})
    }
    return result
  }
  // Returns 'blocked' without storing anything when a direct chat is read-only.
  function send(user: string, room: string, body: string): boolean | 'blocked' {
    if (directBlocked(room)) return 'blocked'
    if (
      !limit('send:' + user + ':' + room, 60) ||
      !limit('daily:' + (user === 'bot' ? room : user), 2000, 86400000)
    )
      return false
    db.prepare(
      // Never recycle a withdrawn ID, even if the room is now empty.
      `INSERT INTO messages(room,sender,body,at,seq) SELECT ?,?,?,?,
       max(coalesce(max(seq),0),coalesce((SELECT seq FROM withdrawn_seq WHERE room=?),0))+1 FROM messages WHERE room=?`,
    ).run(room, user, body, Date.now(), room, room)
    db.prepare(
      'DELETE FROM messages WHERE room=? AND seq <= (SELECT seq FROM messages WHERE room=? ORDER BY seq DESC LIMIT 1 OFFSET 2000)',
    ).run(room, room)

    return true
  }
  async function handleMcp(req: Request, ip: string, expectedOrigin?: string) {
    if (!agentTools || !agents) return deny(404)
    if (!limit('mcp-ip:' + ip, 600)) return deny(429)
    let allowUpload = false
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
        const owner = g.owner
        const enabled = files && g.write && !g.allBots && files.allowed(hash(key)) &&
          (g.sendChats ?? g.chats).some(files.direct) ? files : undefined
        allowUpload = !!enabled
        function ownedBot(row: Record<string, unknown>) {
          return row.kind === 'bot' && row.owner === owner
        }
        function check(chat: string) {
          const active = current()
          const row = db
            .prepare(
              'SELECT owner,kind FROM rooms JOIN members ON rooms.id=members.room WHERE room=? AND person=?',
            )
            .get(chat, owner)
          if (!active || !row || !(active.allBots ? ownedBot(row) : active.chats.includes(chat)))
            throw Error('Unavailable')
        }
        return {
          grant: g,
          access: {
            bots:
              g.allBots && g.write
                ? {
                    create: async (title) =>
                      transaction(() => {
                        if (
                          !current()?.allBots ||
                          Number(
                            db.prepare('SELECT count(*) AS n FROM members WHERE person=?').get(owner)?.n,
                          ) >= 100
                        )
                          throw Error('Unavailable')
                        const id = secret()
                        // The owner may issue a standalone bot key later via Rotate.
                        db.prepare("INSERT INTO rooms(id,owner,title,kind) VALUES(?,?,?,'bot')").run(
                          id,
                          owner,
                          title,
                        )
                        db.prepare('INSERT INTO members VALUES(?,?)').run(owner, id)
                        return { id, title, kind: 'bot', canSend: true }
                      }),
                    rename: async (chat, name) =>
                      transaction(() => {
                        check(chat)
                        db.prepare('UPDATE rooms SET title=? WHERE id=?').run(name, chat)
                        return { id: chat, title: name }
                      }),
                    post: async (chat, text) =>
                      transaction(() => {
                        check(chat)
                        if (send('bot', chat, text) !== true) throw Error('Unavailable')
                        return { sent: true }
                      }),
                  }
                : undefined,
            list: async () =>
              transaction(() => {
                const active = current()
                if (!active) throw Error('Revoked')
                return db
                  .prepare(
                    'SELECT id,title,kind,owner FROM rooms JOIN members ON rooms.id=members.room WHERE person=?',
                  )
                  .all(g.owner)
                  .filter((row) => (active.allBots ? ownedBot(row) : active.chats.includes(String(row.id))))
                  .map((row) => ({
                    id: String(row.id),
                    title: String(row.title),
                    kind: String(row.kind),
                    canSend: !directBlocked(String(row.id)),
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
            withdraw: g.withdraw && !g.allBots ? async (chat, messageId) =>
              transaction(() => {
                check(chat)
                const active = current()
                const seq = Number(messageId)
                if (!active?.withdraw || active.allBots || !agentTools.canSendTo(active, chat) ||
                    !isDirect(chat) || directBlocked(chat) || !Number.isSafeInteger(seq) ||
                    seq <= 0 || String(seq) !== messageId) throw Error('Unavailable')
                // The attachment, if any, is removed by its cascading foreign key.
                const gone = db.prepare('DELETE FROM messages WHERE room=? AND seq=? AND sender=?').run(chat, seq, owner)
                if (!gone.changes) throw Error('Unavailable')
                db.prepare(`INSERT INTO withdrawn_seq(room,seq) VALUES(?,?)
                  ON CONFLICT(room) DO UPDATE SET seq=max(seq,excluded.seq)`).run(chat, seq)
                return { withdrawn: true, messageId }
              }) : undefined,
            sendFile: enabled ? async (chat, file) =>
              transaction(() => {
                check(chat)
                const active = current()
                if (!active || active.allBots || !agentTools.canSendTo(active, chat) || !enabled.allowed(hash(key)))
                  throw Error('Unavailable')
                return enabled.save(owner, chat, file, (text) => send(owner, chat, text) === true)
              }) : undefined,
            send: async (chat, text) =>
              transaction(() => {
                check(chat)
                if (!g.write || send(g.owner, chat, text) !== true) throw Error('Unavailable')
                return { sent: true }
              }),
          },
        }
      },
      async (request) => {
        if (!allowUpload) return read(request)
        if (uploads >= 2) return null
        uploads++
        try {
          return await read(request, 14 * 1024 * 1024)
        } finally {
          uploads--
        }
      },
      expectedOrigin,
    )
  }
  return { handle, handleMcp, agents, grant, limit, close: () => db.close() }
}

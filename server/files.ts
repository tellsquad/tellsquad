import type { DatabaseSync } from 'node:sqlite'
import type { FileInput } from './mcp'

const MiB = 1024 * 1024
const lifetime = 7 * 86400000

// Only the standalone operator can enable this store. Use the inbox's transaction
// for both the message and its bytes, and never turn a filename into a server path.
export function fileStore(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_file_scope (
      agent TEXT PRIMARY KEY REFERENCES agent_access(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS attachments (
      room TEXT NOT NULL, seq INTEGER NOT NULL, sender TEXT NOT NULL,
      name TEXT NOT NULL, bytes BLOB NOT NULL, expires INTEGER NOT NULL,
      PRIMARY KEY(room,seq), FOREIGN KEY(room,seq) REFERENCES messages(room,seq) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS attachment_expiry ON attachments(expires);
  `)
  function allowed(digest: string) {
    return !!db.prepare('SELECT 1 FROM agent_file_scope JOIN agent_access ON agent=id WHERE digest=?').get(digest)
  }
  function direct(room: string) {
    return !!db.prepare(`SELECT 1 FROM rooms WHERE id=? AND kind='direct'
      AND (SELECT count(*) FROM members WHERE room=rooms.id)=2`).get(room)
  }
  function save(sender: string, room: string, file: FileInput, send: (body: string) => boolean) {
    const { filename, contentBase64, caption } = file
    if (!direct(room)) throw Error('File sending is only supported for approved direct chats.')
    if (/^(?:\.env(?:$|[.\s_(-])|private\.|(?:id_rsa|id_dsa|id_ecdsa|id_ed25519|identity)$)|\.(?:key|pem|p12|pfx|jks|keystore|ppk|asc)$/i.test(filename))
      throw Error('Credential files cannot be sent.')
    if (/[\u0080-\u009f\u202a-\u202e\u2066-\u2069]/.test(filename)) throw Error('Invalid filename')
    const bytes = Buffer.from(contentBase64, 'base64')
    if (!bytes.length || bytes.toString('base64') !== contentBase64)
      throw Error('File is empty or invalid base64.')
    if (bytes.length > 10 * MiB) throw Error('File must be under 10 MB.')
    const usage = db.prepare(`SELECT total(length(bytes)) AS used,
      total(length(bytes)) FILTER (WHERE sender=?) AS mine, count(*) AS n FROM attachments`).get(sender)!
    if (Number(usage.used) + bytes.length > 512 * MiB || Number(usage.mine) + bytes.length > 50 * MiB ||
        Number(usage.n) >= 10000) throw Error('Attachment storage is full.')
    if (!send(caption || '📎 ' + filename)) throw Error('Unavailable')
    const seq = Number(db.prepare('SELECT max(seq) AS seq FROM messages WHERE room=?').get(room)!.seq)
    db.prepare('INSERT INTO attachments VALUES(?,?,?,?,?,?)').run(
      room, seq, sender, filename, bytes, Date.now() + lifetime,
    )
    return { sent: true, seq, filename, size: bytes.length }
  }
  return {
    allowed, direct, save,
    grant: (id: string) => db.prepare('INSERT INTO agent_file_scope VALUES(?)').run(id),
    granted: (id: string) => !!db.prepare('SELECT 1 FROM agent_file_scope WHERE agent=?').get(id),
    sweep: (now: number) => db.prepare('DELETE FROM attachments WHERE expires<=?').run(now),
    describe(room: string, messages: Record<string, unknown>[]) {
      const info = db.prepare('SELECT name,length(bytes) AS size FROM attachments WHERE room=? AND seq=? AND expires>?')
      for (const message of messages) {
        const file = info.get(room, Number(message.seq), Date.now())
        if (file) message.file = file
      }
    },
    download(room: string, seq: number) {
      const row = db.prepare('SELECT bytes FROM attachments WHERE room=? AND seq=? AND expires>?').get(room, seq, Date.now())
      return row?.bytes instanceof Uint8Array ? Buffer.from(row.bytes).toString('base64') : null
    },
  }
}

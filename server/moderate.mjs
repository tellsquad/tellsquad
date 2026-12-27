// Moderation for self-hosters. Reports stay in this server's own database.
// Usage: DATABASE=/abs/path.sqlite node moderate.mjs list [--all] | show <id> | close <id> <outcome>
//        | suspend <personId> | unsuspend <personId>
// Start the server once on DATABASE first: it creates the tables this tool reads.
import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const usage =
  'Usage: DATABASE=/absolute/path.sqlite node moderate.mjs list [--all] | show <id> | close <id> <outcome> | suspend <personId> | unsuspend <personId>'
function stop(message, code = 1) {
  console.error(message)
  process.exit(code)
}
const { DATABASE } = process.env
const [command, id, ...rest] = process.argv.slice(2)
if (!DATABASE || !isAbsolute(DATABASE)) stop(usage, 2)
if (!existsSync(DATABASE)) stop('No database at DATABASE. Start the server once first.')
const db = new DatabaseSync(DATABASE)
db.exec('PRAGMA busy_timeout=2500; PRAGMA foreign_keys=ON;')
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='reports'").get())
  stop('This database has no reports table. Start the current server once first.')

// Reported text is untrusted: strip terminal control characters before printing.
const clean = (value) =>
  String(value ?? '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '?')
// Untrusted text, one '| ' per line, so it cannot pass itself off as the report's own fields.
const fenced = (value) =>
  String(value ?? '')
    .split('\n')
    .map((line) => '| ' + clean(line.replace(/\t/g, '  ')))
    .join('\n')
const time = (value) => (value == null ? '-' : new Date(Number(value)).toISOString())
const person = (pid) => {
  const row = db.prepare('SELECT email,blocked_at FROM people WHERE id=?').get(pid)
  return clean(pid) + (row ? ' <' + clean(row.email) + '>' + (row.blocked_at ? ' [suspended]' : '') : '')
}

if (command === 'list' && (id === undefined || id === '--all') && !rest.length) {
  const rows = db
    .prepare(
      'SELECT id,at,status,reason,reported,seq,notified_at FROM reports' +
        (id ? '' : " WHERE status='open'") +
        ' ORDER BY at DESC',
    )
    .all()
  if (!rows.length) console.log(id ? 'No reports.' : 'No open reports.')
  for (const r of rows)
    console.log(
      [
        clean(r.id),
        time(r.at),
        clean(r.status),
        clean(r.reason).padEnd(12),
        r.seq == null ? 'person ' : 'message',
        'reported=' + clean(r.reported),
        r.notified_at ? 'notified' : '',
      ].join('  '),
    )
} else if (command === 'show' && id && !rest.length) {
  const r = db.prepare('SELECT * FROM reports WHERE id=?').get(id)
  if (!r) stop('No report ' + clean(id))
  console.log(
    [
      'Report    ' + clean(r.id),
      'Status    ' + clean(r.status) + (r.closed_at ? ' at ' + time(r.closed_at) : ''),
      'Reason    ' + clean(r.reason),
      'Filed     ' + time(r.at),
      'Notified  ' + time(r.notified_at),
      'Reporter  ' + person(r.reporter),
      'Reported  ' + person(r.reported),
      'Room      ' + clean(r.room),
      'Message   ' + (r.seq == null ? '-' : '#' + r.seq + ' sent ' + time(r.sent_at)),
      'Note      ' + (r.note ? '\n' + fenced(r.note) : '-'),
      'Outcome   ' + clean(r.outcome || '-'),
      '',
      r.body == null ? '(person report, no message)' : 'Reported message (each line starts with |):\n' + fenced(r.body),
    ].join('\n'),
  )
} else if (command === 'close' && id && rest.join(' ').trim()) {
  const outcome = rest.join(' ').trim().slice(0, 500)
  const done = db
    .prepare("UPDATE reports SET status='closed',outcome=?,closed_at=? WHERE id=? AND status='open'")
    .run(outcome, Date.now(), id)
  if (!done.changes) stop('No open report ' + clean(id))
  console.log('Closed ' + clean(id) + '. It is deleted 180 days from now.')
} else if ((command === 'suspend' || command === 'unsuspend') && id && !rest.length) {
  if (!db.prepare('SELECT 1 FROM people WHERE id=?').get(id)) stop('No person ' + clean(id))
  db.exec('BEGIN IMMEDIATE')
  try {
    if (command === 'suspend') {
      // Blocks sign-in, ends every session (and so every agent connection) and disables owned bot keys.
      db.prepare('UPDATE people SET blocked_at=coalesce(blocked_at,?) WHERE id=?').run(Date.now(), id)
      db.prepare('DELETE FROM sessions WHERE person=?').run(id)
    } else db.prepare('UPDATE people SET blocked_at=NULL WHERE id=?').run(id)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  console.log((command === 'suspend' ? 'Suspended ' : 'Unsuspended ') + person(id))
} else stop(usage, 2)
db.close()

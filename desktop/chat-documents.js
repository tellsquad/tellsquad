// Open a document with its default Mac app. Only the trusted renderer downloads bytes.
// A per-session, per-message folder keeps two reports with the same name independent.
const fs = require('node:fs/promises')
const path = require('node:path')
const { createWriteStream } = require('node:fs')
const { pipeline } = require('node:stream/promises')
const { createHash, randomUUID } = require('node:crypto')
const { execFile } = require('node:child_process')
const API_ORIGIN = new URL(require('./package.json').apiOrigin).origin
const { promisify } = require('node:util')

const mark = promisify(execFile)
const maxBytes = 64 * 1024 * 1024
const documentType = /\.(xlsx?|csv|tsv|ods|docx?|odt|pptx?|odp|pdf|txt|rtf|md|json|png|jpe?g|webp|gif|mp[34]|m4[av]|wav|mov)$/i

function fitFilename(filename) {
  // The server can accept names whose UTF-8 encoding is too long for a local filename.
  if (Buffer.byteLength(filename) <= 255) return filename
  const extension = path.extname(filename)
  let remaining = 255 - Buffer.byteLength(extension)
  let length = 0
  for (const character of filename) {
    remaining -= Buffer.byteLength(character)
    if (remaining < 0) break
    length += character.length
  }
  return filename.slice(0, length) + extension
}

function documentOpener(root, openPath, fetchFile, validSession, accountFor) {
  return async function openDocument(sessionToken, identity, name, source) {
    if (!sessionToken || typeof identity !== 'string' || !identity.length || identity.length > 8192) throw Error('Invalid document')
    if (typeof name !== 'string' || !documentType.test(name)) return 'unsupported'
    const filename = name.normalize('NFC').replace(/[/\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/^\.+/, '_')
    const account = await accountFor(sessionToken)
    const id = createHash('sha256').update(JSON.stringify([account, identity, filename])).digest('hex')
    const dir = path.join(root, id)
    const target = path.join(dir, fitFilename(filename))
    const stat = await fs.lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error })
    if (!stat) {
      if (source === undefined) return 'missing'
      await fs.mkdir(dir, { recursive: true, mode: 0o700 })
      const tmp = path.join(dir, '.' + randomUUID())
      try {
        if (typeof source === 'string') {
          const url = new URL(source)
          // Only stream the site's document endpoints. Outside hosts never see the sign-in.
          if (url.origin !== API_ORIGIN || url.username || url.password ||
              !(/^\/d\/[A-Za-z0-9_-]+$/.test(url.pathname) || /^\/api\/(?:.*\/(?:attachments|files)\/[^/]+|mobile\/alert-files\/[^/]+|mobile\/groups\/[0-9a-f-]+\/todo-files\/[^/]+)$/.test(url.pathname))) {
            return 'unsupported'
          }
          const response = await fetchFile(url.href, {
            headers: url.pathname.startsWith('/api/') ? { Authorization: 'Bearer ' + sessionToken } : {},
            credentials: 'omit', redirect: 'error',
          })
          if (!response.ok || !response.body) throw Error('Download failed')
          await pipeline(response.body, createWriteStream(tmp, { flags: 'wx', mode: 0o600 }))
        } else {
          if (!(source instanceof Uint8Array) || source.length > maxBytes) throw Error('Invalid file')
          await fs.writeFile(tmp, source, { flag: 'wx', mode: 0o600 })
        }
        if (!validSession(sessionToken)) throw Error('Sign-in changed')
        // Files opened through Launch Services should retain macOS download provenance.
        await mark('/usr/bin/xattr', ['-w', 'com.apple.quarantine', '0081;' + Math.floor(Date.now() / 1000).toString(16) + ';Tellsquad;' + randomUUID(), tmp])
        await fs.link(tmp, target).catch(error => { if (error.code !== 'EEXIST') throw error })
      } finally {
        await fs.rm(tmp, { force: true })
      }
    } else if (!stat.isFile()) {
      throw Error('Invalid local document')
    }
    if (!validSession(sessionToken)) throw Error('Sign-in changed')
    const error = await openPath(target)
    if (error) throw Error('Could not open document')
    return 'opened'
  }
}

module.exports = { documentOpener }

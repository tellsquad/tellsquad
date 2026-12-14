// Updates for Bot Inbox for Mac. The phone's over-the-air updates cannot reach this app (its
// screens are copied in at build time), so it updates as a whole: the server names the newest
// Mac build, this downloads it, checks it, and swaps it in for the running copy when the app
// restarts or quits. A copy launched from the disk image, or from a folder this user cannot
// write to, is left alone; it is updated by hand as before.
const { app, net } = require('electron')
const crypto = require('crypto')
const fs = require('fs')
// Electron's fs treats every *.asar as a folder, so fs.rmSync on a staged app throws ENOTDIR at
// Contents/Resources/app.asar after deleting everything else. That left a 7.3 MB remnant which
// made start() throw on every launch, so the app never checked for updates again (0.7.39 stuck,
// 2026-12-09). original-fs is the plain Node fs, which sees app.asar as the file it is.
const ofs = require('original-fs')
const path = require('path')
const { Readable } = require('stream')
const { pipeline } = require('stream/promises')
const { execFile, spawn } = require('child_process')

/**
 * Bot Inbox was renamed Tellsquad on 2026-11-22 with a new bundle id, so it is published under
 * its own key (`tellsquadMac`). The last Bot Inbox release (0.5.28) reads that key too and
 * installs Tellsquad.app in its own place: the move from one app to the other. Tellsquad then
 * takes over the old data folder (the sign-in) on its first start (main.js).
 */
const TELLSQUAD = { bundleId: 'com.tellsquad.desktop', app: 'Tellsquad.app' }
const BOT_INBOX = { bundleId: 'com.openclawlaunch.botinbox.desktop', app: 'Bot Inbox.app' }
/** This app. The packaged package.json keeps productName but not electron-builder's `build` block. */
const OWN = require('./package.json').productName === 'Tellsquad' ? TELLSQUAD : BOT_INBOX
// Every half hour: a Mac app stays open for days, and at 6 hours an update could wait most of a
// day (one Mac skipped two releases). A check is one small request; a staged update ends them.
const CHECK_EVERY_MS = 30 * 60_000
const FIRST_CHECK_MS = 20_000

/**
 * Where updates come from. A test profile (BOT_INBOX_USER_DATA) may point it at a local
 * server; an everyday copy only ever asks openclawlaunch.com.
 */
const ORIGIN =
  process.env.BOT_INBOX_USER_DATA && process.env.BOT_INBOX_UPDATE_ORIGIN ? process.env.BOT_INBOX_UPDATE_ORIGIN : 'https://openclawlaunch.com'

const OFFICIAL_BUILD = new URL(require('./package.json').apiOrigin).origin === 'https://openclawlaunch.com'

/** { version, app, target } once a checked update is waiting in the staging folder. */
let ready = null
let running = null
let installing = false
const listeners = new Set()

const stagingDir = () => path.join(app.getPath('userData'), 'update')

function isNewer(latest, current) {
  const parse = (v) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null)
  const a = parse(latest)
  const b = parse(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

/** The running app's own bundle, e.g. /Applications/Tellsquad.app. */
function currentBundle() {
  const m = process.execPath.match(/^(.*\.app)\/Contents\/MacOS\/[^/]+$/)
  return m ? m[1] : null
}

/** Only a copy installed where this user can replace it, never one running from the disk image. */
function replaceable(bundle) {
  if (!bundle || bundle.startsWith('/Volumes/') || path.basename(bundle) !== OWN.app) return false
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK)
    fs.accessSync(bundle, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

const run = (cmd, args) =>
  new Promise((resolve, reject) => execFile(cmd, args, { maxBuffer: 1 << 20 }, (err, out) => (err ? reject(err) : resolve(String(out).trim()))))

const plistValue = (plist, key) => run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])

/**
 * The zip into `zip`. A server restart cuts a download in progress, and on a slow line that
 * can happen more than once, so a cut resumes from
 * the bytes already on disk (`Range`, guarded by `If-Range` on the checksum: a newer
 * release in between sends the whole new file instead).
 */
/** Deletes a staging folder, staged app.asar included (see ofs above). */
function removeStaging(dir) {
  ofs.rmSync(dir, { recursive: true, force: true })
}

async function download(url, zip, sha256) {
  let have = 0
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 15_000))
    const headers = have ? { Range: `bytes=${have}-`, 'If-Range': `"${sha256}"` } : {}
    let res
    try {
      res = await net.fetch(url, { cache: 'no-store', headers })
    } catch {
      continue
    }
    let total
    if (res.status === 200) {
      have = 0
      total = Number(res.headers.get('content-length'))
    } else if (res.status === 206) {
      const m = /^bytes (\d+)-\d+\/(\d+)$/.exec(res.headers.get('content-range') || '')
      if (!m || Number(m[1]) !== have) {
        have = 0
        continue
      }
      total = Number(m[2])
    } else if (res.status === 429 || res.status >= 500) {
      continue
    } else {
      throw new Error(`download ${res.status}`)
    }
    if (!res.body) continue
    try {
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(zip, { flags: have ? 'a' : 'w' }))
    } catch {
      // Cut short: what reached the disk is kept, and the next attempt asks for the rest.
    }
    have = fs.existsSync(zip) ? fs.statSync(zip).size : 0
    if (total > 0 && have === total) return
    if (total > 0 && have > total) have = 0
  }
  throw new Error('download')
}

function fileSha256(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    fs.createReadStream(file)
      .on('data', (c) => hash.update(c))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')))
  })
}

/** 'ready' (with the version), 'none' (nothing newer, or this copy cannot update itself), or 'error'. */
function check() {
  if (ready) return Promise.resolve({ status: 'ready', version: ready.version })
  if (!running) running = fetchUpdate().finally(() => (running = null))
  return running
}

async function fetchUpdate() {
  const dir = stagingDir()
  try {
    // Only the official app replaces itself: a build for another server never installs ours.
    if (!app.isPackaged || !OFFICIAL_BUILD || !replaceable(currentBundle())) return { status: 'none' }
    const res = await net.fetch(`${ORIGIN}/api/mobile/app-release`, { cache: 'no-store' })
    if (!res.ok) return { status: 'error' }
    const body = await res.json()
    // Tellsquad's own builds; an old Bot Inbox copy also takes the Bot Inbox ones until Tellsquad is out.
    const target = body.tellsquadMac ? TELLSQUAD : OWN.bundleId === TELLSQUAD.bundleId ? null : OWN
    const mac = target === TELLSQUAD ? body.tellsquadMac : target ? body.mac : null
    if (!mac) return { status: 'none' }
    const { version, url, sha256 } = mac
    if (typeof version !== 'string' || typeof url !== 'string' || !url.startsWith('/api/mobile/') || !/^[0-9a-f]{64}$/.test(sha256 ?? '')) {
      return { status: 'error' }
    }
    if (!isNewer(version, app.getVersion())) return { status: 'none' }
    // The move: never over a Tellsquad already installed beside this app (it updates itself).
    if (target !== OWN && fs.existsSync(path.join(path.dirname(currentBundle()), target.app))) return { status: 'none' }

    removeStaging(dir)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const zip = path.join(dir, 'update.zip')
    await download(`${ORIGIN}${url}`, zip, sha256)
    if ((await fileSha256(zip)) !== sha256) throw new Error('checksum')

    // ditto keeps the bundle's links and signature intact, which a plain unzip does not.
    const unpacked = path.join(dir, 'new')
    await run('/usr/bin/ditto', ['-x', '-k', zip, unpacked])
    ofs.rmSync(zip, { force: true })
    const staged = path.join(unpacked, target.app)
    const plist = path.join(staged, 'Contents', 'Info.plist')
    if ((await plistValue(plist, 'CFBundleIdentifier')) !== target.bundleId) throw new Error('bundle id')
    if ((await plistValue(plist, 'CFBundleShortVersionString')) !== version) throw new Error('version')
    await run('/usr/bin/codesign', ['--verify', '--deep', staged])

    ready = { version, app: staged, target }
    for (const fn of listeners) fn(version)
    return { status: 'ready', version }
  } catch {
    try { removeStaging(dir) } catch { /* the next check clears it */ }
    return { status: 'error' }
  }
}

/**
 * Swap the waiting update in once this app has exited (a running bundle should not be
 * replaced under itself), then open it again when `relaunch`. The new copy is first copied
 * beside the installed one, so the swap itself is two renames in one folder: it cannot leave
 * a half-moved app, and whatever fails, a working copy stays at the app's own path. If the
 * app has not exited after a minute, nothing is touched.
 *
 * The move to Tellsquad puts Tellsquad.app in the same folder and only then removes this
 * Bot Inbox.app; if Tellsquad cannot be put there, Bot Inbox stays.
 */
function installOnExit(relaunch) {
  const bundle = currentBundle()
  if (!ready || installing || !replaceable(bundle) || !fs.existsSync(ready.app)) return false
  installing = true
  const script = [
    'pid="$1"; old="$2"; src="$3"; again="$4"; dest="$5"',
    'dir=$(dirname "$old"); base=$(basename "$dest" .app); next="$dir/.$base.next.app"; prev="$dir/.$base.previous.app"',
    'for i in $(seq 1 300); do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done',
    'kill -0 "$pid" 2>/dev/null && exit 0',
    // The move to Tellsquad never touches a Tellsquad.app that is already there. mv of a folder
    // onto an existing folder puts it INSIDE that folder rather than over it, so even one that
    // appears during the copy is not replaced: ours lands inside it and is removed again.
    'if [ "$old" != "$dest" ]; then',
    '  [ -e "$dest" ] && { rm -rf "$src"; exit 0; }',
    '  rm -rf "$next"; ditto "$src" "$next" || { rm -rf "$next"; exit 1; }',
    '  mv "$next" "$dest" || { rm -rf "$next"; exit 1; }',
    '  if [ -e "$dest/.$base.next.app" ]; then rm -rf "$dest/.$base.next.app" "$src"; exit 0; fi',
    '  rm -rf "$src" "$old"',
    'else',
    '  rm -rf "$next" "$prev"',
    '  if ! ditto "$src" "$next"; then rm -rf "$next"; exit 1; fi',
    '  if [ -e "$dest" ]; then mv "$dest" "$prev" || { rm -rf "$next"; exit 1; }; fi',
    '  if mv "$next" "$dest"; then rm -rf "$prev" "$src"; else [ -e "$prev" ] && mv "$prev" "$dest"; rm -rf "$next"; exit 1; fi',
    'fi',
    '[ "$again" = 1 ] && open "$dest"',
    // A test profile reopens with its own settings rather than as the everyday app.
    '[ "$again" = 2 ] && ("$dest/Contents/MacOS/$base" >/dev/null 2>&1 &)',
    'exit 0',
  ].join('\n')
  const dest = path.join(path.dirname(bundle), ready.target.app)
  spawn('/bin/bash', ['-c', script, 'bot-inbox-update', String(process.pid), bundle, ready.app, relaunch ? (process.env.BOT_INBOX_USER_DATA ? '2' : '1') : '0', dest], {
    detached: true,
    stdio: 'ignore',
  }).unref()
  return true
}

/** "Restart" in the app: install now and open again. */
function restartToUpdate() {
  if (!installOnExit(true)) return false
  app.quit()
  return true
}

function start(onReady) {
  listeners.add(onReady)
  // A copy left over from an update that was never applied, or applied by another launch.
  // A cleanup that fails must never stop the update checks below.
  if (!ready) {
    try { removeStaging(stagingDir()) } catch (e) { console.warn('[updater] could not clear the old update:', e && e.code) }
  }
  setTimeout(() => void check(), FIRST_CHECK_MS)
  setInterval(() => void check(), CHECK_EVERY_MS).unref()
  // Not restarted when asked: the update goes in when the app is quit.
  app.on('will-quit', () => {
    if (ready && !installing) installOnExit(false)
  })
}

module.exports = { start, check, restartToUpdate, isNewer, version: () => app.getVersion() }

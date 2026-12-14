// Tellsquad for Mac (Bot Inbox until 2026-11-22). The window shows the phone app's own screens (the web export of
// ../app, copied to ./web at build time); this file is only the shell around them:
// it serves those files, keeps the sign-in token, opens links in the
// real browser, and receives the tellsquad:// link that ends a sign-in.
const { app, BrowserWindow, ipcMain, Menu, net, protocol, safeStorage, session, shell } = require('electron')
const fs = require('fs')
const { createHash } = require('node:crypto')
const path = require('path')
const { pathToFileURL } = require('url')
const updater = require('./updater')

// The one server this app talks to (package.json apiOrigin; build:web bakes the same value into
// the screens). The session token is only ever sent here.
const API_ORIGIN = new URL(require('./package.json').apiOrigin).origin
const OFFICIAL_ORIGIN = 'https://openclawlaunch.com'
const APP_ORIGIN = 'app://bot-inbox'
const WEB_DIR = path.join(__dirname, 'web')
/**
 * The Mac keychain is used only by a build signed with a Developer ID certificate
 * (package.json "botInboxKeychain": true). A build signed ad hoc gets a new signature every
 * time, and macOS then stops the app on a password prompt before it may read its own keychain
 * entry (seen 2026-11-14: the window froze behind that prompt). Without the flag nothing here
 * touches the keychain: the token sits in a file only this Mac user can read, and the
 * browser engine's own storage key is a built-in one instead of a keychain entry.
 */
const USE_KEYCHAIN = require('./package.json').botInboxKeychain === true
if (!USE_KEYCHAIN) app.commandLine.appendSwitch('use-mock-keychain')
// GPU rasterisation left some chat bubbles unpainted on the Mac (Intel, Electron 39): the white
// fill went missing, so the wallpaper showed through behind black text, with white scraps only
// at the corners. It depends on where the bubble lands in the flipped list, so it struck some
// layouts and not others; CPU raster painted every one. Compositing stays on the GPU.
app.commandLine.appendSwitch('disable-gpu-rasterization')
// Test runs keep their own data folder so they never touch a real sign-in.
// A build for another server keeps its own folder (named after that server), so a sign-in
// is only ever read by a build for the server that issued it.
const ORIGIN_TAG = API_ORIGIN === OFFICIAL_ORIGIN ? '' : ` (${API_ORIGIN.replace('://', ' ').replace(/[^A-Za-z0-9. -]/g, '_')})`
if (process.env.BOT_INBOX_USER_DATA) app.setPath('userData', process.env.BOT_INBOX_USER_DATA + ORIGIN_TAG)
else if (ORIGIN_TAG) app.setPath('userData', path.join(app.getPath('appData'), app.getName() + ORIGIN_TAG))
else takeOverBotInboxData()

/**
 * Tellsquad's first start after the move from Bot Inbox (the old app's last update installs
 * Tellsquad.app in its place): the data folder is named after the app, so Bot Inbox's folder
 * (its sign-in in secrets.json, its saved screens' storage) is copied over once, before the
 * browser engine opens any of it. Only when Tellsquad has no folder of its own yet.
 */
function takeOverBotInboxData() {
  // Only the official app takes over the official app's sign-in: a build pointed at another
  // server must never pick up a token meant for this one.
  if (API_ORIGIN !== OFFICIAL_ORIGIN) return
  const own = app.getPath('userData')
  const old = path.join(app.getPath('appData'), 'Bot Inbox')
  if (fs.existsSync(own) || !fs.existsSync(path.join(old, 'secrets.json'))) return
  try {
    fs.cpSync(old, own, {
      recursive: true,
      // A Bot Inbox update left half-staged, and Chromium's lock files of the old app.
      filter: (src) => !/[/\\](update|Singleton[A-Za-z]*)$/.test(src),
    })
  } catch {
    // A half-copied folder would look like Tellsquad's own: start clean (signed out) instead.
    fs.rmSync(own, { recursive: true, force: true })
  }
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
])

let win = null
let quitting = false
/**
 * The link scheme this build owns: tellsquad:// for Tellsquad, botinbox:// for the last Bot Inbox
 * build (0.5.28, the bridge that moves itself to Tellsquad.app), built from this same file.
 */
const SCHEME = app.getName() === 'Tellsquad' ? 'tellsquad' : 'botinbox'

/** A sign-in link that arrived before the window existed. */
let pendingAuthUrl = null

/** tellsquad://auth?code=..&state=.. -> the app's own /auth screen, which finishes the sign-in; tellsquad://join -> /join. */
function authScreenUrl(link) {
  let u
  try {
    u = new URL(link)
  } catch {
    return null
  }
  if (u.protocol !== `${SCHEME}:`) return null
  // tellsquad://join?code=.. -> the join screen for a group invite. Only a well-formed code
  // passes, so a link from a web page cannot steer the window anywhere else.
  if (u.hostname === 'join') {
    const code = u.searchParams.get('code') || ''
    return /^[A-Za-z0-9_-]{22}$/.test(code) ? `${APP_ORIGIN}/join?code=${code}` : null
  }
  // tellsquad://friend?id=.. -> the add-a-friend screen; only a well-formed Tellsquad ID passes.
  if (u.hostname === 'friend') {
    const id = u.searchParams.get('id') || ''
    return /^[a-z0-9][a-z0-9_.]{3,19}$/.test(id) ? `${APP_ORIGIN}/friend?id=${id}` : null
  }
  if (u.hostname !== 'auth') return null
  const out = new URL(`${APP_ORIGIN}/auth`)
  for (const k of ['code', 'state', 'error']) {
    const v = u.searchParams.get(k)
    if (v !== null) out.searchParams.set(k, v)
  }
  return out.toString()
}

function handleLink(link) {
  const target = authScreenUrl(link)
  if (!target) return
  if (!win) {
    pendingAuthUrl = target
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  void win.loadURL(target)
}

/** Files of the web export; any other path is a screen of the app, so it gets index.html. */
function serveApp(request) {
  const url = new URL(request.url)
  if (url.host !== 'bot-inbox') return new Response('Not found', { status: 404 })
  let rel
  try {
    rel = decodeURIComponent(url.pathname)
  } catch {
    return new Response('Bad request', { status: 400 })
  }
  const file = path.normalize(path.join(WEB_DIR, rel))
  const inside = file === WEB_DIR || file.startsWith(WEB_DIR + path.sep)
  const isFile = inside && fs.existsSync(file) && fs.statSync(file).isFile()
  // A missing file with an extension is a real 404; a path without one is an app screen.
  if (!isFile && path.extname(rel)) return new Response('Not found', { status: 404 })
  return net.fetch(pathToFileURL(isFile ? file : path.join(WEB_DIR, 'index.html')).toString())
}

/**
 * The screens call the site's API from app://bot-inbox, which the browser engine treats as
 * another site. The API sends no cross-site headers (phones do not need them), so they are
 * added here, for our own API only.
 */
function allowApiCalls() {
  session.defaultSession.webRequest.onHeadersReceived({ urls: [`${API_ORIGIN}/*`] }, (details, callback) => {
    const headers = {}
    for (const [k, v] of Object.entries(details.responseHeaders ?? {})) {
      if (!k.toLowerCase().startsWith('access-control-')) headers[k] = v
    }
    headers['Access-Control-Allow-Origin'] = [APP_ORIGIN]
    headers['Access-Control-Allow-Methods'] = ['GET, POST, PUT, PATCH, DELETE, OPTIONS']
    // Every request header the app sets must be listed, or the engine blocks the call before it is sent
    // (X-Send-Id: file uploads, so a retry is never taken twice).
    headers['Access-Control-Allow-Headers'] = ['Authorization, Content-Type, Accept, If-None-Match, X-Send-Id']
    headers['Access-Control-Expose-Headers'] = ['Content-Disposition, Content-Length, Content-Type, ETag']
    headers['Access-Control-Max-Age'] = ['600']
    // The pre-check the engine sends before a call with a token: answer it ourselves.
    if (details.method === 'OPTIONS') callback({ responseHeaders: headers, statusLine: 'HTTP/1.1 204 No Content' })
    else callback({ responseHeaders: headers })
  })
}

const isWebLink = (url) => /^(https?|mailto):/i.test(url)

function createWindow() {
  win = new BrowserWindow({
    width: 560,
    height: 860,
    minWidth: 360,
    minHeight: 560,
    maxWidth: 1040,
    title: 'Tellsquad',
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // The screens ask for sign-in links in this build's own scheme (preload.js -> appIdentity.ts).
      additionalArguments: [`--app-scheme=${SCHEME}`],
    },
  })
  // Links, the dashboard and the sign-in page open in the real browser, never in this window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isWebLink(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(`${APP_ORIGIN}/`)) return
    event.preventDefault()
    if (isWebLink(url)) void shell.openExternal(url)
  })
  win.webContents.on('context-menu', (_event, params) => showEditMenu(params))
  // Chromium's own highlight is dark grey while the window is in the background (macOS dark
  // appearance), which hid black bubble text under it. A see-through blue keeps every text
  // colour readable on white, blue and dark bubbles, focused or not.
  win.webContents.on('dom-ready', () => {
    void win?.webContents.insertCSS('::selection { background-color: rgba(10, 132, 255, 0.3); }').catch(() => undefined)
  })
  // The renderer polls for Mac notifications. Keep it alive when the red button or ⌘W closes the window.
  win.on('close', (event) => {
    if (process.platform === 'darwin' && !quitting) {
      event.preventDefault()
      win.hide()
    }
  })
  win.on('closed', () => {
    win = null
  })
  void win.loadURL(pendingAuthUrl ?? `${APP_ORIGIN}/`)
  pendingAuthUrl = null
}

// Right click in a text box or on selected text: the usual Cut / Copy / Paste menu. Electron
// shows none by default, so "Paste" from a right click did nothing. A right click the app
// handles itself (a message's own menu) is cancelled by the page and never reaches here.
const EDIT_LABELS = {
  zh: { undo: '撤销', redo: '重做', cut: '剪切', copy: '复制', paste: '粘贴', selectAll: '全选' },
  en: { undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All' },
}

function showEditMenu(params) {
  const L = app.getLocale().toLowerCase().startsWith('zh') ? EDIT_LABELS.zh : EDIT_LABELS.en
  const f = params.editFlags ?? {}
  const items = params.isEditable
    ? [
        { role: 'undo', label: L.undo, enabled: f.canUndo },
        { role: 'redo', label: L.redo, enabled: f.canRedo },
        { type: 'separator' },
        { role: 'cut', label: L.cut, enabled: f.canCut },
        { role: 'copy', label: L.copy, enabled: f.canCopy },
        { role: 'paste', label: L.paste, enabled: f.canPaste },
        { type: 'separator' },
        { role: 'selectAll', label: L.selectAll, enabled: f.canSelectAll },
      ]
    : params.selectionText
      ? [{ role: 'copy', label: L.copy }]
      : []
  if (items.length && win) Menu.buildFromTemplate(items).popup({ window: win })
}

// --- The sign-in token: in a file only this Mac user can read; keychain-encrypted in a signed build. ---
const secretsFile = () => path.join(app.getPath('userData'), 'secrets.json')
const validKey = (key) => typeof key === 'string' && /^[\w.-]{1,80}$/.test(key)

function readSecrets() {
  try {
    const v = JSON.parse(fs.readFileSync(secretsFile(), 'utf8'))
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

function writeSecrets(all) {
  fs.mkdirSync(path.dirname(secretsFile()), { recursive: true, mode: 0o700 })
  const tmp = `${secretsFile()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 })
  fs.renameSync(tmp, secretsFile())
}

/** "k:" = encrypted with the keychain key, "p:" = plain. A value of the other kind reads as absent. */
function sealSecret(value) {
  if (!USE_KEYCHAIN) return `p:${Buffer.from(value, 'utf8').toString('base64')}`
  if (!safeStorage.isEncryptionAvailable()) throw new Error('keychain unavailable')
  return `k:${safeStorage.encryptString(value).toString('base64')}`
}

function openSecret(raw) {
  if (typeof raw !== 'string') return null
  try {
    if (raw.startsWith('p:')) return USE_KEYCHAIN ? null : Buffer.from(raw.slice(2), 'base64').toString('utf8')
    if (raw.startsWith('k:')) return USE_KEYCHAIN ? safeStorage.decryptString(Buffer.from(raw.slice(2), 'base64')) : null
  } catch {
    // Unreadable (the keychain key changed): the same as not signed in.
  }
  return null
}

function registerSecrets() {
  const fromApp = (event) => event.senderFrame?.url?.startsWith(`${APP_ORIGIN}/`) === true
  ipcMain.handle('secret:get', (event, key) => {
    if (!fromApp(event) || !validKey(key)) return null
    return openSecret(readSecrets()[key])
  })
  ipcMain.handle('secret:set', (event, key, value) => {
    if (!fromApp(event) || !validKey(key) || typeof value !== 'string') throw new Error('bad secret')
    const all = readSecrets()
    all[key] = sealSecret(value)
    writeSecrets(all)
  })
  ipcMain.handle('secret:delete', (event, key) => {
    if (!fromApp(event) || !validKey(key)) return
    const all = readSecrets()
    if (key in all) {
      delete all[key]
      writeSecrets(all)
    }
  })
}

// A verified account keeps its downloaded edits across sign-ins. Persist the token digest
// used for verification so reopening an existing file after restarting also works offline.
async function documentAccount(token) {
  const fingerprint = createHash('sha256').update(token).digest('hex')
  const file = path.join(app.getPath('userData'), 'chat-document-account.json')
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (saved.fingerprint === fingerprint && typeof saved.id === 'string') return saved.id
  } catch { /* First open on this Mac. */ }
  const response = await net.fetch(API_ORIGIN + '/api/mobile/me', {
    headers: { Authorization: 'Bearer ' + token }, credentials: 'omit', redirect: 'error',
  })
  if (!response.ok) throw Error('Could not verify account')
  const id = (await response.json()).user?.id
  if (typeof id !== 'string' || !id || openSecret(readSecrets().bot_inbox_token) !== token) throw Error('Sign-in changed')
  fs.writeFileSync(file + '.tmp', JSON.stringify({ fingerprint, id }), { mode: 0o600 })
  fs.renameSync(file + '.tmp', file)
  return id
}

function registerWindowCalls() {
  const fromApp = (event) => event.senderFrame?.url?.startsWith(`${APP_ORIGIN}/`) === true
  // These are user downloads, including edits made in another app. Keep them in Downloads.
  const downloads = process.env.BOT_INBOX_USER_DATA ? app.getPath('userData') : app.getPath('downloads')
  const currentToken = () => openSecret(readSecrets().bot_inbox_token)
  const openDocument = require('./chat-documents').documentOpener(
    path.join(downloads, 'Tellsquad'), file => shell.openPath(file), (url, options) => net.fetch(url, options),
    token => token === currentToken(), documentAccount,
  )
  ipcMain.handle('chat-document:open', async (event, authorization, identity, name, bytes) => {
    if (!fromApp(event) || event.senderFrame !== win?.webContents.mainFrame) throw Error('Invalid sender')
    const token = currentToken()
    if (!token || authorization !== 'Bearer ' + token) throw Error('Sign-in changed')
    try {
      return await openDocument(token, identity, name, bytes)
    } catch (error) {
      if (token !== currentToken()) throw error
      return 'browser'
    }
  })
  ipcMain.on('dock:badge', (event, count) => {
    if (!fromApp(event) || !app.dock) return
    const n = Number.isInteger(count) && count > 0 ? Math.min(count, 999) : 0
    app.dock.setBadge(n ? String(n) : '')
  })
  ipcMain.handle('update:version', (event) => (fromApp(event) ? updater.version() : null))
  ipcMain.handle('update:check', (event) => (fromApp(event) ? updater.check() : { status: 'error' }))
  ipcMain.handle('update:restart', (event) => (fromApp(event) ? updater.restartToUpdate() : false))
  ipcMain.on('window:focus', (event) => {
    if (!fromApp(event) || !win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('before-quit', () => {
    quitting = true
  })
  // macOS delivers tellsquad:// here, at launch or while running.
  app.on('open-url', (event, url) => {
    event.preventDefault()
    handleLink(url)
  })
  app.on('second-instance', (_event, argv) => {
    const link = argv.find((a) => a.startsWith(`${SCHEME}://`))
    if (link) handleLink(link)
    else if (win) win.show()
  })
  app.whenReady().then(() => {
    // A test profile never takes over tellsquad:// from the copy in Applications.
    if (!process.env.BOT_INBOX_USER_DATA) app.setAsDefaultProtocolClient(SCHEME)
    protocol.handle('app', serveApp)
    allowApiCalls()
    registerSecrets()
    registerWindowCalls()
    createWindow()
    updater.start((version) => win?.webContents.send('update:ready', version))
    app.on('activate', () => {
      if (!win) createWindow()
      else win.show()
    })
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}

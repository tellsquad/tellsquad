const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { EventEmitter, once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { compileFunction } = require('node:vm')

const payload = Buffer.from('test installer')
const release = {
  version: '0.7.100',
  url: '/api/mobile/app-download/tellsquad-windows',
  size: payload.length,
  sha256: createHash('sha256').update(payload).digest('hex'),
}

// Exercise the real downloader and staging directory. No Windows installer is run.
function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-updater-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const app = Object.assign(new EventEmitter(), {
    isPackaged: true, getPath: () => dir, getVersion: () => '0.7.99',
    quit() {
      let blocked = false
      this.emit('will-quit', { preventDefault() { blocked = true } })
      if (!blocked) this.emit('quit')
    },
  })
  const calls = [], launches = [], notifications = [], timers = []
  const net = { async fetch(url, init) {
    calls.push({ url, init })
    if (url === 'https://openclawlaunch.com/api/mobile/app-release') {
      return Response.json({ tellsquadWindows: { ...release, ...options.release }, tellsquadMac: release, padding: options.padding })
    }
    if (options.resume) {
      if (!init.headers.Range) return new Response(payload.subarray(0, 3), { headers: { 'content-length': String(payload.length) } })
      return new Response(options.overflow ? payload : payload.subarray(3), { status: 206, headers: { 'content-range': 'bytes 3-13/14' } })
    }
    return new Response(payload, { headers: { 'content-length': String(payload.length) } })
  } }
  const spawn = (file, args, opts) => {
    launches.push({ file, args, opts })
    const child = Object.assign(new EventEmitter(), { unref() {} })
    queueMicrotask(() => options.spawnError ? child.emit('error', new Error('blocked')) : child.emit('spawn'))
    return child
  }
  const mocks = { electron: { app, net }, 'original-fs': fs, child_process: { spawn } }
  const proc = {
    platform: 'win32', arch: 'x64', env: { LOCALAPPDATA: dir, ...options.env },
    execPath: options.exe || path.join(dir, 'Programs', 'bot-inbox-desktop', 'Tellsquad.exe'),
  }
  const mod = {}
  const load = compileFunction(fs.readFileSync(path.join(__dirname, 'updater.js'), 'utf8'),
    ['module', 'require', 'process', 'setTimeout', 'setInterval'])
  load(mod, name => mocks[name] || require(name), proc,
    (fn, ms) => ms === 15000 ? queueMicrotask(fn) : timers.push({ fn, ms }),
    (fn, ms) => { timers.push({ fn, ms }); return { unref() {} } })
  const updater = mod.exports
  updater.start(version => notifications.push(version))
  return { app, updater, calls, launches, timers, notifications, setup: path.join(dir, 'update', 'Tellsquad-Setup.exe') }
}

test('startup, periodic and manual checks share one resumable Windows download', async t => {
  const f = fixture(t, { resume: true })
  assert.deepEqual(f.timers.map(timer => timer.ms), [20000, 1800000])
  f.timers.forEach(timer => timer.fn())
  assert.deepEqual(await f.updater.check(), { status: 'ready', version: release.version })
  assert.deepEqual(f.notifications, [release.version])
  assert.equal(f.calls.length, 3)
  assert.equal(f.calls[1].url, 'https://openclawlaunch.com' + release.url)
  assert.deepEqual(f.calls[2].init.headers, { Range: 'bytes=3-', 'If-Range': '"' + release.sha256 + '"' })
  assert.ok(f.calls.every(call => call.init.redirect === 'error'))
  assert.deepEqual(fs.readFileSync(f.setup), payload)
  assert.equal(f.launches.length, 0)
  const quit = once(f.app, 'quit')
  assert.equal(await f.updater.restartToUpdate(), true)
  await quit
  assert.deepEqual(f.launches, [{ file: f.setup, args: ['/S', '--updated', '--force-run'], opts: { detached: true, stdio: 'ignore' } }])
})

test('ordinary exit waits for the silent installer without reopening', async t => {
  const f = fixture(t)
  await f.updater.check()
  const quit = once(f.app, 'quit')
  f.app.quit()
  f.app.quit()
  await quit
  assert.deepEqual(f.launches.map(call => call.args), [['/S', '--updated']])
})

test('no upgrade for unpacked apps, test profiles or non-newer versions', async t => {
  for (const options of [{ exe: 'unpacked.exe' }, { env: { BOT_INBOX_USER_DATA: 'test' } },
    { release: { version: '0.7.99' } }, { release: { version: '0.7.9' } }]) {
    const f = fixture(t, options)
    assert.equal((await f.updater.check()).status, 'none')
    assert.equal(f.calls.length, options.release ? 1 : 0)
  }
})

test('refuses other endpoints, size changes, malformed or corrupt hashes', async t => {
  for (const change of [{ url: '/api/mobile/app-download/tellsquad-mac' }, { size: 1 }, { sha256: '' }, { sha256: '0'.repeat(64) }]) {
    const f = fixture(t, { release: change })
    assert.equal((await f.updater.check()).status, 'error')
    assert.equal(fs.existsSync(f.setup), false)
    assert.equal(await f.updater.restartToUpdate(), false)
    assert.deepEqual(f.notifications, [])
  }
})

test('a changed installer or failed launch keeps the app running and allows retry', async t => {
  for (const spawnError of [true, false]) {
    const f = fixture(t, { spawnError })
    f.app.on('quit', () => assert.fail('unexpected quit'))
    await f.updater.check()
    if (!spawnError) fs.writeFileSync(f.setup, 'changed')
    assert.equal(await f.updater.restartToUpdate(), false)
    assert.equal(f.launches.length, spawnError ? 1 : 0)
    assert.equal((await f.updater.check()).status, 'ready')
    assert.equal(f.calls.length, 4)
  }
})

test('oversized resumed response aborts immediately and removes the partial installer', async t => {
  const f = fixture(t, { resume: true, overflow: true })
  assert.equal((await f.updater.check()).status, 'error')
  assert.equal(f.calls.length, 3)
  assert.equal(fs.existsSync(f.setup), false)
  assert.equal(f.launches.length, 0)
})

test('closing the window during Restart waits for the same installer', async t => {
  const f = fixture(t)
  await f.updater.check()
  const quit = once(f.app, 'quit')
  const restart = f.updater.restartToUpdate()
  f.app.quit()
  assert.equal(f.app.listenerCount('quit'), 1)
  assert.equal(await restart, true)
  await quit
  assert.equal(f.launches.length, 1)
})

test('failed restart still honors a pending quit', async t => {
  const f = fixture(t, { spawnError: true })
  await f.updater.check()
  const quit = once(f.app, 'quit')
  const restart = f.updater.restartToUpdate()
  f.app.quit()
  assert.equal(await restart, false)
  await quit
  assert.equal(f.launches.length, 1)
})

test('oversized manifest fails before any installer download', async t => {
  const f = fixture(t, { padding: 'x'.repeat(65536) })
  assert.equal((await f.updater.check()).status, 'error')
  assert.equal(f.calls.length, 1)
  assert.equal(f.launches.length, 0)
})

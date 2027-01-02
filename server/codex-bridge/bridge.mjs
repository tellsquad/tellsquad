import { randomBytes } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import { accessSync, constants, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, sep } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'

const execute = promisify(execFile)
const cloud = 'https://openclawlaunch.com'
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const sessionLife = 8 * 60 * 60 * 1000
const proxies = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']
class Stop extends Error {}

function validateOrigin(origin) {
  if (!/^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(origin) || new URL(origin).origin !== origin)
    throw new Stop('Enter the exact HTTPS server origin without a path.')
}

export function client(origin, key, request = fetch) {
  validateOrigin(origin)
  if (!/^tb1_[\w-]{43}$/.test(key)) throw new Stop('Use a Tellsquad Cloud or self-hosted bot key.')
  return async (action, body) => {
    const res = await request(origin + '/api/tellsquad/v1', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, body }),
    })
    if ([401, 403, 404].includes(res.status)) throw new Stop('Access lost. Check the server and bot key.')
    if (!res.ok) throw Error('Network error')
    let size = 0
    const chunks = []
    for await (const chunk of res.body) {
      if ((size += chunk.length) > 2_000_000) throw new Stop('Oversized server response.')
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString())
  }
}

function verify(page, owner) {
  const { members, messages, canSend } = page
  if (!Array.isArray(members) || members.length !== 1 || !/^[a-f0-9]{16}$/.test(members[0]) ||
      (owner && owner !== members[0]) || canSend !== true || !Array.isArray(messages) || messages.length > 50)
    throw new Stop('Expected a private, writable, single-owner bot chat on a current server.')
  let last = 0
  for (const m of messages) {
    if (!Number.isSafeInteger(m.seq) || m.seq <= last || typeof m.body !== 'string' ||
        !Number.isSafeInteger(m.at) || ![members[0], 'bot'].includes(m.sender))
      throw new Stop('Unexpected message or sender.')
    last = m.seq
  }
  return members[0]
}

// The server also represents authorized MCP sends as the owner. Each task needs
// a fresh capability available only at the computer. Never put unused codes in chat.
export function pair(page, now = Date.now()) {
  const owner = verify(page)
  let cursor = page.messages.at(-1)?.seq ?? 0
  const codes = new Set(Array.from({ length: 16 }, () => randomBytes(6).toString('hex')))
  return {
    codes,
    next(page, time = Date.now()) {
      verify(page, owner)
      if (time >= now + sessionLife || !codes.size) throw new Stop('Session ended. Start again for new codes.')
      const first = page.messages[0]?.seq
      if ((first && first > cursor + 1) || (page.messages.at(-1)?.seq ?? 0) < cursor)
        throw new Stop('Chat history changed or fell behind. Reconnect to skip the backlog.')
      for (const message of page.messages) {
        if (message.seq <= cursor) continue
        cursor = message.seq
        const match = /^\/codex ([a-f0-9]{12})\s+([\s\S]+)$/i.exec(message.body)
        const valid = match && codes.has(match[1].toLowerCase())
        // A code exposed by a typo or by pasting the list is no longer private.
        const body = message.body.toLowerCase()
        for (const code of codes) if (body.includes(code)) codes.delete(code)
        if (!valid || message.sender !== owner) continue
        if (Math.abs(time - message.at) > 300000) return { expired: true }
        return { prompt: match[2].trim() }
      }
    },
  }
}

export function project(input) {
  if (!input.startsWith(sep)) throw new Stop('Use an absolute project path.')
  const cwd = realpathSync(input)
  if (!statSync(cwd).isDirectory() || cwd === sep || cwd === realpathSync(homedir()) ||
      (import.meta.dirname + sep).startsWith(cwd + sep))
    throw new Stop('Choose a dedicated project folder separate from the bridge.')
  const { dev, ino } = statSync(cwd)
  return () => {
    const current = statSync(cwd)
    if (realpathSync(cwd) !== cwd || current.dev !== dev || current.ino !== ino)
      throw new Stop('Project moved or replaced. Reconnect.')
    return cwd
  }
}

// Never search the selected project's binaries outside the sandbox.
function environment(cwd, full = false) {
  const outside = path => path !== cwd && !path.startsWith(cwd + sep)
  const node = realpathSync(process.execPath)
  const runtime = dirname(node)
  if (!outside(node) || runtime.includes(delimiter) || realpathSync(runtime + '/node') !== node)
    throw new Stop('Use a Node.js installation outside the selected project.')
  const dirs = [runtime]
  for (const entry of process.env.PATH.split(delimiter)) {
    if (!entry.startsWith(sep) || !outside(entry)) continue
    try {
      const dir = realpathSync(entry)
      if (outside(dir) && !dir.includes(delimiter)) dirs.push(dir)
    } catch { /* PATH can include nonexistent directories. */ }
  }
  if (!dirs.length) throw new Stop('No trusted PATH outside the project.')
  const env = { PATH: dirs.join(delimiter) }
  const account = process.env.CODEX_HOME || homedir() + '/.codex'
  try {
    if (!outside(realpathSync(account))) throw new Stop('Choose a project outside the Codex account folder.')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  for (const k of ['CODEX_HOME', 'HOME', 'TMPDIR']) {
    const path = process.env[k]
    if (path && (!path.startsWith(sep) || !outside(realpathSync(path))))
      throw new Stop('Use absolute home and temporary directories outside the project.')
  }
  for (const k of ['HOME', 'CODEX_HOME', 'USER', 'LOGNAME', 'LANG', 'SSH_AUTH_SOCK', 'TMPDIR', 'SystemRoot']) {
    if (process.env[k]) env[k] = process.env[k]
  }
  // Codex cannot reach its service without these on a computer behind a proxy.
  for (const k of [...proxies, 'NO_PROXY', 'SSL_CERT_FILE', 'CODEX_CA_CERTIFICATE']) {
    for (const name of [k, k.toLowerCase()]) if (process.env[name]) env[name] = process.env[name]
  }
  // Starting desktop apps, or Windows programs from WSL, needs the local session.
  if (full) for (const k of ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'XDG_SESSION_TYPE',
    'DBUS_SESSION_BUS_ADDRESS', 'WSL_INTEROP', 'WSL_DISTRO_NAME', 'SHELL', 'TERM']) {
    if (process.env[k]) env[k] = process.env[k]
  }
  function executable(name) {
    for (const dir of dirs.slice(1)) {
      let file
      try {
        file = realpathSync(dir + sep + name)
        accessSync(file, constants.X_OK)
        if (!statSync(file).isFile()) continue
      } catch { continue }
      if (outside(file)) return file
    }
    throw new Stop('Install ' + name + ' outside the selected project.')
  }
  return { env, executable }
}

export async function sync(cwd) {
  const { env, executable } = environment(cwd)
  const binary = executable('git')
  const git = async (...args) => (await execute(binary, ['-c', 'core.hooksPath=/dev/null',
    '-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false', ...args], {
    cwd, timeout: 60000, env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' },
  })).stdout.trim()
  if (realpathSync(cwd + '/.git') !== cwd + '/.git' || !statSync(cwd + '/.git').isDirectory())
    throw Error('Use an independent clone')
  const branch = await git('rev-parse', '--abbrev-ref', 'HEAD')
  if (branch !== 'main' || (await git('rev-parse', '--show-toplevel')) !== cwd ||
      await git('status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none')) throw Error('Unsafe checkout')
  await git('fetch', '--no-tags', '--no-recurse-submodules', 'origin', 'refs/heads/main')
  const target = await git('rev-parse', '--verify', 'FETCH_HEAD^{commit}')
  await git('merge-base', '--is-ancestor', 'HEAD', target)
  if (await git('status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none') ||
      await git('rev-parse', '--abbrev-ref', 'HEAD') !== branch) throw Error('Checkout changed')
  await git('merge', '--ff-only', '--no-overwrite-ignore', target)
  if (await git('rev-parse', 'HEAD') !== target) throw Error('Unexpected revision')
}

export function runCodex(cwd, policy, thread, prompt) {
  if (thread && !uuid.test(thread)) throw new Stop('Invalid thread.')
  const { env, executable } = environment(cwd, policy.full)
  const args = ['exec', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '--json', '--cd', cwd,
    '--sandbox', policy.full ? 'danger-full-access' : policy.write ? 'workspace-write' : 'read-only',
    '-c', 'approval_policy="never"']
  if (policy.write && !policy.full) args.push('-c', 'sandbox_workspace_write.exclude_slash_tmp=true',
    '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true')
  if (policy.write && policy.network && !policy.full) args.push('-c', 'sandbox_workspace_write.network_access=true')
  // Codex itself needs the proxy. Offline shell commands do not, and its URL can hold a password.
  if (!policy.full && !(policy.write && policy.network)) args.push('-c', 'shell_environment_policy.exclude=' +
    JSON.stringify(proxies.flatMap(k => [k, k.toLowerCase()])))
  if (thread) args.push('resume', thread)
  args.push('-')
  return new Promise((resolve, reject) => {
    const child = spawn(executable('codex'), args, {
      cwd, env, detached: true, stdio: ['pipe', 'pipe', 'ignore'],
    })
    let id, answer, done = false, stopped = false
    function cancel() {
      stopped = true
      if (child.pid) try { process.kill(-child.pid, 'SIGKILL') } catch {}
    }
    const timer = setTimeout(cancel, 30 * 60 * 1000)
    process.once('SIGINT', cancel)
    process.once('SIGTERM', cancel)
    process.once('SIGHUP', cancel)
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
    const lines = createInterface({ input: child.stdout })
    lines.on('line', line => {
      let event
      try { event = JSON.parse(line) } catch { return }
      if (event.type === 'thread.started') id = event.thread_id
      if (event.type === 'turn.completed') done = true
      if (event.type === 'item.completed' && event.item?.type === 'agent_message' &&
          (!event.item.phase || event.item.phase === 'final_answer')) answer = event.item.text
    })
    child.on('error', reject)
    child.on('close', code => {
      clearTimeout(timer)
      process.off('SIGINT', cancel)
      process.off('SIGTERM', cancel)
      process.off('SIGHUP', cancel)
      if (stopped) return reject(new Stop('Stopped. Check the project for partial edits.'))
      if (code || !done || !uuid.test(id) || (thread && thread !== id) || !answer?.trim())
        return reject(Error('Incomplete turn'))
      resolve({ thread: id, text: answer.trim() })
    })
  })
}

export function worker(select, policy, run = runCodex) {
  let thread
  return async task => {
    if (task.expired) return 'Request expired. Send it again with a fresh code.'
    if (task.prompt === '/new') {
      thread = undefined
      return 'The next request starts a new Codex conversation.'
    }
    if (!task.prompt) return 'Empty request. Use a fresh code.'
    const cwd = select()
    if (policy.write && policy.sync) {
      try { await sync(cwd) } catch {
        return 'Git sync stopped. Check main, origin access and local changes on the computer. Codex did not run.'
      }
    }
    try {
      const result = await run(select(), policy, thread, task.prompt)
      thread = result.thread
      return result.text
    } catch (error) {
      if (error instanceof Stop) throw error
      return 'Codex did not finish. Check local sign-in and possible edits. Use a fresh code with /new to reset the conversation.'
    }
  }
}

export async function listen(call, work, show, pause = sleep) {
  const session = pair(await call('read'))
  show([...session.codes])
  let failures = 0
  while (true) {
    let page
    try { page = await call('read') } catch (error) {
      if (error instanceof Stop || ++failures > 5) throw error
      await pause(3000 * failures)
      continue
    }
    failures = 0
    const task = session.next(page)
    if (task) {
      const result = await work(task)
      // Never re-run a task or duplicate a reply on ambiguous delivery.
      const text = result.length > 3000 ? result.slice(0, 2950) + '\n[Truncated. See Codex on the computer.]' : result
      try {
        if ((await call('send', text)).ok !== true) throw Error()
      } catch {
        throw new Stop('Could not confirm reply delivery. Check Codex before retrying.')
      }
      console.log('Request handled. Remaining codes:', session.codes.size)
    }
    await pause(3000)
  }
}

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.platform === 'win32') throw new Stop('Open in Terminal on Mac, Linux or WSL.')
  let hidden = false
  const out = new Writable({ write(chunk, encoding, done) { if (!hidden) process.stdout.write(chunk); done() } })
  const rl = createInterface({ input: process.stdin, output: out, terminal: true, historySize: 0 })
  rl.on('SIGINT', () => rl.close())
  const ask = async q => (await rl.question(q + ' ')).trim()
  let call, select, policy
  try {
    console.log('Tellsquad • Codex Bridge\nUse a trusted computer and server. Prompts and answers go through the chat server.')
    const origin = (await ask('Server [Enter for Tellsquad Cloud, or https://your-server]')).replace(/\/$/, '') || cloud
    validateOrigin(origin)
    select = project(await ask('Absolute path to a trusted project folder:'))
    const { env, executable } = environment(select())
    await execute(executable('codex'), ['--version'], { env, timeout: 10000 })
    console.log('Choose what Codex may do. It never asks for approval while you are away.')
    console.log('  Enter  Read only. Codex may read files outside the folder.')
    console.log('  WRITE  Edit the project inside the Codex sandbox. The sandbox blocks changes elsewhere')
    console.log('         on the computer, and can block opening apps or Windows programs from WSL.')
    console.log('  FULL   No sandbox. Codex can run, install, change or delete anything your account can.')
    const access = await ask('Type WRITE or FULL, or press Enter for read only:')
    if (!['', 'WRITE', 'FULL'].includes(access)) throw new Stop('Type WRITE or FULL exactly, or press Enter. Start again.')
    const full = access === 'FULL'
    const write = full || access === 'WRITE'
    const network = full || write && await ask('Allow outbound shell connections? Type NETWORK to enable:') === 'NETWORK'
    const sync = write && await ask('Fast-forward clean main from trusted origin before every task? Runs Git outside Codex. Type SYNC:') === 'SYNC'
    policy = { write, network, sync, full }
    console.log('Project', JSON.stringify(select()), policy)
    console.log('Create a dedicated private bot. Never paste its key into chat.')
    process.stdout.write('Bot key for ' + new URL(origin).origin + ' (hidden): ')
    hidden = true
    const key = await ask('')
    hidden = false
    console.log()
    call = client(origin, key)
  } finally { rl.close() }
  await listen(call, worker(select, policy), codes => {
    console.log('Connected for up to 8 hours. Keep this terminal open. Ctrl+C to disconnect.')
    console.log('Save these one-use codes privately on your phone. Never send the list to a chat.')
    for (let i = 0; i < codes.length; i += 4) console.log(codes.slice(i, i + 4).join('   '))
    console.log('In your bot chat send /codex CODE your task. Use a different code every time.')
  })
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(error instanceof Stop ? error.message : 'Connection failed. Check Codex CLI, folder, server and internet access.')
    process.exitCode = 1
  })
}

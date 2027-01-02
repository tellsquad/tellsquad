import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { symlinkSync, mkdtempSync, readFileSync, writeFileSync, renameSync, mkdirSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { openInbox } from './core.ts'
import { client, listen, pair, project, runCodex, sync, worker } from './codex-bridge/bridge.mjs'

const owner = '1234567890abcdef'
const empty = { members: [owner], canSend: true, messages: [] }
const message = (seq, body, sender = owner) => ({ seq, body, sender, at: Date.now() })
const page = (...messages) => ({ ...empty, messages })
const origin = 'https://chat.example.org'
function scratch(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'bridge-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('requires one owner, fresh codes and ordered messages', () => {
  const session = pair(page(message(1, 'old')))
  const [code, next, leaked, typo] = session.codes
  const ask = '/codex ' + code + ' hello'
  assert.equal(session.next(page(message(1, ask), message(2, leaked, 'bot'), message(3, '/codex ' + typo))), undefined)
  assert.ok(!session.codes.has(leaked) && !session.codes.has(typo))
  assert.deepEqual(session.next(page(message(4, ask))), { prompt: 'hello' })
  assert.equal(session.next(page(message(5, ask))), undefined)
  assert.ok(session.next(page(message(6, '/codex ' + next + ' test')), Date.now() + 310000).expired)
  assert.ok(!session.codes.has(next))
  assert.throws(() => session.next(page(message(100, 'gap'))))
  for (const members of [undefined, [], ['bot'], [owner, owner], ['fedcba0987654321']])
    assert.throws(() => session.next({ ...empty, members }))
  assert.throws(() => pair(page(message(1, 'x', 'unknown'))))
  assert.throws(() => pair({ ...empty, canSend: false }))
  assert.throws(() => pair(empty, 0).next(empty))
})

test('actual server, one private bot, separate thread, no replay or external traffic', async t => {
  let mail
  const app = openInbox(':memory:', async (_, code) => { mail = code }, [])
  t.after(() => app.close())
  const api = (url, init) => app.handle(new Request(url, init), '127.0.0.1')
  const call = async (data, token = '') => (await api(origin + '/api/tellsquad/v1', {
    method: 'POST', body: JSON.stringify(data), headers: {
      'Content-Type': 'application/json', Authorization: 'Bearer ' + token,
    },
  })).json()
  const { id } = await call({ action: 'email', email: 'fixture@example.org' })
  const { token } = await call({ action: 'verify', id, code: mail })
  const { key, room } = await call({ action: 'create', kind: 'bot', title: 'Test' }, token)
  const bot = client(origin, key, (url, init) => {
    assert.equal(init.redirect, 'error')
    return api(url, init)
  })
  const send = body => call({ action: 'send', body, room }, token)
  await send('history')
  const turns = []
  const work = worker(() => '/test', {}, async (_, __, thread, prompt) => {
    turns.push([thread, prompt])
    return { thread: 'first', text: 'done' }
  })
  let ticks = 0, codes
  await assert.rejects(listen(bot, work, list => { codes = list }, async () => {
    if (ticks++ === 0) {
      for (const [i, text] of [[0,'one'], [0,'replay'], [1,'two'], [2,'/new'], [3,'three']])
        await send('/codex ' + codes[i] + ' ' + text)
    }
    if (ticks === 5) await call({ action: 'rotate', room }, token)
    if (ticks > 5) throw Error('Still polling')
  }), /Access lost/)
  assert.deepEqual(turns, [[undefined,'one'],['first','two'],[undefined,'three']])
  const chat = await call({ action: 'read', room }, token)
  assert.equal(chat.messages.filter(m => m.sender === 'bot' && m.body === 'done').length, 3)
  assert.throws(() => client('http://example.org', key))
  assert.throws(() => client(origin + '/other', key))
  assert.throws(() => client(origin, token))
})

test('ambiguous delivery never reruns work', async () => {
  let code, runs = 0
  await assert.rejects(listen(async action => {
    if (action === 'send') throw Error('no receipt')
    return code ? page(message(1, '/codex ' + code + ' go')) : empty
  }, async () => { runs++; return 'ok' }, codes => { code = codes[0] }), /confirm reply/)
  assert.equal(runs, 1)
})

test('CLI receives prompt on stdin and only locally enabled permissions', { skip: process.platform === 'win32' }, async t => {
  const dir = scratch(t)
  const path = process.env.PATH
  t.after(() => { process.env.PATH = path })
  const home = process.env.CODEX_HOME
  t.after(() => { if (home === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = home })
  const tools = scratch(t)
  process.env.CODEX_HOME = tools
  process.env.PATH = dir + ':' + tools + ':' + path
  writeFileSync(join(dir, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  const id = '00000000-0000-4000-8000-000000000000'
  writeFileSync(join(tools, 'codex'), '#!/usr/bin/env node\n' + [
    "const fs=require('fs')",
    "fs.writeFileSync('call',JSON.stringify([process.argv.slice(2),fs.readFileSync(0,'utf8'),process.env.CODEX_HOME,process.env]))",
    "const emit = obj => console.log(JSON.stringify(obj))",
    "emit({type:'thread.started',thread_id:'" + id + "'})",
    "emit({type:'item.completed',item:{type:'agent_message',text:'final'}})",
    "emit({type:'turn.completed'})",
  ].join('\n'), { mode: 0o700 })
  symlinkSync(join(dir, 'codex'), join(tools, 'node'))
  const prompt = '--dangerously-bypass-approvals-and-sandbox $(exit 2)'
  for (const write of [false, true]) for (const network of [false, true]) {
    const result = await runCodex(dir, { write, network }, write ? id : null, prompt)
    assert.deepEqual(result, { text:'final', thread:id })
    const [args, input, receivedHome] = JSON.parse(readFileSync(join(dir, 'call')))
    assert.equal(receivedHome, tools)
    assert.equal(input, prompt)
    assert.ok(args.includes('--ignore-user-config') && args.includes('--ignore-rules') && !args.includes(prompt))
    assert.equal(args[args.indexOf('--sandbox')+1], write ? 'workspace-write' : 'read-only')
    assert.equal(args.includes('sandbox_workspace_write.network_access=true'), write && network)
    assert.equal(args.includes('sandbox_workspace_write.exclude_slash_tmp=true'), write)
    assert.equal(args.includes('sandbox_workspace_write.exclude_tmpdir_env_var=true'), write)
    assert.equal(args.includes(id), write)
    assert.equal(args.some(arg => arg.startsWith('shell_environment_policy.exclude=') && arg.includes('"https_proxy"')), !(write && network))
  }
  // FULL is the only mode without a sandbox. Session variables reach Codex only there; proxies always do.
  const vars = { WSL_INTEROP: '/run/WSL/1_interop', DISPLAY: ':0', HTTPS_PROXY: 'http://127.0.0.1:9', UNRELATED_SECRET: 'x' }
  const before = Object.fromEntries(Object.keys(vars).map(k => [k, process.env[k]]))
  t.after(() => { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v })
  Object.assign(process.env, vars)
  for (const full of [false, true]) {
    await runCodex(dir, { write: true, network: true, full }, null, prompt)
    const [args, , , env] = JSON.parse(readFileSync(join(dir, 'call')))
    assert.equal(args[args.indexOf('--sandbox')+1], full ? 'danger-full-access' : 'workspace-write')
    assert.equal(args.some(arg => arg.startsWith('sandbox_workspace_write')), !full)
    assert.ok(args.includes('approval_policy="never"') && !args.includes(prompt))
    assert.equal(env.WSL_INTEROP, full ? vars.WSL_INTEROP : undefined)
    assert.equal(env.DISPLAY, full ? ':0' : undefined)
    assert.equal(env.HTTPS_PROXY, vars.HTTPS_PROXY)
    assert.equal(env.UNRELATED_SECRET, undefined)
  }
  assert.throws(() => runCodex(dir, {}, '--last', 'prompt'))
  assert.throws(() => project(homedir()))
  const selected = project(dir)
  renameSync(dir, dir + '-old')
  t.after(() => rmSync(dir + '-old', { recursive: true, force: true }))
  mkdirSync(dir)
  assert.throws(selected)
})

test('Git sync fast-forwards only clean main and fails closed before Codex', async t => {
  const dir = scratch(t)
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c',
    'user.email=test@example.org', '-c', 'commit.gpgsign=false', ...args], {cwd, stdio:'pipe'}).toString().trim()
  git(dir, 'init', '-b', 'main', 'source')
  const source = join(dir,'source'), copy = join(dir,'copy')
  git(source, 'commit', '--allow-empty', '-m', 'one')
  git(dir, 'clone', source, copy)
  git(source, 'commit', '--allow-empty', '-m', 'two')
  await sync(copy)
  assert.equal(git(copy,'rev-parse','HEAD'), git(source,'rev-parse','HEAD'))
  writeFileSync(join(copy, '.git/info/exclude'), 'ignored\n')
  writeFileSync(join(copy, 'ignored'), 'keep')
  writeFileSync(join(source, 'ignored'), 'upstream')
  git(source, 'add', '-f', 'ignored')
  git(source, 'commit', '-m', 'incoming')
  await assert.rejects(sync(copy))
  assert.equal(readFileSync(join(copy,'ignored'),'utf8'),'keep')
  rmSync(join(copy, 'ignored'))
  await sync(copy)
  writeFileSync(join(copy, 'mine'), 'local')
  const work = worker(project(copy), { write:true, sync:true }, () => assert.fail('should not run'))
  assert.match(await work({prompt:'hello'}), /Git sync stopped/)
  assert.equal(readFileSync(join(copy,'mine'),'utf8'),'local')
  git(copy, 'add', 'mine')
  git(copy, 'commit', '-m', 'local')
  await assert.rejects(sync(copy))
  git(source, 'commit', '--allow-empty', '-m', 'other')
  await assert.rejects(sync(copy))
  assert.equal(git(copy,'log','-1','--format=%s'), 'local')
})


test('reject a workspace containing the default Codex home via a symlink', { skip: process.platform === 'win32' }, t => {
  const home = scratch(t), dir = scratch(t)
  symlinkSync(dir, join(home,'.codex'))
  const previous = { HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME }
  try {
    process.env.HOME = home
    delete process.env.CODEX_HOME
    assert.throws(() => runCodex(dir, { write:true }, null, 'test'), /account folder/)
  } finally {
    for (const [k,v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

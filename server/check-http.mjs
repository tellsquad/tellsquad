import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'

// Loopback only. Capture sign-in mail without contacting a real mailbox.
test('HTTP sign-in through a local SMTP sink and a trusted proxy', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tellsquad-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let mail = ''
  const smtp = createServer((socket) => {
    socket.write('220 localhost ESMTP\r\n')
    let data = false,
      buffer = ''
    socket.on('data', (chunk) => {
      buffer += chunk.toString()
      while (buffer.includes('\r\n')) {
        const line = buffer.slice(0, buffer.indexOf('\r\n'))
        buffer = buffer.slice(line.length + 2)
        if (data && line !== '.') {
          mail += line + '\n'
          continue
        }
        if (line === 'QUIT') {
          socket.end('221 bye\r\n')
          return
        }
        data = line === 'DATA'
        socket.write(data ? '354 send\r\n' : '250 OK\r\n')
      }
    })
  })
  smtp.listen(0, '127.0.0.1')
  await once(smtp, 'listening')
  t.after(() => smtp.close())
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  probe.close()
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: import.meta.dirname,
    env: {
      PORT: String(port),
      PUBLIC_ORIGIN: 'https://chat.example.org',
      DATABASE: join(dir, 'app.sqlite'),
      SMTP_FROM: 'test@example.org',
      SMTP_URL: 'smtp://127.0.0.1:' + smtp.address().port,
      TELLSQUAD_TERMS_URL: 'https://chat.example.org/terms',
    },
    stdio: 'ignore',
  })
  t.after(async () => {
    if (child.exitCode == null) {
      child.kill()
      await once(child, 'exit')
    }
  })
  const url = 'http://127.0.0.1:' + port + '/api/tellsquad/v1'
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(url)
      break
    } catch {
      await pause(30)
    }
  }
  assert.equal((await fetch(url)).status, 400)
  async function call(data, token = '') {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'X-Real-IP': '127.0.0.1',
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(data),
    })
    assert.equal(res.status, 200)
    return res.json()
  }
  const info = await call({ action: 'info' })
  assert.equal(info.protocol, 'tellsquad-1')
  assert.equal(info.terms, 'https://chat.example.org/terms')
  assert.equal(info.privacy, undefined)
  const { id } = await call({ action: 'email', email: 'person@example.org' })
  const code = mail.match(/\b\d{8} is your/)[0].slice(0, 8)
  const { token } = await call({ action: 'verify', id, code })
  assert.deepEqual((await call({ action: 'list' }, token)).rooms, [])

  const { room } = await call({ action: 'create', kind: 'bot', title: 'Test' }, token)
  const { key } = await call({ action: 'addAgent', chats: [room], label: 'Codex', write: false }, token)
  const res = await fetch(url + '/mcp?client=test', {
    method: 'POST',
    headers: { 'X-Real-IP': '127.0.0.1', 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/list' }),
  })
  assert.equal((await res.json()).result.tools.length, 2)
})

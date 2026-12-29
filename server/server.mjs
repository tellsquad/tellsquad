import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { isIP } from 'node:net'
import { isAbsolute } from 'node:path'
import nodemailer from 'nodemailer'
import { openInbox, path } from './core.ts'
import { fileStore } from './files.ts'
import * as agentTools from './mcp.ts'
import { pairing } from './pairing.ts'
import { login, providers } from './social.ts'

process.umask(0o077)
const { PUBLIC_ORIGIN, DATABASE, SMTP_URL, SMTP_FROM, PORT = '8787' } = process.env
if (
  !PUBLIC_ORIGIN?.startsWith('https://') ||
  new URL(PUBLIC_ORIGIN).origin !== PUBLIC_ORIGIN ||
  !DATABASE ||
  !isAbsolute(DATABASE) ||
  !SMTP_URL ||
  !SMTP_FROM
) {
  throw Error('Set PUBLIC_ORIGIN (HTTPS origin only), DATABASE (absolute path), SMTP_URL and SMTP_FROM')
}
// Optional public pages shown in the app's community rules. Reports stay in DATABASE; to be alerted,
// wire policy.reported in your own host (see README, Moderation).
const links = {}
for (const [name, value] of [
  ['terms', process.env.TELLSQUAD_TERMS_URL],
  ['privacy', process.env.TELLSQUAD_PRIVACY_URL],
])
  if (value) {
    if (!/^https?:\/\//i.test(value) || !URL.canParse(value))
      throw Error('TELLSQUAD_' + name.toUpperCase() + '_URL must be an http(s) URL')
    links[name] = value
  }
const smtp = nodemailer.createTransport(SMTP_URL)
const inbox = openInbox(
  DATABASE,
  async (to, code) => {
    await smtp.sendMail({
      from: SMTP_FROM,
      to,
      subject: 'Sign in to Tellsquad',
      text:
        code +
        ' is your Tellsquad sign-in code for ' +
        PUBLIC_ORIGIN +
        '. It expires in 10 minutes. Never share it.',
    })
  },
  providers(),
  agentTools,
  { links, fileStore: process.env.TELLSQUAD_MCP_FILES === '1' ? fileStore : undefined },
)

createServer({ requestTimeout: 15000 }, async (incoming, out) => {
  try {
    const pathname = incoming.url.split('?')[0]
    const isMcp = pathname === path + '/mcp'
    const action =
      pathname === '/.well-known/oauth-protected-resource/api/tellsquad/v1/mcp'
        ? 'resource'
        : pathname === '/.well-known/oauth-authorization-server/api/tellsquad/oauth/v1'
          ? 'metadata'
          : /^\/api\/tellsquad\/oauth\/v1\/(register|authorize|token)$/.exec(pathname)?.[1]
    if (!action && !isMcp && pathname !== path) {
      out.writeHead(404).end()
      return
    }
    const { method, headers } = incoming
    // Only accept requests from the local reverse proxy. It must overwrite X-Real-IP.
    const ip = headers['x-real-ip']
    if (typeof ip !== 'string' || !isIP(ip)) {
      out.writeHead(400).end()
      return
    }
    const req = new Request(PUBLIC_ORIGIN + incoming.url, {
      method,
      headers,
      ...(method === 'POST' ? { body: Readable.toWeb(incoming), duplex: 'half' } : {}),
    })
    const res = action
      ? inbox.limit(
          'pair:' + action + ':' + ip,
          action === 'register' || (action === 'authorize' && method === 'POST') ? 20 : 120,
        )
        ? await pairing(req, PUBLIC_ORIGIN, 'v1', action, inbox.agents)
        : new Response(null, { status: 429 })
      : isMcp
        ? await inbox.handleMcp(req, ip)
        : method === 'GET' && inbox.limit('oauth:' + ip, 30)
          ? await login(req, PUBLIC_ORIGIN + path, inbox.grant)
          : await inbox.handle(req, ip)
    out.writeHead(res.status, Object.fromEntries(res.headers)).end(Buffer.from(await res.arrayBuffer()))
  } catch {
    out.writeHead(500).end()
  }
}).listen(Number(PORT), '127.0.0.1')

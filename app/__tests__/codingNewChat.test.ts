import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createApi } from '../src/api'
import { codingNewChatCacheKeys, codingNewChatDisabled, CODING_NEW_CHAT_COMMAND } from '../src/codingNewChat'

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response
}

describe('coding workspace header New chat', () => {
  it('starts a fresh harness conversation through the existing chat session protocol', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fetchImpl = jest.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return jsonResponse(200, { userMessageId: '', replyMessageId: null })
    }) as unknown as typeof fetch
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => 'bix_test', onUnauthorized: jest.fn(), fetchImpl })

    await expect(api.startCodingNewChat('coding_workspace:ws-1')).resolves.toEqual({ userMessageId: '', replyMessageId: null })

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://example.test/api/mobile/chats/coding_workspace%3Aws-1/messages')
    expect(calls[0].init.method).toBe('POST')
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ text: CODING_NEW_CHAT_COMMAND })
    expect(String(calls[0].init.body)).not.toContain('session')
  })

  it('is off during a run, a send, unsent work or an empty transcript, and on for a coding chat with history', () => {
    const base = { coding: true, activeRun: false, sending: false, queued: 0, failed: 0, empty: false, starting: false }
    expect(codingNewChatDisabled(base)).toBe(false)
    expect(codingNewChatDisabled({ ...base, coding: false })).toBe(true)
    expect(codingNewChatDisabled({ ...base, activeRun: true })).toBe(true)
    expect(codingNewChatDisabled({ ...base, sending: true })).toBe(true)
    expect(codingNewChatDisabled({ ...base, queued: 1 })).toBe(true)
    expect(codingNewChatDisabled({ ...base, failed: 1 })).toBe(true)
    expect(codingNewChatDisabled({ ...base, empty: true })).toBe(true)
    expect(codingNewChatDisabled({ ...base, starting: true })).toBe(true)
  })

  it('invalidates only this chat transcript and its unsent local copies', () => {
    expect(codingNewChatCacheKeys('coding_workspace:ws-1')).toEqual(['chat:coding_workspace:ws-1', 'failed:coding_workspace:ws-1', 'queue:coding_workspace:ws-1'])
    expect(codingNewChatCacheKeys('coding_workspace:ws-1', 'old-session')).toEqual([
      'chat:coding_workspace:ws-1:old-session',
      'chat:coding_workspace:ws-1',
      'failed:coding_workspace:ws-1',
      'queue:coding_workspace:ws-1',
    ])
  })

  it('wires an accessible header action for coding chats, not just Hermes and OpenClaw', () => {
    const source = readFileSync(join(__dirname, '../app/chat/[key].tsx'), 'utf8')
    expect(source).toContain("accessibilityLabel={t('sessions.new')}")
    expect(source).toContain('coding || session || type === \'hermes\' || type === \'openclaw\'')
    expect(source).toContain('api.startCodingNewChat(key)')
    expect(source).toContain('codingNewChatDisabled(')
  })
})

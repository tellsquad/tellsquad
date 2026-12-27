import { ApiError, absoluteUrl, codingAttachmentText, createApi, isOwnUrl, xhrFetch } from '../src/api'
import { routeForPush } from '../src/pushRoute'

function jsonResponse(status: number, body: unknown): Response {
  const text = body === undefined ? '' : JSON.stringify(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  } as unknown as Response
}

function setup(responses: Response[], token: string | null = 'bix_test') {
  const calls: { url: string; init: RequestInit }[] = []
  let current = token
  const onUnauthorized = jest.fn(() => {
    current = null
  })
  const fetchImpl = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const r = responses.shift()
    if (!r) throw new Error('no response queued')
    return r
  }) as unknown as typeof fetch
  const api = createApi({ baseUrl: 'https://example.test', getToken: () => current, onUnauthorized, fetchImpl })
  return { api, calls, onUnauthorized }
}

describe('api client', () => {
  it('opts into immediate group delivery only for the selected send', async () => {
    const { api, calls } = setup(Array.from({ length: 4 }, () => jsonResponse(202, { turnId: 'turn' })))
    await api.sendGroup('g', 'later', 'normal')
    await api.sendGroup('g', 'now', 'same-id', true)
    await api.sendQueuedGroupNow('g', 'row')
    await api.sendGroupFiles('g', [{ name: 'pic.png', uri: 'file:///pic.png', type: 'image/png', size: 20 }], 'caption', 'upload', true)
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ queue: true })
    expect(JSON.parse(String(calls[1].init.body))).toMatchObject({ queue: false, sendId: 'same-id' })
    expect(calls.map((c) => c.url.split('/groups/g/')[1])).toEqual(['messages', 'messages?now=1', 'queued/row', 'attachments?now=1'])
  })

  it('does not answer a read made after a send with a poll that set off before it', async () => {
    let releasePoll: (r: Response) => void = () => undefined
    const calls: string[] = []
    const fetchImpl = jest.fn(async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url.replace('https://example.test', '')}`)
      if (calls.length === 1) return new Promise<Response>((resolve) => (releasePoll = resolve))
      if (init.method === 'POST') return jsonResponse(200, { userMessageId: 'u1', replyMessageId: 'r1' })
      return jsonResponse(200, { messages: [{ id: 'u1' }], busy: true })
    }) as unknown as typeof fetch
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => 'bix_test', onUnauthorized: jest.fn(), fetchImpl })
    const poll = api.chatMessages('instance:1')
    await api.sendChat('instance:1', 'hello')
    // The reload after the send: its own request, not the poll still on its way.
    const reload = api.chatMessages('instance:1')
    releasePoll(jsonResponse(200, { messages: [], busy: false }))
    await expect(reload).resolves.toEqual({ messages: [{ id: 'u1' }], busy: true })
    await expect(poll).resolves.toEqual({ messages: [], busy: false })
    expect(calls.filter((c) => c.startsWith('GET'))).toHaveLength(2)
  })

  it('hands back the very same object when a poll brings nothing new', async () => {
    const tagged = (status: number, body: unknown): Response =>
      ({ ...jsonResponse(status, body), headers: { get: (h: string) => (h.toLowerCase() === 'etag' ? '"v1"' : null) } }) as unknown as Response
    const { api, calls } = setup([tagged(200, { bots: [{ key: 'a' }] }), tagged(304, undefined), jsonResponse(200, { bots: [{ key: 'b' }] })])
    const first = await api.bots()
    const second = await api.bots()
    // Not merely equal: the same object, so a screen can skip the redraw and the save.
    expect(second).toBe(first)
    expect((calls[1].init.headers as Record<string, string>)['If-None-Match']).toBe('"v1"')
    const third = await api.bots()
    expect(third).not.toBe(first)
    expect(third).toEqual({ bots: [{ key: 'b' }] })
  })

  it('reuses a fresh visible list for badges until expiry, a write, or an account change', async () => {
    let token = 'first'
    const tagged = { ...jsonResponse(200, { bots: [] }), headers: { get: () => '"tag"' } } as unknown as Response
    const fetchImpl = jest.fn().mockResolvedValue(tagged)
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => token, onUnauthorized: jest.fn(), fetchImpl })
    const clock = jest.spyOn(Date, 'now').mockReturnValue(1_000)
    try {
      const visible = await api.bots()
      clock.mockReturnValue(9_000)
      expect(await api.bots(true)).toBe(visible)
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      clock.mockReturnValue(13_000)
      await api.bots(true)
      expect(fetchImpl).toHaveBeenCalledTimes(2)
      await api.bots()
      expect(fetchImpl).toHaveBeenCalledTimes(3)
      await api.setGroupRead('group', new Date().toISOString())
      await api.bots(true)
      expect(fetchImpl).toHaveBeenCalledTimes(5)
      token = 'second'
      await api.bots(true)
      expect(fetchImpl).toHaveBeenCalledTimes(6)
      expect(fetchImpl.mock.calls[5][1].headers).not.toHaveProperty('If-None-Match')
    } finally {
      clock.mockRestore()
    }
  })

  it('skips an old badge snapshot when a write completed during the visible poll', async () => {
    let finish!: (response: Response) => void
    const fetchImpl = jest.fn()
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(jsonResponse(200, { groups: [{ id: 'updated' }] }))
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => 'test', onUnauthorized: jest.fn(), fetchImpl })
    const earlier = api.groups()
    await api.setGroupRead('group', new Date().toISOString())
    finish({ ...jsonResponse(200, { groups: [] }), headers: { get: () => '"old"' } } as unknown as Response)
    await earlier
    await expect(api.groups(true)).resolves.toEqual({ groups: [{ id: 'updated' }] })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('refreshes badges while a write is still awaiting its reply', async () => {
    let finish!: (response: Response) => void
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce({ ...jsonResponse(200, { bots: [] }), headers: { get: () => '"old"' } })
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
      .mockResolvedValueOnce(jsonResponse(200, { bots: [{ key: 'new' }] }))
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => 'test', onUnauthorized: jest.fn(), fetchImpl })
    await api.bots()
    const writing = api.setGroupRead('group', new Date().toISOString())
    await expect(api.bots(true)).resolves.toEqual({ bots: [{ key: 'new' }] })
    finish(jsonResponse(200, { ok: true }))
    await writing
  })

  it('shares one request between two screens asking for the same list at once', async () => {
    const { api, calls } = setup([jsonResponse(200, { bots: [{ key: 'a' }] }), jsonResponse(200, { bots: [] })])
    const [a, b] = await Promise.all([api.bots(), api.bots()])
    expect(calls).toHaveLength(1)
    expect(a).toEqual({ bots: [{ key: 'a' }] })
    expect(b).toEqual(a)
    // Once it has answered, the next ask goes out again.
    await expect(api.bots()).resolves.toEqual({ bots: [] })
    expect(calls).toHaveLength(2)
  })

  it.each(['new', 'continue'])('refreshes group messages with an older poll pending after %s', async (action) => {
    let releaseOldPoll!: (response: Response) => void
    const fetchImpl = jest.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { releaseOldPoll = resolve }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(jsonResponse(200, { conversationId: 'new' }))
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => 'test', onUnauthorized: jest.fn(), fetchImpl })
    const oldPoll = api.groupMessages('group')
    if (action === 'new') await api.newGroupSession('group')
    else await api.continueGroupConversation('group', 'new')
    const refresh = api.groupMessages('group')
    releaseOldPoll(jsonResponse(200, { conversationId: 'old' }))
    await expect(oldPoll).resolves.toMatchObject({ conversationId: 'old' })
    await expect(refresh).resolves.toMatchObject({ conversationId: 'new' })
  })

  it('refreshes a saved note and chat preview after editing with older reads pending', async () => {
    const pending: ((response: Response) => void)[] = []
    const older = () => new Promise<Response>((resolve) => pending.push(resolve))
    const updated = { id: 'note-id', note: 'Revised note' }
    const fetchImpl = jest.fn()
      .mockImplementationOnce(older)
      .mockImplementationOnce(older)
      .mockResolvedValueOnce(jsonResponse(200, updated))
      .mockResolvedValueOnce(jsonResponse(200, { files: [updated] }))
      .mockResolvedValueOnce(jsonResponse(200, { fileBots: [{ last: { text: updated.note } }] }))
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => 'test', onUnauthorized: jest.fn(), fetchImpl })
    const oldFiles = api.fileBotFiles('bot-id')
    const oldBots = api.fileBots()
    await expect(api.editFileBotNote('bot-id', updated.id, updated.note)).resolves.toEqual(updated)
    const newFiles = api.fileBotFiles('bot-id')
    const newBots = api.fileBots()
    pending[0](jsonResponse(200, { files: [{ ...updated, note: 'Old note' }] }))
    pending[1](jsonResponse(200, { fileBots: [{ last: { text: 'Old note' } }] }))
    await Promise.all([oldFiles, oldBots])
    await expect(newFiles).resolves.toEqual({ files: [updated] })
    await expect(newBots).resolves.toEqual({ fileBots: [{ last: { text: updated.note } }] })
    expect(fetchImpl).toHaveBeenNthCalledWith(3, 'https://example.test/api/mobile/file-bots/bot-id/notes/note-id',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ text: updated.note }) }))
  })

  it('reuses the held body when the server answers 304 to its tag', async () => {
    const tagged = (status: number, body: unknown, tag: string) =>
      ({ ok: status >= 200 && status < 300, status, headers: { get: (k: string) => (k.toLowerCase() === 'etag' ? tag : null) }, text: async () => (body === undefined ? '' : JSON.stringify(body)) }) as unknown as Response
    const { api, calls } = setup([tagged(200, { bots: [{ key: 'a' }] }, '"t1"'), tagged(304, undefined, '"t1"'), tagged(200, { bots: [] }, '"t2"')])
    await expect(api.bots()).resolves.toEqual({ bots: [{ key: 'a' }] })
    expect((calls[0].init.headers as Record<string, string>)['If-None-Match']).toBeUndefined()
    await expect(api.bots()).resolves.toEqual({ bots: [{ key: 'a' }] })
    expect((calls[1].init.headers as Record<string, string>)['If-None-Match']).toBe('"t1"')
    await expect(api.bots()).resolves.toEqual({ bots: [] })
  })

  it('sends the bearer token', async () => {
    const { api, calls } = setup([jsonResponse(200, { bots: [] })])
    await expect(api.bots()).resolves.toEqual({ bots: [] })
    expect(calls[0].url).toBe('https://example.test/api/mobile/bots')
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer bix_test')
  })

  it('reuses a coding upload when its run was refused and retries with the original file name', async () => {
    const path = '/workspace/chat-inbox/' + 'a'.repeat(32) + '/p.png'
    const { api, calls } = setup([jsonResponse(200, { path, receipt: 'receipt' }), jsonResponse(409, { error: 'turn_in_progress' }), jsonResponse(202, { userMessageId: 'u', replyMessageId: 'r' })])
    const file = { uri: 'file:///p.png', name: 'p.png', type: 'image/png', size: 8 }
    await expect(api.sendChatFile('coding_workspace:w', file, '')).rejects.toThrow()
    await expect(api.sendChatFile('coding_workspace:w', JSON.parse(JSON.stringify(file)), 'describe')).resolves.toMatchObject({ codingAttachmentPath: path })
    expect(calls.map((c) => c.url.split('/').pop())).toEqual(['coding-file', 'messages', 'messages'])
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ text: 'p.png', codingAttachment: { path, name: 'p.png', receipt: 'receipt' } })
    expect(JSON.parse(String(calls[2].init.body))).toMatchObject({ text: 'describe' })
  })

  it('passes a durable coding replay acknowledgement and its original IDs to the chat', async () => {
    const path = '/workspace/chat-inbox/' + 'b'.repeat(32) + '/p.png'
    const ack = { userMessageId: 'previous', replyMessageId: 'run', replayed: true }
    const { api } = setup([jsonResponse(200, { path, receipt: 'receipt' }), jsonResponse(202, ack)])
    const file = { uri: 'file:///p.png', name: 'p.png', type: 'image/png', size: 8 }
    await expect(api.sendChatFile('coding_workspace:w', file, '')).resolves.toEqual({ ...ack, codingAttachmentPath: path })
  })

  it('reuses the staging request ID after losing the upload response', async () => {
    const file = { uri: 'file:///p.png', name: 'p.png', type: 'image/png', size: 8 }
    const first = setup([])
    await expect(first.api.sendChatFile('coding_workspace:w', file, '')).rejects.toMatchObject({ status: 0 })
    const serialized = JSON.stringify(file)
    const retried = JSON.parse(serialized)
    const requestId = retried.codingUpload.requestId
    expect(requestId).toMatch(/^[a-z0-9-]+$/)
    expect(serialized).not.toContain('bix_test')
    const second = setup([jsonResponse(200, { path: '/saved', receipt: 'receipt' }), jsonResponse(202, { userMessageId: 'u', replyMessageId: 'r' })])
    await second.api.sendChatFile('coding_workspace:w', retried, '')
    for (const call of [first.calls[0], second.calls[0]]) {
      expect((call.init.body as FormData).get('uploadId')).toBe(requestId)
    }
  })

  it('can reconcile a quote-only attachment after the response is lost', async () => {
    const path = '/workspace/chat-inbox/' + 'b'.repeat(32) + '/quote.png'
    const { api, calls } = setup([jsonResponse(200, { path, receipt: 'receipt' })])
    const file = { uri: 'file:///quote.png', type: 'image/png', name: 'quote.png', size: 8 }
    const caption = '> Bot: describe this\n\n'
    await expect(api.sendChatFile('coding_workspace:w', file, caption)).rejects.toMatchObject({ status: 0 })
    const request = JSON.parse(String(calls[1].init.body))
    expect(request.text).toBe('> Bot: describe this')
    expect(request.text).toBe(codingAttachmentText(caption, file.name))
    expect(JSON.parse(JSON.stringify(file)).codingUpload.path).toBe(path)
  })

  it('rejects an overlong caption before saving the file', async () => {
    const { api, calls } = setup([])
    const file = { uri: 'file:///p.png', type: 'image/png', name: 'p.png', size: 8 }
    await expect(api.sendChatFile('coding_workspace:w', file, 'x'.repeat(10001))).rejects.toMatchObject({ code: 'message_too_long' })
    expect(calls).toHaveLength(0)
  })

  it('sends a file as multipart with its caption and no JSON content type', async () => {
    const { api, calls } = setup([jsonResponse(202, { userMessageId: 'u', replyMessageId: 'r' })])
    await expect(api.sendChatFile('instance:abc', { uri: 'file:///p.jpg', name: 'p.jpg', type: 'image/jpeg', size: 10 }, 'look')).resolves.toEqual({
      userMessageId: 'u',
      replyMessageId: 'r',
    })
    expect(calls[0].url).toBe('https://example.test/api/mobile/chats/instance%3Aabc/attachments')
    const headers = calls[0].init.headers as Record<string, string>
    expect(headers['Content-Type']).toBeUndefined()
    expect(headers.Authorization).toBe('Bearer bix_test')
    expect(calls[0].init.body).toBeInstanceOf(FormData)
    expect((calls[0].init.body as FormData).get('message')).toBe('look')
  })

  it('marks a held file of a shared batch, and only that', async () => {
    const { api, calls } = setup([jsonResponse(202, { userMessageId: 'u', replyMessageId: null }), jsonResponse(202, { userMessageId: 'v', replyMessageId: 'r' })])
    const f = { uri: 'file:///a.pdf', name: 'a.pdf', type: 'application/pdf', size: 10 }
    await api.sendChatFile('instance:abc', f, '', { id: 'sbatch-0001', hold: true })
    await api.sendChatFile('instance:abc', f, 'compare', { id: 'sbatch-0001', hold: false })
    expect((calls[0].init.body as FormData).get('hold')).toBe('1')
    expect((calls[0].init.body as FormData).get('batch')).toBe('sbatch-0001')
    expect((calls[1].init.body as FormData).get('hold')).toBeNull()
    expect((calls[1].init.body as FormData).get('batch')).toBe('sbatch-0001')
  })

  it('sends uploads through uploadImpl, not the global fetch', async () => {
    const fetchImpl = jest.fn() as unknown as typeof fetch
    const uploadImpl = jest.fn(async () => jsonResponse(202, { userMessageId: 'u', replyMessageId: null })) as unknown as typeof fetch
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => 'bix_t', onUnauthorized: jest.fn(), fetchImpl, uploadImpl })
    await api.sendChatFile('instance:abc', { uri: 'file:///a.txt', name: 'a.txt', type: 'text/plain', size: 1 }, '')
    expect(uploadImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('xhrFetch sends with XMLHttpRequest and reports status and body', async () => {
    const sent: { method?: string; url?: string; headers: Record<string, string>; body?: unknown } = { headers: {} }
    class FakeXhr {
      status = 0
      responseText = ''
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      ontimeout: (() => void) | null = null
      open(m: string, u: string) {
        sent.method = m
        sent.url = u
      }
      setRequestHeader(k: string, v: string) {
        sent.headers[k] = v
      }
      abort() {}
      send(b: unknown) {
        sent.body = b
        this.status = 413
        this.responseText = '{"error":"file_too_large"}'
        this.onload?.()
      }
    }
    const orig = global.XMLHttpRequest
    global.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest
    try {
      const form = new FormData()
      const res = await xhrFetch('https://example.test/x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: form })
      expect(sent).toMatchObject({ method: 'POST', url: 'https://example.test/x', headers: { Authorization: 'Bearer t' } })
      expect(sent.body).toBe(form)
      expect(res.ok).toBe(false)
      expect(res.status).toBe(413)
      expect(await res.text()).toBe('{"error":"file_too_large"}')
    } finally {
      global.XMLHttpRequest = orig
    }
  })

  it('drops an answer that arrives after sign-out', async () => {
    let current: string | null = 'bix_old'
    let release!: (r: Response) => void
    const fetchImpl = jest.fn(() => new Promise<Response>((r) => (release = r))) as unknown as typeof fetch
    const onUnauthorized = jest.fn()
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => current, onUnauthorized, fetchImpl })
    const pending = api.groups()
    current = null
    release(jsonResponse(200, { groups: [{ id: 'g', name: 'old account' }] }))
    await expect(pending).rejects.toMatchObject({ status: 401, code: 'signed_out' })
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('on 401 calls onUnauthorized and throws', async () => {
    const { api, onUnauthorized } = setup([jsonResponse(401, { error: 'unauthorized' })])
    await expect(api.bots()).rejects.toMatchObject({ status: 401, code: 'unauthorized' })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(onUnauthorized).toHaveBeenCalledWith('bix_test')
  })

  it('reports the token the rejected request carried, not the current one', async () => {
    let current: string | null = 'bix_old'
    let release!: (r: Response) => void
    const fetchImpl = jest.fn(() => new Promise<Response>((r) => (release = r))) as unknown as typeof fetch
    const onUnauthorized = jest.fn()
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => current, onUnauthorized, fetchImpl })
    const pending = api.bots()
    current = 'bix_new' // the user signed in again while the old call was in flight
    release(jsonResponse(401, { error: 'unauthorized' }))
    await expect(pending).rejects.toMatchObject({ status: 401 })
    expect(onUnauthorized).toHaveBeenCalledWith('bix_old')
  })

  it('with no token signs out without calling the server', async () => {
    const { api, calls, onUnauthorized } = setup([], null)
    await expect(api.groups()).rejects.toBeInstanceOf(ApiError)
    expect(calls).toHaveLength(0)
    expect(onUnauthorized).toHaveBeenCalled()
  })

  it('token exchange is unauthenticated and a 401 there does not sign out', async () => {
    const { api, calls, onUnauthorized } = setup([jsonResponse(200, { token: 'bix_new' })], null)
    await expect(api.exchangeCode('c0de', 'verifier')).resolves.toEqual({ token: 'bix_new' })
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBeUndefined()
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ code: 'c0de', code_verifier: 'verifier' })
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('maps invalid_grant to the retry message', async () => {
    const { api } = setup([jsonResponse(400, { error: 'invalid_grant' })], null)
    await expect(api.exchangeCode('used', 'v')).rejects.toMatchObject({ code: 'invalid_grant', message: 'Sign-in expired, try again.' })
  })

  it('is polite about 429', async () => {
    const { api } = setup([jsonResponse(429, { error: 'rate_limited' })])
    await expect(api.sendChat('instance:x', 'hi')).rejects.toMatchObject({ status: 429, message: expect.stringContaining('Too many requests') })
  })

  it('prefers the server message', async () => {
    const { api } = setup([jsonResponse(400, { error: 'no_webhook', message: 'This bot has no webhook URL.' })])
    await expect(api.sendChat('inbox_bot:x', 'hi')).rejects.toMatchObject({ message: 'This bot has no webhook URL.' })
  })

  it('turns a network failure into status 0', async () => {
    const fetchImpl = jest.fn(async () => {
      throw new TypeError('Network request failed')
    }) as unknown as typeof fetch
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => 'bix_t', onUnauthorized: jest.fn(), fetchImpl, retryDelaysMs: [0, 0] })
    await expect(api.bots()).rejects.toMatchObject({ status: 0, code: 'network' })
    // A read is tried three times before giving up.
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('tries a read again when the connection drops once', async () => {
    let calls = 0
    const fetchImpl = jest.fn(async () => {
      if (++calls === 1) throw new TypeError('Network request failed')
      return jsonResponse(200, { bots: [] })
    }) as unknown as typeof fetch
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => 'bix_t', onUnauthorized: jest.fn(), fetchImpl, retryDelaysMs: [0, 0] })
    await expect(api.bots()).resolves.toMatchObject({ bots: [] })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('refuses a 200 that is not JSON (a Wi-Fi or proxy page), instead of passing on an empty list', async () => {
    for (const body of ['<html><body>Sign in to Wi-Fi</body></html>', '', '"just a string"', '[]']) {
      const fetchImpl = jest.fn(async () => new Response(body, { status: 200, headers: { 'Content-Type': 'text/html' } })) as unknown as typeof fetch
      const api = createApi({ baseUrl: 'https://example.test', getToken: () => 'bix_t', onUnauthorized: jest.fn(), fetchImpl, retryDelaysMs: [] })
      await expect(api.bots()).rejects.toMatchObject({ status: 0, code: 'bad_response' })
    }
  })

  it('never sends a write twice after a dropped connection', async () => {
    const fetchImpl = jest.fn(async () => {
      throw new TypeError('Network request failed')
    }) as unknown as typeof fetch
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => 'bix_t', onUnauthorized: jest.fn(), fetchImpl, retryDelaysMs: [0, 0] })
    await expect(api.sendChat('instance:x', 'hi')).rejects.toMatchObject({ status: 0, code: 'network' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('does not retry with the old token after signing out during the wait', async () => {
    let token: string | null = 'bix_t'
    const fetchImpl = jest.fn(async () => {
      throw new TypeError('Network request failed')
    }) as unknown as typeof fetch
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => token, onUnauthorized: jest.fn(), fetchImpl, retryDelaysMs: [20, 20] })
    const pending = api.bots()
    setTimeout(() => {
      token = 'bix_other'
    }, 5)
    await expect(pending).rejects.toMatchObject({ status: 401, code: 'signed_out' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('stops trying a read once signed out', async () => {
    let token: string | null = 'bix_t'
    const fetchImpl = jest.fn(async () => {
      token = null
      throw new TypeError('Network request failed')
    }) as unknown as typeof fetch
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => token, onUnauthorized: jest.fn(), fetchImpl, retryDelaysMs: [0, 0] })
    await expect(api.bots()).rejects.toMatchObject({ status: 0 })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('encodes chat keys in the path', async () => {
    const { api, calls } = setup([jsonResponse(200, { messages: [], busy: false })])
    await api.chatMessages('instance:0f7c2d1e-0000-4000-8000-000000000000:writer')
    expect(calls[0].url).toBe('https://example.test/api/mobile/chats/instance%3A0f7c2d1e-0000-4000-8000-000000000000%3Awriter/messages')
  })
})

describe('helpers', () => {
  it('absolutises site-relative attachment URLs', () => {
    expect(absoluteUrl('https://x.test', '/a/b.png')).toBe('https://x.test/a/b.png')
    expect(absoluteUrl('https://x.test', 'https://cdn.test/c.png')).toBe('https://cdn.test/c.png')
  })

  it('only treats our own server as safe for the bearer token', () => {
    expect(isOwnUrl('https://x.test', 'https://x.test/api/instances/1/chat/media?path=a.png')).toBe(true)
    expect(isOwnUrl('https://x.test/', 'https://X.test/a')).toBe(true)
    expect(isOwnUrl('https://x.test', 'https://x.test.evil.com/a')).toBe(false)
    expect(isOwnUrl('https://x.test', 'https://x.testing/a')).toBe(false)
    expect(isOwnUrl('https://x.test', 'http://x.test/a')).toBe(false)
    expect(isOwnUrl('https://x.test', 'https://cdn.test/c.png')).toBe(false)
  })

  it('routes push taps', () => {
    expect(routeForPush({ type: 'alert', alertId: 'a', key: 'inbox_bot:b' })).toBe('/chat/inbox_bot%3Ab')
    expect(routeForPush({ type: 'alert', alertId: 'a' })).toBe('/')
    // A friend request opens New friends.
    expect(routeForPush({ type: 'friends' })).toBe('/friend-requests')
    expect(routeForPush({ type: 'chat', key: 'instance:abc' })).toBe('/chat/instance%3Aabc')
    // A reply opens the session that answered.
    expect(routeForPush({ type: 'chat', key: 'instance:abc', session: 's 2' })).toBe('/chat/instance%3Aabc?session=s%202')
    expect(routeForPush({ type: 'group', groupId: 'g1' })).toBe('/group/g1')
    expect(routeForPush(undefined)).toBe('/')
  })
})

describe('a response that stalls after its headers', () => {
  it('times out instead of hanging, so polling can carry on', async () => {
    // Headers arrive, the body never does (a Mac waking from sleep).
    const fetchImpl = jest.fn(async () => ({ ok: true, status: 200, text: () => new Promise<string>(() => undefined) }) as unknown as Response)
    const api = createApi({
      baseUrl: 'https://example.test',
      getToken: () => 'bix_t',
      onUnauthorized: jest.fn(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timeoutMs: 50,
      retryDelaysMs: [],
    })
    await expect(api.me()).rejects.toMatchObject({ code: 'network' })
  })
})

describe('send ids', () => {
  it('makes ids the server accepts, different each time', () => {
    const { newSendId } = jest.requireActual('../src/api') as typeof import('../src/api')
    const ids = Array.from({ length: 50 }, () => newSendId())
    expect(new Set(ids).size).toBe(50)
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
  })
})

describe('to-do files', () => {
  const file = (name: string) => ({ uri: `file:///${name}`, name, type: 'text/plain', size: 3 })
  it('sends each file as the account that started the batch and stops when it changes', async () => {
    let current: string | null = 'bix_a'
    const sent: string[] = []
    const fetchImpl = jest.fn(async (_url: string, init: RequestInit) => {
      sent.push(String((init.headers as Record<string, string>).Authorization))
      current = 'bix_b' // another account signs in while the first file is uploading
      return { ok: true, status: 200, text: async () => JSON.stringify({ ids: ['f'] }) } as unknown as Response
    }) as unknown as typeof fetch
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => current, onUnauthorized: jest.fn(), fetchImpl })
    const onFail = jest.fn()
    await expect(api.addTodoFiles('g1', 'c1', [file('a.txt'), file('b.txt')], onFail)).rejects.toMatchObject({ status: 401 })
    expect(sent).toEqual(['Bearer bix_a'])
    expect(onFail).not.toHaveBeenCalled()
  })
  it('reports a failed file and carries on with the rest', async () => {
    const { api, calls } = setup([jsonResponse(500, { error: 'boom' }), jsonResponse(200, { ids: ['f2'] })])
    const onFail = jest.fn()
    await api.addTodoFiles('g1', 'c1', [file('a.txt'), file('b.txt')], onFail)
    expect(calls).toHaveLength(2)
    expect(onFail).toHaveBeenCalledTimes(1)
    expect(onFail.mock.calls[0][0]).toMatchObject({ name: 'a.txt' })
  })
  it('sends nothing when another account signed in after the files were picked', async () => {
    let current: string | null = 'bix_a'
    const fetchImpl = jest.fn() as unknown as typeof fetch
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => current, onUnauthorized: jest.fn(), fetchImpl })
    const asOf = api.session() // the picker opens
    current = 'bix_b'
    await expect(api.addTodoFiles('g1', 'c1', [file('a.txt')], jest.fn(), asOf)).rejects.toMatchObject({ status: 401 })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('does not report a failed file once the account has changed', async () => {
    let current: string | null = 'bix_a'
    const fetchImpl = jest.fn(async () => {
      current = 'bix_b'
      return { ok: false, status: 500, text: async () => JSON.stringify({ error: 'boom' }) } as unknown as Response
    }) as unknown as typeof fetch
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => current, onUnauthorized: jest.fn(), fetchImpl })
    const onFail = jest.fn()
    await expect(api.addTodoFiles('g1', 'c1', [file('a.txt'), file('b.txt')], onFail)).rejects.toMatchObject({ status: 401 })
    expect(onFail).not.toHaveBeenCalled()
  })
})

describe('uploads stop when the account changes while the file is read', () => {
  // The Mac app reads a picked file with fetch(blob:) before posting it: switch accounts during that read.
  const { Platform } = jest.requireActual<typeof import('react-native')>('react-native')
  const os = Object.getOwnPropertyDescriptor(Platform, 'OS')
  let current: string | null
  let realFetch: typeof fetch
  beforeEach(() => {
    current = 'bix_a'
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'web' })
    realFetch = global.fetch
    global.fetch = jest.fn(async () => {
      current = 'bix_b'
      return { blob: async () => new Blob(['abc']) }
    }) as unknown as typeof fetch
  })
  afterEach(() => {
    global.fetch = realFetch
    if (os) Object.defineProperty(Platform, 'OS', os)
  })
  const file = { uri: 'blob:a', name: 'a.txt', type: 'text/plain', size: 3 }
  const make = () => {
    const fetchImpl = jest.fn() as unknown as typeof fetch
    return { fetchImpl, api: createApi({ baseUrl: 'https://example.test', getToken: () => current, onUnauthorized: jest.fn(), fetchImpl }) }
  }
  it.each([
    ['chat attachment', (api: ReturnType<typeof createApi>) => api.sendChatFile('instance:1', file, 'hi')],
    ['file bot file', (api: ReturnType<typeof createApi>) => api.uploadFileBotFile('fb1', file)],
    ['group files', (api: ReturnType<typeof createApi>) => api.sendGroupFiles('g1', [file], 'hi')],
    ['voice note', (api: ReturnType<typeof createApi>) => api.transcribe('bot:1', 'blob:v')],
  ])('%s', async (_name, run) => {
    const { api, fetchImpl } = make()
    await expect(run(api)).rejects.toMatchObject({ status: 401 })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

it('a file-bot batch keeps the sign-in it started with', async () => {
  let current: string | null = 'bix_a'
  const fetchImpl = jest.fn() as unknown as typeof fetch
  const api = createApi({ baseUrl: 'https://example.test', getToken: () => current, onUnauthorized: jest.fn(), fetchImpl })
  const asOf = api.session()
  current = 'bix_b'
  await expect(api.uploadFileBotFile('fb1', { uri: 'file:///b.txt', name: 'b.txt', type: 'text/plain', size: 3 }, undefined, asOf)).rejects.toMatchObject({ status: 401 })
  expect(fetchImpl).not.toHaveBeenCalled()
})

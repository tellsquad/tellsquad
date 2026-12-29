import type { BlockedPerson, FriendsList, FriendState, PersonCard } from './types'
import { launchReportBody, type ReportReason } from './moderation'
import type { AlertFilter, AlertList, BotList, MiniAppDetail, MiniAppSummary, ChatFile, ChatTranscript, CreatedInboxBot, FileBot, FileBotFile, GroupCheck, GroupConversation, GroupListItem, GroupMessage, GroupPerson, GroupTranscript, InvitePreview, Me, PickedFile, PushRule, QuietSettings, SendChatResult, SessionItem, SourceType } from './types'
import { Platform } from 'react-native'
import { uploadTimeoutMs } from './pickFile'
import { CODING_NEW_CHAT_COMMAND } from './codingNewChat'
import { t } from './i18n'
import { periodStart, type MiniAppAction } from '../shared/miniApp'
import type { MessageKey } from './locales/en'

/** Every failed call surfaces as this. `status` 0 means the request never got an answer. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

// A receipt-store refusal happens before this send runs. Other server failures may follow a write.
export function sendOutcomeUncertain(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false
  if (error.status === 503 && error.code === 'try_again') return false
  return error.status === 0 || error.status >= 500 || error.code === 'send_in_doubt'
}

// Matches MAX_IDS on POST /api/mobile/sends.
const MAX_RECEIPTS_PER_REQUEST = 50

const FRIENDLY: Record<string, MessageKey> = {
  invalid_logo: 'logo.invalid',
  invalid_grant: 'error.signInExpired',
  rate_limited: 'error.rateLimited',
  not_found: 'error.notFound',
  unauthorized: 'error.signedOut',
  message_too_long: 'error.messageTooLong',
  no_webhook: 'error.noWebhook',
  not_chattable: 'error.notChattable',
  invalid_webhook_url: 'error.invalidWebhook',
  invalid_push_token: 'error.invalidPushToken',
  not_friends: 'error.notFriends',
  secret_file: 'error.secretFile',
  group_full: 'error.groupFull',
  handle_taken: 'error.handleTaken',
  invalid_handle: 'error.invalidHandle',
}

export function friendlyMessage(status: number, code: string, serverMessage?: string): string {
  // Said in the app's language: the server's wording for it is English only.
  if (status === 503 && code === 'try_again') return t('error.server')
  if (code === 'send_in_doubt') return t('error.sendInDoubt')
  if (code === 'incomplete_file_batch') return t('error.incompleteFileBatch')
  if (serverMessage) return serverMessage
  if (status === 429) return t(FRIENDLY.rate_limited)
  if (FRIENDLY[code]) return t(FRIENDLY[code])
  if (status >= 500) return t('error.server')
  return t('error.requestFailed', { code: code || status })
}

export interface ApiOptions {
  baseUrl: string
  getToken: () => string | null
  /**
   * Called on a 401 for an authenticated call, with the token that request carried (null when
   * there was none). The app clears the session only if that token is still the current one, so a
   * late 401 from an old session cannot sign out a newer one.
   */
  onUnauthorized: (usedToken: string | null) => void
  onGroupList?: (groups: GroupListItem[], write: (id: string, at: string, allowEarlier?: boolean) => Promise<unknown>) => void
  fetchImpl?: typeof fetch
  /** Used for file uploads; defaults to fetchImpl when given, else XMLHttpRequest. */
  uploadImpl?: typeof fetch
  timeoutMs?: number
  /**
   * Waits before each extra try of a read (GET) whose connection failed. A phone on a
   * patchy link (a train, a lift, a long route abroad) often loses one request and not
   * the next, so a read is tried again before "No connection" is shown. Writes are never
   * tried twice: the first may have arrived.
   */
  retryDelaysMs?: number[]
}

/** A read tried again waits at most this long per try, so three tries stay near a minute. */
const READ_TRY_TIMEOUT_MS = 20_000
const READ_RETRY_DELAYS_MS = [1_000, 2_500]

/**
 * fetch over React Native's XMLHttpRequest, for multipart uploads. The global
 * fetch in this Expo version is expo/fetch, which cannot send a
 * { uri, name, type } FormData part (it throws "Unsupported FormDataPart
 * implementation" before any request is made). React Native's own XHR reads
 * such a part straight from disk.
 */
export const xhrFetch: typeof fetch = (input, init) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(init?.method ?? 'GET', String(input))
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) xhr.setRequestHeader(k, v)
    xhr.onload = () => {
      const text = typeof xhr.responseText === 'string' ? xhr.responseText : ''
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, text: async () => text } as Response)
    }
    xhr.onerror = () => reject(new TypeError('Network request failed'))
    xhr.ontimeout = () => reject(new TypeError('Network request timed out'))
    const signal = init?.signal
    if (signal) {
      if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'))
      signal.addEventListener('abort', () => {
        xhr.abort()
        reject(new DOMException('Aborted', 'AbortError'))
      })
    }
    xhr.send((init?.body ?? null) as XMLHttpRequestBodyInit | null)
  })

export const MAX_SEND_TEXT = 10_000

/** A message's own id for the server: made once, kept through every retry. */
export function newSendId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 6)}`
}
/** Used for the local bubble and the server message so a lost response can be reconciled. */
export function codingAttachmentText(caption: string, name: string): string {
  return caption.trim() || name.slice(0, 255).trim() || '📎'
}

export type Api = ReturnType<typeof createApi>
export type ApiSession = { current: () => boolean }

export function createApi(opts: ApiOptions) {
  const doFetch = opts.fetchImpl ?? fetch
  const doUpload = opts.uploadImpl ?? opts.fetchImpl ?? xhrFetch
  const timeoutMs = opts.timeoutMs ?? 30_000
  const retryDelays = opts.retryDelaysMs ?? READ_RETRY_DELAYS_MS

  /**
   * One file part. The phone's FormData reads a { uri, name, type } part straight from disk;
   * a browser (the Mac app) sends that object as the text "[object Object]", so there the
   * file is read into a Blob first.
   */
  /** Returns the file's size when it becomes known here (web reads it into a Blob), for the upload's time allowance. */
  async function appendFile(form: FormData, file: { uri: string; name: string; type: string }): Promise<number | null> {
    if (Platform.OS === 'web') {
      const blob = await (await fetch(file.uri)).blob()
      form.append('file', blob, file.name)
      return blob.size
    }
    form.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob)
    return null
  }

  /**
   * The last body of each polled GET and its tag: the server answers an unchanged screen with
   * an empty 304 and the body is reused (a slow route from China paid for the full transcript on
   * every poll). Kept per token, so another account never reads it; bounded.
   * An unchanged answer is also handed back as the very same object as last time, so a screen
   * can tell "nothing new" at a glance and neither redraws nor saves its copy again. Screens
   * treat an answer as read-only (they copy before they change anything).
   */
  const held = new Map<string, { tag: string; text: string; token: string | null; data?: unknown; validatedAt?: number; writeVersion?: number }>()

  // Two screens asking for the same list at once (Chats and the tab badges both read /bots)
  // share one request instead of making the server build it twice.
  const inflightGets = new Map<string, Promise<unknown>>()
  const getOrder = new Map<string, number>()
  let getCount = 0
  let writeVersion = 0
  let pendingWrites = 0

  // The badge timer can reuse a list just loaded by its visible screen. User-facing refreshes
  // still go to the server, and reads begun before a completed write cannot qualify.
  function readList<T>(path: string, forBadge: boolean): Promise<T> {
    const token = opts.getToken()
    const entry = held.get(path)
    if (forBadge && !pendingWrites && token && entry?.token === token && entry.data && entry.writeVersion === writeVersion &&
        entry.validatedAt !== undefined && Date.now() >= entry.validatedAt && Date.now() - entry.validatedAt < 12_000 &&
        !inflightGets.has(`${token} ${path}`)) return Promise.resolve(entry.data as T)
    return request<T>('GET', path)
  }

  function request<T>(method: string, path: string, body?: unknown, auth = true, timeout = timeoutMs, extraHeaders?: Record<string, string>): Promise<T> {
    // A read asked for after a write has finished must show that write: it never joins a read
    // that set off before it. A poll still on its way when a message was sent used to answer the
    // reload after the send, so the reply's "typing" was dropped until the next poll.
    if (method !== 'GET') {
      pendingWrites++
      return requestOnce<T>(method, path, body, auth, timeout, extraHeaders).finally(() => {
        pendingWrites--
        writeVersion++
        inflightGets.clear()
      })
    }
    const key = `${auth ? (opts.getToken() ?? '') : '-'} ${path}`
    const running = inflightGets.get(key)
    if (running) return running as Promise<T>
    const p = requestOnce<T>(method, path, body, auth, timeout).finally(() => {
      if (inflightGets.get(key) === p) inflightGets.delete(key)
    })
    inflightGets.set(key, p)
    return p
  }

  async function changeGroupConversation<T>(id: string, action: string): Promise<T> {
    const groupPath = `/api/mobile/groups/${enc(id)}`
    // The first poll after the switch gets a new response: a write clears the reads on their way.
    return request<T>('POST', `${groupPath}/${action}`)
  }

  async function requestOnce<T>(method: string, path: string, body?: unknown, auth = true, timeout = timeoutMs, extraHeaders?: Record<string, string>): Promise<T> {
    const versionAtStart = writeVersion
    const headers: Record<string, string> = { Accept: 'application/json', ...extraHeaders }
    // A file upload: fetch sets the multipart Content-Type (with its boundary) itself.
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json'
    let usedToken: string | null = null
    if (auth) {
      const token = opts.getToken()
      if (!token) {
        opts.onUnauthorized(null)
        throw new ApiError(401, 'unauthorized', t(FRIENDLY.unauthorized))
      }
      headers.Authorization = `Bearer ${token}`
      usedToken = token
    }
    const known = method === 'GET' ? held.get(path) : undefined
    // Two reads of one path can overlap (a write in between lets the second start): only the
    // one started last may record what the server sent, or an old tag would replace a newer one.
    const order = method === 'GET' ? ++getCount : 0
    if (order) {
      if (getOrder.size > 300) getOrder.clear()
      getOrder.set(path, order)
    }
    if (known && known.token === usedToken) headers['If-None-Match'] = known.tag
    // The body is read inside the same time limit: a connection that stalls after the headers
    // (a Mac waking from sleep) otherwise never settles, and a screen that polls only when its
    // last load has finished stops refreshing for good.
    const attempt = async (limit: number): Promise<{ res: Response; text: string }> => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
      let timer: ReturnType<typeof setTimeout> | null = null
      const expired = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller?.abort()
          reject(new TypeError('Network request timed out'))
        }, limit)
      })
      try {
        return await Promise.race([
          (async () => {
            const res = await (isForm ? doUpload : doFetch)(opts.baseUrl + path, {
              method,
              headers,
              body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
              signal: controller?.signal,
            })
            return { res, text: await res.text().catch(() => '') }
          })(),
          expired,
        ])
      } finally {
        if (timer) clearTimeout(timer)
      }
    }
    const retries = method === 'GET' ? retryDelays : []
    const limit = retries.length ? Math.min(timeout, READ_TRY_TIMEOUT_MS) : timeout
    let got: { res: Response; text: string } | null = null
    // Signed out meanwhile: the read belongs to the old session, so it stops there.
    const stale = () => auth && opts.getToken() !== usedToken
    for (let i = 0; got === null; i++) {
      try {
        got = await attempt(limit)
      } catch {
        if (i >= retries.length || stale()) throw new ApiError(0, 'network', t('error.noConnection'))
        await new Promise((r) => setTimeout(r, retries[i]))
        if (stale()) throw new ApiError(401, 'signed_out', t(FRIENDLY.unauthorized))
      }
    }
    const { res } = got
    // Unchanged since the last answer: the body this phone already has.
    const same = res.status === 304 && !!known && known.token === usedToken
    const text = same ? known!.text : got.text
    if (method === 'GET' && res.ok && getOrder.get(path) === order) {
      const tag = res.headers?.get?.('etag')
      if (tag && text) {
        held.delete(path)
        held.set(path, { tag, text, token: usedToken })
        if (held.size > 60) held.delete(held.keys().next().value as string)
      } else held.delete(path)
    }
    let data: unknown = null
    if (same && known!.data !== undefined) data = known!.data
    else if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = null
      }
    }
    if (!res.ok && !same) {
      const d = (data ?? {}) as { error?: unknown; message?: unknown }
      const code = typeof d.error === 'string' ? d.error : String(res.status)
      if (res.status === 401 && auth) opts.onUnauthorized(usedToken)
      throw new ApiError(res.status, code, friendlyMessage(res.status, code, typeof d.message === 'string' ? d.message : undefined))
    }
    // Every answer here is a JSON object. A 200 that is not one (a Wi-Fi sign-in page, a proxy's
    // page, a cut-off body) is no answer: taken as data, it saved an empty list that crashed Chats
    // on every start.
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new ApiError(0, 'bad_response', t('error.noConnection'))
    // Signed out (or into another account) while this was in flight: the answer
    // belongs to the old session, so no screen or cache may see it.
    if (auth && opts.getToken() !== usedToken) throw new ApiError(401, 'signed_out', t(FRIENDLY.unauthorized))
    const kept = method === 'GET' ? held.get(path) : undefined
    if (kept && kept.token === usedToken && kept.text === text && getOrder.get(path) === order) {
      kept.data = data
      kept.validatedAt = Date.now()
      kept.writeVersion = versionAtStart
    }
    return data as T
  }

  const enc = encodeURIComponent
  const setGroupRead = (id: string, at: string, allowEarlier = false) =>
    request<{ ok: true }>('PUT', `/api/mobile/groups/${enc(id)}/read`, { at, allowEarlier })

  /**
   * Stops an upload whose file was read under another sign-in: call with the token taken before
   * the read, right before the POST, so a file is never sent under the account that signed in meanwhile.
   */
  function assertSignedInAs(token: string | null) {
    if (!token || opts.getToken() !== token) throw new ApiError(401, 'unauthorized', t(FRIENDLY.unauthorized))
  }

  /** The sign-in as it is now: `current()` turns false after a sign-out or a switch to another account. */
  function session(): ApiSession {
    const token = opts.getToken()
    return { current: () => token !== null && opts.getToken() === token }
  }

  return {
    session,
    /** POST /api/mobile/token — trade the one-time code + PKCE verifier for a bix_ token. */
    exchangeCode: (code: string, codeVerifier: string) =>
      request<{ token: string; handoff_session?: string }>('POST', '/api/mobile/token', { code, code_verifier: codeVerifier }, false),
    signOut: () => request<{ ok: true }>('DELETE', '/api/mobile/session'),
    /** Old Bot Inbox app only: a one-time code for Tellsquad on this phone (src/MoveToTellsquad.tsx). */
    handoff: (codeChallenge: string, deviceName: string | null) =>
      request<{ code: string }>('POST', '/api/mobile/handoff', { code_challenge: codeChallenge, device_name: deviceName }),
    setPushToken: (token: string | null) => request<{ ok: true }>('PUT', '/api/mobile/session/push-token', { token }),
    /** "Stay connected" turned off on this phone: the server sends it Expo push again at once. */
    stopKeepalive: () => request<{ ok: true }>('DELETE', '/api/mobile/push/poll'),
    me: () => request<Me>('GET', '/api/mobile/me'),

    shareConversation: async (title: string, text: string) => {
      const { token } = await request<{ token: string }>('POST', '/api/mobile/conversation-tools', { title, text })
      return opts.baseUrl + '/api/mobile/conversation-tools/' + enc(token)
    },

    agentAccess: (data: import('./agentSetup').AgentAction) => request<unknown>('POST', '/api/mobile/agents', data),
    bots: (forBadge = false) => readList<BotList>('/api/mobile/bots', forBadge),
    changePins: (change: { key: string; pinned: boolean } | { import: string[] }) =>
      request<{ pins: string[]; deferred?: string[] }>('PATCH', '/api/mobile/pins', change),
    setLogo: async (key: string, file: PickedFile | null) => {
      const path = `/api/mobile/logos/${enc(key)}`
      if (!file) return request<{ logo: null }>('DELETE', path)
      const token = opts.getToken()
      const form = new FormData()
      await appendFile(form, file)
      if (opts.getToken() !== token) throw new ApiError(401, 'unauthorized', t(FRIENDLY.unauthorized))
      return request<{ logo: string }>('PUT', path, form, true, uploadTimeoutMs(file.size))
    },
    renameBot: (key: string, name: string) => request<{ name: string | null }>('PATCH', '/api/mobile/bots', { key, name }),
    /** Runs the framework's setup inside the bot, so it can take most of a minute. Under Cloudflare's 100s. */
    /** `harness`: a coding workspace's sub-bot only, the coding agent it runs. */
    addSubBot: (instanceId: string, name: string, harness?: string) =>
      request<{ key: string; name: string; ready: boolean }>('POST', '/api/mobile/sub-bots', harness ? { instanceId, name, harness } : { instanceId, name }, true, 95_000),
    chatTasks: (key: string, action?: import('../shared/chatTasks').TaskAction) =>
      request<import('../shared/chatTasks').TaskList>(action ? 'POST' : 'GET', `/api/mobile/chats/${enc(key)}/tasks`, action),
    /** A 1:1 transcript: the current session, or an earlier one by id. */
    chatMessages: (key: string, session?: string) =>
      request<ChatTranscript>('GET', `/api/mobile/chats/${enc(key)}/messages${session ? `?session=${enc(session)}` : ''}`),
    searchChatMessages: (key: string, q: string, session?: string) =>
      request<{ search: true; messages: ChatTranscript['messages'] }>('GET',
        `/api/mobile/chats/${enc(key)}/messages?q=${enc(q)}${session ? `&session=${enc(session)}` : ''}`),
    searchSessions: (q: string) =>
      request<{ matches: { key: string; id: string; snippet: string }[] }>('GET', `/api/mobile/sessions?q=${encodeURIComponent(q)}`),
    sessions: () => request<{ sessions: SessionItem[]; logos?: Record<string, string> }>('GET', '/api/mobile/sessions'),
    /** Every file in the person's chats with their own bots, across sessions, newest first. */
    chatFiles: () => request<{ files: ChatFile[] }>('GET', '/api/mobile/chat-files'),
    /** Start, continue, rename ('' goes back to the first question) or delete a session. */
    sessionAction: (
      input:
        | { action: 'new'; key: string }
        | { action: 'resume' | 'delete'; key: string; id: string }
        | { action: 'rename'; key: string; id: string; title: string },
    ) => request<{ id: string | null }>('POST', '/api/mobile/sessions', input),
    /** `session`: the one it was typed in. Each session runs on its own, as separate Telegram chats do. */
    /** `sendId`: this message's own id, the same on a retry, so the server never sends it twice. */
    sendChat: (key: string, text: string, session?: string, sendId?: string) =>
      request<SendChatResult>('POST', `/api/mobile/chats/${enc(key)}/messages`, { text, ...(session ? { session } : {}), ...(sendId ? { sendId } : {}) }),
    startCodingNewChat: (key: string) =>
      request<SendChatResult>('POST', `/api/mobile/chats/${enc(key)}/messages`, { text: CODING_NEW_CHAT_COMMAND }),
    /** POST /api/mobile/chats/<key>/stop — stop the reply being written in that session (default: the current one); false when none was. */
    stopChat: (key: string, session?: string) =>
      request<{ stopped: boolean }>('POST', `/api/mobile/chats/${enc(key)}/stop`, session ? { session } : undefined),
    /** POST /api/mobile/chats/<key>/wake — turn a sleeping or stopped bot on; it may still be starting. */
    wakeChat: (key: string) =>
      request<{ status: 'running' | 'starting' }>('POST', `/api/mobile/chats/${enc(key)}/wake`, undefined, undefined, 45_000),
    /** POST /api/mobile/chats/<key>/attachments — a photo or file (10 MB max), with an optional caption. */
    /** `sendId` (X-Send-Id): the same on a retry, so the server never takes the file twice. */
    sendChatFile: async (key: string, file: PickedFile, caption: string, batch?: { id: string; hold: boolean; index?: number }, session?: string, sendId?: string) => {
      if (key.startsWith('coding_workspace:')) {
        const name = file.name.slice(0, 255)
        const text = codingAttachmentText(caption, name)
        if (text.length > MAX_SEND_TEXT) throw new ApiError(400, 'message_too_long', t(FRIENDLY.message_too_long))
        const token = opts.getToken()
        let saved = file.codingUpload
        if (!saved || saved.key !== key) {
          saved = { key, requestId: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) }
          file.codingUpload = saved
        }
        if (!saved.path || !saved.receipt) {
          const form = new FormData()
          form.append('uploadId', saved.requestId)
          const read = await appendFile(form, file)
          if (opts.getToken() !== token) throw new ApiError(401, 'unauthorized', t(FRIENDLY.unauthorized))
          const result = await request<{ path: string; receipt: string }>('POST', `/api/mobile/chats/${enc(key)}/coding-file`, form, true, uploadTimeoutMs(file.size ?? read))
          if (opts.getToken() !== token) throw new ApiError(401, 'unauthorized', t(FRIENDLY.unauthorized))
          saved.path = result.path
          saved.receipt = result.receipt
        }
        if (opts.getToken() !== token) throw new ApiError(401, 'unauthorized', t(FRIENDLY.unauthorized))
        const result = await request<SendChatResult>('POST', `/api/mobile/chats/${enc(key)}/messages`, {
          text, codingAttachment: { path: saved.path, name, receipt: saved.receipt }, session, ...(sendId ? { sendId } : {}),
        })
        delete file.codingUpload
        return { ...result, codingAttachmentPath: saved.path }
      }
      const asOf = opts.getToken()
      const form = new FormData()
      const read = await appendFile(form, file)
      assertSignedInAs(asOf)
      if (caption) form.append('message', caption)
      if (session) form.append('session', session)
      // Files shared together: all but the last are held (shown now), and the last
      // takes them to the bot in one turn.
      if (batch) {
        form.append('batch', batch.id)
        if (batch.hold) form.append('hold', '1')
        if (batch.index !== undefined) form.append('batchIndex', String(batch.index))
      }
      return request<SendChatResult>('POST', `/api/mobile/chats/${enc(key)}/attachments`, form, true, uploadTimeoutMs(file.size ?? read), sendId ? { 'X-Send-Id': sendId } : undefined)
    },

    /** GET /api/mobile/file-bots — the user's file bots. */
    fileBots: () => request<{ fileBots: FileBot[] }>('GET', '/api/mobile/file-bots'),
    searchSavedChats: (query: string) =>
      request<{ matches: { fileBotId: string; text: string }[] }>('GET', `/api/mobile/file-bots?q=${enc(query)}`),
    /** POST /api/mobile/file-bots — a new file bot inside one of the user's own bots. */
    createFileBot: (name: string, instanceId: string) => request<{ id: string }>('POST', '/api/mobile/file-bots', { name, instanceId }),
    renameFileBot: (id: string, name: string) => request<{ id: string }>('PATCH', `/api/mobile/file-bots/${enc(id)}`, { name }),
    /** DELETE — the file bot, its files and every share link to them. */
    deleteFileBot: (id: string) => request<{ deleted: true }>('DELETE', `/api/mobile/file-bots/${enc(id)}`),
    fileBotFiles: (id: string) => request<{ files: FileBotFile[] }>('GET', `/api/mobile/file-bots/${enc(id)}/files`),
    fileBotCsv: (id: string, fileId: string, full: boolean) =>
      request<import('../shared/filePreview').CsvPreview>('GET', `/api/mobile/file-bots/${enc(id)}/files/${enc(fileId)}/csv${full ? '?full=1' : ''}`),
    /** POST /api/mobile/file-bots/<id>/files — one file (100 MB max) into the file bot. */
    /** `asOf`: the sign-in of the whole batch this file is part of (by default, the one now). */
    uploadFileBotFile: async (id: string, file: PickedFile, source?: string, asOf: ApiSession = session()) => {
      if (!asOf.current()) throw new ApiError(401, 'unauthorized', t(FRIENDLY.unauthorized))
      const form = new FormData()
      const read = await appendFile(form, file)
      if (!asOf.current()) throw new ApiError(401, 'unauthorized', t(FRIENDLY.unauthorized))
      if (source) form.append('source', source)
      return request<FileBotFile>('POST', `/api/mobile/file-bots/${enc(id)}/files`, form, true, uploadTimeoutMs(file.size ?? read))
    },
    /** POST /api/mobile/file-bots/<id>/notes — a note (text or a link) in the Saved chat. */
    addFileBotNote: (id: string, text: string, source?: string) =>
      request<FileBotFile>('POST', `/api/mobile/file-bots/${enc(id)}/notes`, source ? { text, source } : { text }),
    editFileBotNote: async (id: string, noteId: string, text: string) => {
      const token = opts.getToken() ?? ''
      const path = `/api/mobile/file-bots/${enc(id)}`
      const note = await request<FileBotFile>('PATCH', `${path}/notes/${enc(noteId)}`, { text })
      // Refresh the note and the chat preview even when a pre-edit GET is still running.
      inflightGets.delete(`${token} ${path}/files`)
      inflightGets.delete(`${token} /api/mobile/file-bots`)
      return note
    },
    renameFileBotFile: (id: string, fileId: string, name: string) =>
      request<{ id: string; name: string }>('PATCH', `/api/mobile/file-bots/${enc(id)}/files/${enc(fileId)}`, { name }),
    deleteFileBotFile: (id: string, fileId: string) => request<{ deleted: true }>('DELETE', `/api/mobile/file-bots/${enc(id)}/files/${enc(fileId)}`),
    /** A /d/ link: for `days` (to share), or without, a 30-minute one to open on this phone. */
    fileBotLink: (id: string, fileId: string, days?: 1 | 7 | 30) =>
      request<{ url: string; expiresAt: string; name: string }>('POST', `/api/mobile/file-bots/${enc(id)}/files/${enc(fileId)}/link`, days ? { days } : {}, true, 60_000),

    /** POST /api/mobile/chats/<key>/transcribe — speech to text, for the user to read and send. */
    transcribe: async (key: string, uri: string) => {
      const asOf = opts.getToken()
      const form = new FormData()
      // The transcription service reads the format from the file name.
      await appendFile(form, { uri, name: 'voice.mp4', type: 'audio/mp4' })
      assertSignedInAs(asOf)
      return request<{ text: string }>('POST', `/api/mobile/chats/${enc(key)}/transcribe`, form, true, 60_000)
    },

    /** POST /api/mobile/chats/<key>/bot-file — a 30-minute link to a file the bot sent, for the browser. */
    botFileLink: (key: string, path: string, group?: string) =>
      request<{ url: string; name: string; expiresAt: string }>('POST', `/api/mobile/chats/${enc(key)}/bot-file`, group ? { path, group } : { path }),

    setGroupRead,
    groups: async (forBadge = false) => {
      const token = opts.getToken()
      const result = await readList<{ groups: GroupListItem[]; pins?: string[] }>('/api/mobile/groups', forBadge)
      if (token && opts.getToken() === token && Array.isArray(result.groups)) opts.onGroupList?.(result.groups, setGroupRead)
      return result
    },
    searchGroupMessages: (id: string, q: string, conversationId: string) =>
      request<{ search: true; messages: GroupMessage[] }>('GET', `/api/mobile/groups/${enc(id)}/messages?q=${enc(q)}&conversation=${enc(conversationId)}`),
    groupMessages: (id: string, after?: string | null) =>
      request<GroupTranscript>('GET', `/api/mobile/groups/${enc(id)}/messages${after ? `?after=${enc(after)}` : ''}`),
    /**
     * `noBots`: the line was only to people, so no bot will answer (servers from 2026-11-19).
     * `queued`: the bots were busy, so the server keeps the line and starts it when they finish,
     * even with the phone off (servers from 2026-11-21; older ones answer 409 as before).
     */
    sendGroup: (id: string, text: string, sendId?: string, now = false) =>
      request<{ turnId?: string; noBots?: boolean; queued?: boolean; messageId?: string; replayed?: boolean }>('POST', `/api/mobile/groups/${enc(id)}/messages${now ? '?now=1' : ''}`, { text, queue: !now, ...(sendId ? { sendId } : {}) }),
    /** Take back a line still waiting on the server for the bots. */
    /** DELETE /api/mobile/groups/<id>/messages/<messageId> — withdraw my own sent message (409 while the bots answer it). */
    withdrawGroupLine: (id: string, messageId: string) =>
      request<{ ok: true }>('DELETE', `/api/mobile/groups/${enc(id)}/messages/${enc(messageId)}`),
    sendQueuedGroupNow: (id: string, messageId: string) =>
      request<{ turnId: string }>('POST', `/api/mobile/groups/${enc(id)}/queued/${enc(messageId)}`, {}),
    cancelQueuedGroupLine: (id: string, messageId: string) =>
      request<{ ok: true }>('DELETE', `/api/mobile/groups/${enc(id)}/queued/${enc(messageId)}`),
    /** POST /api/mobile/groups/<id>/attachments — a photo or file for the group, with an optional message. */
    /** Up to 10 files in one group message: the bots get them all in one turn. */
    sendGroupFiles: async (id: string, files: PickedFile[], caption: string, sendId?: string, now = false) => {
      const asOf = opts.getToken()
      const form = new FormData()
      const sizes: (number | null)[] = []
      for (const file of files) {
        const read = await appendFile(form, file)
        sizes.push(file.size ?? read)
      }
      assertSignedInAs(asOf)
      if (caption) form.append('message', caption)
      const size = sizes.some((n) => n === null) ? null : sizes.reduce<number>((n, f) => n + (f ?? 0), 0)
      return request<{ turnId?: string; replayed?: boolean }>('POST', `/api/mobile/groups/${enc(id)}/attachments${now ? '?now=1' : ''}`, form, true, uploadTimeoutMs(size), sendId ? { 'X-Send-Id': sendId } : undefined)
    },
    /** Ask for every receipt before treating any absent ID as missing. */
    sendStatuses: async (target: { chat: string } | { group: string }, ids: string[]) => {
      const sends: Record<string, 'sent' | 'in_doubt'> = {}
      for (let start = 0; start < ids.length; start += MAX_RECEIPTS_PER_REQUEST) {
        const batch = ids.slice(start, start + MAX_RECEIPTS_PER_REQUEST)
        const result = await request<{ sends: typeof sends }>('POST', '/api/mobile/sends', { ...target, ids: batch })
        Object.assign(sends, result.sends)
      }
      return sends
    },
    /** POST /api/mobile/groups/<id>/session — start a new chat: the bots start afresh and the screen clears. */
    /** `previousId`: the conversation just left, to undo (servers from 2026-11-19; null when it was empty). */
    newGroupSession: (id: string) => changeGroupConversation<{ ok: true; previousId?: string | null }>(id, 'session'),
    groupConversations: (id: string) =>
      request<{ conversations: GroupConversation[]; canContinue: boolean }>('GET', `/api/mobile/groups/${enc(id)}/conversations`),
    groupConversation: (id: string, cid: string) =>
      request<{ messages: GroupMessage[] }>('GET', `/api/mobile/groups/${enc(id)}/conversations/${enc(cid)}`),
    continueGroupConversation: (id: string, cid: string) =>
      changeGroupConversation<{ ok: true }>(id, `conversations/${enc(cid)}`),
    /** Reminders to confirm and to-dos in a group, newest first. */
    groupChecks: (id: string) => request<{ checks: GroupCheck[] }>('GET', `/api/mobile/groups/${enc(id)}/checks`),
    addGroupTodo: (id: string, text: string) => request<{ id: string }>('POST', `/api/mobile/groups/${enc(id)}/checks`, { text }),
    /** Ticks (or unticks) a reminder or to-do for me. */
    setGroupCheck: (id: string, checkId: string, done: boolean) =>
      request<{ ok: true }>('POST', `/api/mobile/groups/${enc(id)}/checks/${enc(checkId)}`, { done }),
    removeGroupCheck: (id: string, checkId: string) => request<{ ok: true }>('DELETE', `/api/mobile/groups/${enc(id)}/checks/${enc(checkId)}`),
    /**
     * POST /api/mobile/groups/<id>/checks/<checkId>/files, one request per file (each stays under
     * the 100 MB cap). Every file goes as the account of `asOf` (taken when the files were picked;
     * by default now): a sign-out or a switch to another account stops the batch with a 401, so no
     * file is sent, and no failure is reported, under another identity. A file that fails for any
     * other reason goes to `onFail` and the rest carry on.
     */
    addTodoFiles: async (
      id: string,
      checkId: string,
      files: readonly PickedFile[],
      onFail: (file: PickedFile, error: unknown) => void,
      asOf: ApiSession = session(),
    ) => {
      const signedOut = () => new ApiError(401, 'unauthorized', t(FRIENDLY.unauthorized))
      for (const file of files) {
        if (!asOf.current()) throw signedOut()
        try {
          const form = new FormData()
          const read = await appendFile(form, file)
          if (!asOf.current()) throw signedOut()
          await request<{ ids: string[] }>('POST', `/api/mobile/groups/${enc(id)}/checks/${enc(checkId)}/files`, form, true, uploadTimeoutMs(file.size ?? read))
        } catch (e) {
          if ((e instanceof ApiError && e.status === 401) || !asOf.current()) throw signedOut()
          onFail(file, e)
        }
      }
    },
    removeTodoFile: (id: string, checkId: string, fileId: string) =>
      request<{ ok: true }>('DELETE', `/api/mobile/groups/${enc(id)}/checks/${enc(checkId)}/files/${enc(fileId)}`),
    /** `from`: the text the edit started from; 409 conflict when someone changed it since. */
    editGroupCheck: (id: string, checkId: string, text: string, from: string) =>
      request<{ ok: true }>('PATCH', `/api/mobile/groups/${enc(id)}/checks/${enc(checkId)}`, { text, from }),
    stopGroup: (id: string) => request<{ stopped: boolean }>('POST', `/api/mobile/groups/${enc(id)}/stop`),
    createGroup: (name: string, members: { key: string; displayName: string }[]) =>
      request<{ group: { id: string; name: string } }>('POST', '/api/mobile/groups', { name, members }),
    renameGroup: (id: string, name: string) => request<{ group: { id: string; name: string } }>('PATCH', `/api/mobile/groups/${enc(id)}`, { name }),
    setGroupAutoContinue: (id: string, autoContinue: boolean) =>
      request<{ group: { id: string; autoContinue: boolean } }>('PATCH', `/api/mobile/groups/${enc(id)}`, { autoContinue }),
    /** PUT /api/mobile/groups/<id>/members — the whole new member list; the first answers unaddressed messages. */
    setGroupMembers: (id: string, members: { key: string; displayName: string }[]) =>
      request<{ ok: true }>('PUT', `/api/mobile/groups/${enc(id)}/members`, { members }),
    /** PATCH one member: its role text ('' clears) and/or make it the bot that answers unaddressed messages. */
    updateGroupMember: (id: string, memberId: string, change: { job?: string; lead?: true }) =>
      request<{ ok: true }>('PATCH', `/api/mobile/groups/${enc(id)}/members/${enc(memberId)}`, change),
    deleteGroup: (id: string) => request<{ ok: true }>('DELETE', `/api/mobile/groups/${enc(id)}`),
    /** People in a group, the owner first; `role` is mine. */
    groupPeople: (id: string) => request<{ role: 'owner' | 'member'; people: GroupPerson[] }>('GET', `/api/mobile/groups/${enc(id)}/people`),
    /** A new invite link for my group (the previous one stops working). */
    groupInvite: (id: string) => request<{ url: string; code: string; expiresAt: string }>('POST', `/api/mobile/groups/${enc(id)}/invite`),
    revokeGroupInvite: (id: string) => request<{ ok: true }>('DELETE', `/api/mobile/groups/${enc(id)}/invite`),
    /** The owner removes someone, or I leave (my own id). */
    removeGroupPerson: (id: string, userId: string) => request<{ ok: true }>('DELETE', `/api/mobile/groups/${enc(id)}/people/${enc(userId)}`),
    setGroupNotify: (id: string, userId: string, notify: boolean) =>
      request<{ ok: true; notify: boolean }>('PATCH', `/api/mobile/groups/${enc(id)}/people/${enc(userId)}`, { notify }),
    invitePreview: (code: string) => request<InvitePreview>('GET', `/api/mobile/invites/${enc(code)}`),

    /** My Bot Inbox ID and link, my friends and the requests waiting (servers from 2026-11-21). */
    friends: () => request<FriendsList>('GET', '/api/mobile/friends'),
    /** blockedByMe: I blocked them (absent otherwise; it never says whether they blocked me). */
    lookupFriend: (handle: string) =>
      request<{ person: PersonCard; state: FriendState; blockedByMe?: boolean }>('GET', `/api/mobile/friends/lookup?id=${enc(handle)}`),
    /** 'accepted': they had asked me first, so we are friends now; 'friends': we already were. */
    addFriend: (handle: string) =>
      request<{ status: 'sent' | 'friends' | 'accepted'; person: PersonCard; groupId: string | null }>('POST', '/api/mobile/friends', { handle }),
    answerFriendRequest: (id: string, action: 'accept' | 'decline' | 'cancel') =>
      request<{ ok: true; groupId: string | null }>('POST', `/api/mobile/friends/requests/${enc(id)}`, { action }),
    setFriendNickname: (userId: string, nickname: string | null) =>
      request<{ nickname: string | null }>('PATCH', `/api/mobile/friends/${enc(userId)}`, { nickname }),
    removeFriend: (userId: string) => request<{ ok: true }>('DELETE', `/api/mobile/friends/${enc(userId)}`),
    setHandle: (handle: string) => request<{ handle: string }>('PATCH', '/api/mobile/me/handle', { handle }),
    /** The group's owner puts a friend straight into it. */
    addFriendToGroup: (groupId: string, userId: string) =>
      request<{ ok: true; alreadyIn: boolean }>('POST', `/api/mobile/groups/${enc(groupId)}/people`, { userId }),
    joinInvite: (code: string) => request<{ groupId: string; alreadyIn: boolean }>('POST', `/api/mobile/invites/${enc(code)}`),

    /** People I blocked, newest first (servers from 2026-12-26; older ones answer 404). */
    blocks: () => request<{ blocked: BlockedPerson[] }>('GET', '/api/mobile/blocks'),
    /** They are not told. Ends a friendship and any waiting requests; unblocking restores neither. */
    // With a line, the server blocks that line's writer as it stored them (works after they left).
    block: (userId: string, line?: { groupId: string; messageId: string }) =>
      request<{ ok: true }>('POST', '/api/mobile/blocks', line ? { userId, groupId: line.groupId, messageId: line.messageId } : { userId }),
    unblock: (userId: string) => request<{ ok: true }>('DELETE', `/api/mobile/blocks/${enc(userId)}`),
    /**
     * A message (the server takes its author and text from its own copy) or a person. With
     * alsoBlock, `blocked` says whether the block was made too.
     */
    report: (
      target: { groupId: string; messageId: string } | { userId: string },
      choice: { reason: ReportReason; note?: string; alsoBlock: boolean },
    ) => request<{ ok: true; blocked?: boolean }>('POST', '/api/mobile/reports', launchReportBody(target, choice)),
    /** The community rules version this account accepted, or null. */
    termsVersion: () => request<{ version: string | null }>('GET', '/api/mobile/me/terms'),
    acceptTerms: (version: string) => request<{ ok: true; version: string }>('POST', '/api/mobile/me/terms', { version }),

    alerts: (filter: AlertFilter = 'all', before?: string) =>
      request<AlertList>('GET', `/api/mobile/alerts?filter=${filter}${before ? `&before=${enc(before)}` : ''}`),
    markAlertsRead: (ids: string[] | 'all', inboxBotId?: string) =>
      request<{ updated: number }>('POST', '/api/mobile/alerts/read', ids === 'all' ? { all: true } : { ids, inboxBotId }),
    deleteAlerts: (ids: string[] | 'read') =>
      request<{ deleted: number }>('POST', '/api/mobile/alerts/delete', ids === 'read' ? { read: true } : { ids }),
    muteAlert: (id: string, minutes = 60) => request<{ mutedUntil: string }>('POST', `/api/mobile/alerts/${enc(id)}/mute`, { minutes }),
    alertAction: (id: string, actionId: string) =>
      request<{ ok: true; delivered: boolean }>('POST', `/api/mobile/alerts/${enc(id)}/action`, { actionId }),

    setPushRule: (input: { sourceType: SourceType; sourceId: string; rule?: PushRule; muteMinutes?: number }) =>
      request<{ sourceType: SourceType; sourceId: string; rule: PushRule; mutedUntil: string | null }>('PUT', '/api/mobile/push-rules', input),
    settings: () => request<QuietSettings>('GET', '/api/mobile/settings'),
    putSettings: (s: QuietSettings) => request<QuietSettings>('PUT', '/api/mobile/settings', s),

    /** Mini-apps: small live apps your bots build (servers from 2026-12-28). */
    // When this device's day and week began, so the server counts "today" in the person's own day.
    miniApps: () => {
      const now = new Date()
      return request<{ miniApps: MiniAppSummary[] }>('GET', `/api/mobile/mini-apps?today=${periodStart('today', now)}&week=${periodStart('week', now)}`)
    },
    miniApp: (id: string) => request<{ miniApp: MiniAppDetail }>('GET', `/api/mobile/mini-apps/${enc(id)}`),
    /** Ask a bot to build a new one; it shows as building until the bot's reply lands. */
    buildMiniApp: (input: { chatKey: string; description: string; starter?: string | null }) =>
      request<{ miniApp: MiniAppDetail }>('POST', '/api/mobile/mini-apps', input),
    miniAppAction: (id: string, action: MiniAppAction) =>
      request<{ miniApp: MiniAppDetail }>('POST', `/api/mobile/mini-apps/${enc(id)}/action`, action),
    /** Ask the bot that owns it to change it. */
    askMiniApp: (id: string, text: string) => request<{ miniApp: MiniAppDetail }>('POST', `/api/mobile/mini-apps/${enc(id)}/ask`, { text }),
    undoMiniApp: (id: string) => request<{ miniApp: MiniAppDetail }>('POST', `/api/mobile/mini-apps/${enc(id)}/undo`),
    updateMiniApp: (id: string, patch: { hidden?: boolean; sort?: number }) =>
      request<{ miniApp: MiniAppDetail }>('PATCH', `/api/mobile/mini-apps/${enc(id)}`, patch),
    deleteMiniApp: (id: string) => request<null>('DELETE', `/api/mobile/mini-apps/${enc(id)}`),
    /** The mini-app in a bot's chat reply, saved if it is new. */
    miniAppFromMessage: (chatKey: string, messageId: string) =>
      request<{ miniApp: MiniAppDetail }>('POST', '/api/mobile/mini-apps/from-message', { chatKey, messageId }),

    createInboxBot: (input: { name: string; webhookUrl?: string | null }) =>
      request<CreatedInboxBot>('POST', '/api/mobile/inbox-bots', input),
    connectInboxBot: (id: string, input: { webhookUrl: string; webhookKey: string }) =>
      request<{ bot: CreatedInboxBot['bot'] }>('PATCH', `/api/mobile/inbox-bots/${enc(id)}`, input),
    deleteInboxBot: (id: string) => request<{ ok: true }>('DELETE', `/api/mobile/inbox-bots/${enc(id)}`),
  }
}

/**
 * True only for URLs on our own server. The bearer token may be attached to these and to
 * nothing else: an external bot can put any URL in an attachment.
 */
export function isOwnUrl(baseUrl: string, url: string): boolean {
  const base = baseUrl.replace(/\/+$/, '').toLowerCase()
  const u = url.toLowerCase()
  return u === base || u.startsWith(`${base}/`) || u.startsWith(`${base}?`)
}

/** Server attachment URLs may be site-relative. */
export function absoluteUrl(baseUrl: string, url: string): string {
  if (/^https?:\/\//i.test(url)) return url
  return baseUrl + (url.startsWith('/') ? url : `/${url}`)
}

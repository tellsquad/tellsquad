import { createApi } from '../src/api'
import { moderationOf, request } from '../src/independent'
import {
  alsoBlockByDefault,
  cloudReportBody,
  hostOf,
  isMissingRoute,
  isRulesVersion,
  launchReportBody,
  launchTermsLinks,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  reportableLine,
  reportNote,
  reportOutcome,
  reviewerLine,
  safeLink,
  TERMS_VERSION,
  termsState,
} from '../src/moderation'

describe('report choices', () => {
  it('ticks Also block for the reasons that call for it', () => {
    expect(REPORT_REASONS.filter(alsoBlockByDefault)).toEqual(['harassment', 'sexual', 'child_safety'])
    expect(alsoBlockByDefault(null)).toBe(false)
  })
  it('trims the note and keeps it within the server limit', () => {
    expect(reportNote('   ')).toBeUndefined()
    expect(reportNote('  rude  ')).toBe('rude')
    expect(reportNote('x'.repeat(REPORT_NOTE_MAX + 20))).toHaveLength(REPORT_NOTE_MAX)
  })
})

describe('report outcome', () => {
  it('counts a block only when the server says it was made', () => {
    expect(reportOutcome(false, { blocked: true })).toBe('reported')
    expect(reportOutcome(true, { blocked: true })).toBe('blocked')
    expect(reportOutcome(true, { blocked: false })).toBe('notBlocked')
    expect(reportOutcome(true, {})).toBe('reported')
    expect(reportOutcome(true, { blocked: 'yes' })).toBe('reported')
  })
})

describe('who reviews a report', () => {
  it('names the Tellsquad team only for the official server', () => {
    expect(reviewerLine(true, 'https://chat.example.org')).toEqual({ key: 'report.reviewOfficial' })
    expect(reviewerLine(false, 'https://chat.example.org:8443')).toEqual({ key: 'report.reviewHost', vars: { host: 'chat.example.org:8443' } })
    expect(hostOf('https://example.com/path')).toBe('example.com')
  })
})

describe('community rules', () => {
  it('links the official pages or the server’s own', () => {
    expect(launchTermsLinks(true, 'https://example.com')).toEqual({ terms: 'https://tellsquad.com/terms', privacy: 'https://tellsquad.com/privacy' })
    expect(launchTermsLinks(false, 'https://example.com')).toEqual({ terms: 'https://example.com/terms', privacy: 'https://example.com/privacy' })
  })
  it('trusts only a date as an accepted version', () => {
    expect(isRulesVersion(TERMS_VERSION)).toBe(true)
    expect(isRulesVersion('2026-12-26')).toBe(true)
    for (const bad of ['unsupported', '', '2026-12-26x', ' 2026-12-26', '26-12-2026', null, undefined, 20261226]) expect(isRulesVersion(bad)).toBe(false)
    expect(termsState(TERMS_VERSION)).toEqual({ accepted: TERMS_VERSION })
    // A non-date answer is "not accepted", never a pass.
    expect(termsState('unsupported')).toEqual({ accepted: null })
    expect(termsState(undefined)).toEqual({ accepted: null })
  })
  it('keeps only http(s) links from a server', () => {
    expect(safeLink('https://example.com/terms')).toBe('https://example.com/terms')
    expect(safeLink('javascript:alert(1)')).toBeUndefined()
    expect(safeLink(undefined)).toBeUndefined()
    expect(moderationOf({ moderation: 1, terms: 'https://example.com/t', privacy: 'tellsquad://x' })).toEqual({ terms: 'https://example.com/t', privacy: undefined })
    expect(moderationOf({ protocol: 'tellsquad-1' })).toBeNull()
  })
})

describe('what can be reported', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
  it('is another person’s saved line, never mine or a bot’s', () => {
    expect(reportableLine({ id, speakerKind: 'user', authorUserId: 'u1' }, false)).toBe(true)
    expect(reportableLine({ id, speakerKind: 'user', authorUserId: 'u1' }, true)).toBe(false)
    expect(reportableLine({ id, speakerKind: 'bot', authorUserId: null }, false)).toBe(false)
    expect(reportableLine({ id, speakerKind: 'user', authorUserId: null }, false)).toBe(false)
    expect(reportableLine({ id: 'local-1', speakerKind: 'user', authorUserId: 'u1' }, false)).toBe(false)
    // An older server has only senderUserId, which may stand in the owner: never a target.
    const legacy = { id, speakerKind: 'user' as const, senderUserId: 'owner-id' }
    expect(reportableLine(legacy, false)).toBe(false)
  })
  it('tells a missing route apart from a not-found answer', () => {
    expect(isMissingRoute(404, '404')).toBe(true)
    expect(isMissingRoute(404, 'not_found')).toBe(false)
    expect(isMissingRoute(500, '500')).toBe(false)
  })
})

describe('request bodies', () => {
  const choice = { reason: 'spam' as const, note: 'ads', alsoBlock: true }
  it('reports a message or a person to the Launch server', () => {
    expect(launchReportBody({ groupId: 'g', messageId: 'm' }, choice)).toEqual({ groupId: 'g', messageId: 'm', reason: 'spam', note: 'ads', alsoBlock: true })
    expect(launchReportBody({ userId: 'u' }, { reason: 'other', alsoBlock: false })).toEqual({ userId: 'u', reason: 'other' })
  })
  it('reports to a Tellsquad server', () => {
    expect(cloudReportBody({ room: 'r', person: 'p', seq: 4 }, choice)).toEqual({ room: 'r', person: 'p', seq: 4, reason: 'spam', note: 'ads', block: true })
    expect(cloudReportBody({ room: 'r', person: 'p' }, { reason: 'violence', alsoBlock: false })).toEqual({ room: 'r', person: 'p', reason: 'violence' })
  })
})

describe('Launch API paths', () => {
  function setup(body: unknown) {
    const calls: { url: string; init: RequestInit }[] = []
    const fetchImpl = jest.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      const text = JSON.stringify(body)
      return { ok: true, status: 200, text: async () => text } as unknown as Response
    }) as unknown as typeof fetch
    const api = createApi({ baseUrl: 'https://example.test', getToken: () => 'bix_test', onUnauthorized: jest.fn(), fetchImpl })
    return { api, calls }
  }
  it('blocks, unblocks and lists', async () => {
    const { api, calls } = setup({ ok: true, blocked: [] })
    await api.blocks()
    await api.block('u-1')
    await api.unblock('u/1')
    await api.block('u-2', { groupId: 'g-1', messageId: 'm-1' })
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      'GET https://example.test/api/mobile/blocks',
      'POST https://example.test/api/mobile/blocks',
      'DELETE https://example.test/api/mobile/blocks/u%2F1',
      'POST https://example.test/api/mobile/blocks',
    ])
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ userId: 'u-1' })
    // From a line: the server blocks that line's stored writer.
    expect(JSON.parse(String(calls[3].init.body))).toEqual({ userId: 'u-2', groupId: 'g-1', messageId: 'm-1' })
  })
  it('reports and records the rules', async () => {
    const { api, calls } = setup({ ok: true, version: TERMS_VERSION })
    await api.report({ userId: 'u-1' }, { reason: 'harassment', alsoBlock: true })
    await api.termsVersion()
    await api.acceptTerms(TERMS_VERSION)
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      'POST https://example.test/api/mobile/reports',
      'GET https://example.test/api/mobile/me/terms',
      'POST https://example.test/api/mobile/me/terms',
    ])
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ userId: 'u-1', reason: 'harassment', alsoBlock: true })
    expect(JSON.parse(String(calls[2].init.body))).toEqual({ version: TERMS_VERSION })
  })
})

describe('Tellsquad server answers', () => {
  const original = global.fetch
  const token = 'ts1_' + 'a'.repeat(43)
  const session = { origin: 'https://chat.example.org', token }
  let reply: unknown
  beforeEach(() => {
    global.fetch = jest.fn(async (url: string) => ({
      ok: true,
      url,
      headers: { get: () => null },
      text: async () => JSON.stringify(reply),
    })) as unknown as typeof fetch
  })
  afterEach(() => {
    global.fetch = original
  })
  it('accepts a blocks list of person ids only', async () => {
    reply = { blocked: [{ person: '1234567812345678', at: 1 }] }
    await expect(request(session, 'blocks')).resolves.toEqual(reply)
    reply = { blocked: [{ person: 'bot', at: 1 }] }
    await expect(request(session, 'blocks')).rejects.toMatchObject({ status: 502 })
  })
  it('accepts members and canSend on read, and refuses bad ones', async () => {
    reply = { inviteOpen: false, messages: [], members: ['1234567812345678'], canSend: false }
    await expect(request(session, 'read', { room: 'r'.repeat(43) })).resolves.toEqual(reply)
    reply = { inviteOpen: false, messages: [], members: ['<script>'] }
    await expect(request(session, 'read', { room: 'r'.repeat(43) })).rejects.toMatchObject({ status: 502 })
  })
  it('needs to know whether a report also blocked', async () => {
    const room = 'r'.repeat(43)
    reply = { ok: true, blocked: false }
    await expect(request(session, 'report', { room, reason: 'spam', block: true })).resolves.toEqual(reply)
    reply = { ok: true }
    await expect(request(session, 'report', { room, reason: 'spam', block: true })).rejects.toMatchObject({ status: 502 })
    reply = { ok: true, blocked: 'yes' }
    await expect(request(session, 'report', { room, reason: 'spam' })).rejects.toMatchObject({ status: 502 })
  })
  it('takes ok answers for the moderation actions', async () => {
    for (const action of ['block', 'unblock', 'report', 'terms']) {
      reply = { ok: true }
      await expect(request(session, action)).resolves.toEqual({ ok: true })
      reply = {}
      await expect(request(session, action)).rejects.toMatchObject({ status: 502 })
    }
  })
})

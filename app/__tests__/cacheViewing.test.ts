const mockFiles = new Map<string, string>()
jest.mock('expo-file-system', () => {
  class Directory {
    uri: string
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/')
    }
    get exists() {
      return [...mockFiles.keys()].some((k) => k.startsWith(this.uri + '/'))
    }
    create() {}
    delete() {
      for (const k of [...mockFiles.keys()]) if (k.startsWith(this.uri + '/')) mockFiles.delete(k)
    }
  }
  class File {
    uri: string
    constructor(d: { uri: string }, name: string) {
      this.uri = `${d.uri}/${name}`
    }
    get exists() {
      return mockFiles.has(this.uri)
    }
    textSync() {
      return mockFiles.get(this.uri) ?? ''
    }
    writeSync(s: string) {
      mockFiles.set(this.uri, s)
    }
  }
  return { Directory, File, Paths: { document: { uri: 'doc' } } }
})

import { cacheFileName, clearCache, enableCache, readCache, writeCache } from '../src/cache'
import { isViewing, setViewing } from '../src/viewing'

describe('cache', () => {
  beforeEach(() => {
    mockFiles.clear()
    enableCache()
  })

  it('round-trips data and keeps keys to safe file names', () => {
    writeCache('chat:instance:abc/../x', [{ id: 1 }])
    expect(readCache('chat:instance:abc/../x')).toEqual([{ id: 1 }])
    expect(cacheFileName('chat:instance:abc/../x')).toBe('chat_instance_abc____x.json')
  })

  it('never returns another key that sanitises to the same file', () => {
    writeCache('a:b', 1)
    expect(readCache('a/b')).toBeNull()
  })

  it('treats a corrupt file as no cache', () => {
    mockFiles.set('doc/inbox-cache/bots.json', '{not json')
    expect(readCache('bots')).toBeNull()
  })

  it('is emptied on sign-out and refuses late writes until the next sign-in', () => {
    writeCache('bots', { bots: [] })
    clearCache()
    expect(readCache('bots')).toBeNull()
    writeCache('groups', { groups: ['old account'] })
    expect(mockFiles.size).toBe(0)
    enableCache()
    expect(readCache('groups')).toBeNull()
  })
})

describe('viewing', () => {
  it('silences a push only for the conversation on screen', () => {
    const leave = setViewing({ type: 'chat', key: 'instance:1' })
    expect(isViewing({ type: 'chat', key: 'instance:1' })).toBe(true)
    expect(isViewing({ type: 'chat', key: 'instance:2' })).toBe(false)
    expect(isViewing({ type: 'alert', alertId: 'x', key: 'instance:1' })).toBe(false)
    leave()
    expect(isViewing({ type: 'chat', key: 'instance:1' })).toBe(false)
  })

  it('another session of the bot on screen answering is still shown', () => {
    const leave = setViewing({ type: 'chat', key: 'instance:1', session: 'a' })
    expect(isViewing({ type: 'chat', key: 'instance:1', session: 'a' })).toBe(true)
    expect(isViewing({ type: 'chat', key: 'instance:1', session: 'b' })).toBe(false)
    expect(isViewing({ type: 'chat', key: 'instance:1' })).toBe(true)
    leave()
  })

  it('a stale leave does not clear the newer screen', () => {
    const leaveA = setViewing({ type: 'group', groupId: 'g1' })
    const leaveB = setViewing({ type: 'group', groupId: 'g2' })
    leaveA()
    expect(isViewing({ type: 'group', groupId: 'g2' })).toBe(true)
    leaveB()
  })
})

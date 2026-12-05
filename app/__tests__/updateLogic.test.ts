import {
  AUTO_CHECK_INTERVAL_MS,
  checkAndFetch,
  describeUpdateError,
  shortUpdateId,
  shouldAutoCheck,
  versionLabel,
  type UpdatesModule,
  isNewerVersion,
  newerApk,
} from '../src/updateLogic'

describe('shouldAutoCheck', () => {
  const t0 = 1_700_000_000_000
  it('checks when nothing ran yet', () => {
    expect(shouldAutoCheck(null, t0)).toBe(true)
  })
  it('waits 5 minutes between silent checks', () => {
    expect(AUTO_CHECK_INTERVAL_MS).toBe(5 * 60 * 1000)
    expect(shouldAutoCheck(t0, t0 + 60_000)).toBe(false)
    expect(shouldAutoCheck(t0, t0 + AUTO_CHECK_INTERVAL_MS - 1)).toBe(false)
    expect(shouldAutoCheck(t0, t0 + AUTO_CHECK_INTERVAL_MS)).toBe(true)
  })
  it('does not get stuck when the clock moves backwards', () => {
    expect(shouldAutoCheck(t0, t0 - 1000)).toBe(true)
  })
  it('honours a custom interval', () => {
    expect(shouldAutoCheck(t0, t0 + 5, 10)).toBe(false)
    expect(shouldAutoCheck(t0, t0 + 10, 10)).toBe(true)
  })
})

describe('version label', () => {
  const id = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
  it('shortens the update id', () => {
    expect(shortUpdateId(id)).toBe('0193a1b2')
    expect(shortUpdateId(null)).toBeNull()
    expect(shortUpdateId('')).toBeNull()
  })
  it('shows the short id for a downloaded update', () => {
    expect(versionLabel({ appVersion: '0.1.0', updateId: id, isEnabled: true, isEmbeddedLaunch: false })).toBe('App version 0.1.0 (0193a1b2)')
  })
  it('adds when the running update was published', () => {
    const at = new Date(2026, 10, 9, 19, 5)
    expect(versionLabel({ appVersion: '0.5.0', updateId: id, isEnabled: true, isEmbeddedLaunch: false, updatedAt: at })).toMatch(
      /^App version 0\.5\.0 \(0193a1b2\) · .*9.* 19:05$/,
    )
  })
  it('says built-in for the code inside the APK', () => {
    expect(versionLabel({ appVersion: '0.1.0', updateId: id, isEnabled: true, isEmbeddedLaunch: true })).toBe('App version 0.1.0 (built-in)')
    expect(versionLabel({ appVersion: '0.1.0', updateId: null, isEnabled: true, isEmbeddedLaunch: false })).toBe('App version 0.1.0 (built-in)')
  })
  it('says dev when updates are off', () => {
    expect(versionLabel({ appVersion: '0.1.0', updateId: null, isEnabled: false, isEmbeddedLaunch: true })).toBe('App version 0.1.0 (dev)')
  })
  it('survives a missing version', () => {
    expect(versionLabel({ appVersion: undefined, updateId: null, isEnabled: false, isEmbeddedLaunch: true })).toBe('App version ? (dev)')
  })
})

function fake(over: Partial<UpdatesModule>): UpdatesModule & { fetches: number } {
  const m = {
    isEnabled: true,
    fetches: 0,
    checkForUpdateAsync: async () => ({ isAvailable: false, isRollBackToEmbedded: false }),
    fetchUpdateAsync: async () => {
      m.fetches++
      return { isNew: true, isRollBackToEmbedded: false }
    },
    ...over,
  }
  return m
}

describe('checkAndFetch', () => {
  it('does nothing when updates are disabled (Expo Go / dev)', async () => {
    const check = jest.fn()
    const m = fake({ isEnabled: false, checkForUpdateAsync: check })
    await expect(checkAndFetch(m)).resolves.toEqual({ kind: 'disabled' })
    expect(check).not.toHaveBeenCalled()
  })
  it('reports up to date without downloading', async () => {
    const m = fake({})
    await expect(checkAndFetch(m)).resolves.toEqual({ kind: 'up-to-date' })
    expect(m.fetches).toBe(0)
  })
  it('downloads an available update and reports ready', async () => {
    const m = fake({ checkForUpdateAsync: async () => ({ isAvailable: true, isRollBackToEmbedded: false }) })
    await expect(checkAndFetch(m)).resolves.toEqual({ kind: 'ready' })
    expect(m.fetches).toBe(1)
  })
  it('treats a rollback directive as ready', async () => {
    const m = fake({
      checkForUpdateAsync: async () => ({ isAvailable: false, isRollBackToEmbedded: true }),
      fetchUpdateAsync: async () => ({ isNew: false, isRollBackToEmbedded: true }),
    })
    await expect(checkAndFetch(m)).resolves.toEqual({ kind: 'ready' })
  })
  it('reports up to date when the fetch finds nothing new', async () => {
    const m = fake({
      checkForUpdateAsync: async () => ({ isAvailable: true, isRollBackToEmbedded: false }),
      fetchUpdateAsync: async () => ({ isNew: false, isRollBackToEmbedded: false }),
    })
    await expect(checkAndFetch(m)).resolves.toEqual({ kind: 'up-to-date' })
  })
  it('turns a network failure into plain words instead of throwing', async () => {
    const m = fake({
      checkForUpdateAsync: async () => {
        throw new Error('java.net.UnknownHostException: Unable to resolve host "u.expo.dev"')
      },
    })
    await expect(checkAndFetch(m)).resolves.toEqual({
      kind: 'error',
      message: "Couldn't reach the update server. Check your connection and try again.",
    })
  })
  it('turns a download failure into plain words', async () => {
    const m = fake({
      checkForUpdateAsync: async () => ({ isAvailable: true, isRollBackToEmbedded: false }),
      fetchUpdateAsync: async () => {
        throw new Error('Asset hash mismatch')
      },
    })
    await expect(checkAndFetch(m)).resolves.toEqual({ kind: 'error', message: "Couldn't check for updates right now. Try again later." })
  })
})

describe('describeUpdateError', () => {
  it('recognises timeouts and offline errors', () => {
    expect(describeUpdateError(new Error('The request timed out.'))).toMatch(/connection/)
    expect(describeUpdateError(new Error('Network request failed'))).toMatch(/connection/)
  })
  it('never echoes raw internals', () => {
    expect(describeUpdateError(new Error('E_CHECK_UPDATE_FAILED: something internal'))).toBe("Couldn't check for updates right now. Try again later.")
    expect(describeUpdateError(undefined)).toBe("Couldn't check for updates right now. Try again later.")
  })
})

describe('isNewerVersion', () => {
  it('compares by number, not as text', () => {
    expect(isNewerVersion('0.2.0', '0.1.0')).toBe(true)
    expect(isNewerVersion('0.10.0', '0.9.9')).toBe(true)
    expect(isNewerVersion('1.0.0', '0.99.0')).toBe(true)
  })

  it('an equal, older or unreadable version is not newer', () => {
    expect(isNewerVersion('0.2.0', '0.2.0')).toBe(false)
    expect(isNewerVersion('0.1.0', '0.2.0')).toBe(false)
    expect(isNewerVersion('latest', '0.2.0')).toBe(false)
    expect(isNewerVersion('0.2.0', 'unknown')).toBe(false)
  })
})

describe('newerApk', () => {
  const answer = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch
  const android = { android: { version: '0.2.0', url: '/api/mobile/app-download' } }

  it('offers a newer APK as a full link', async () => {
    await expect(newerApk('https://x.test', '0.1.0', answer(android))).resolves.toEqual({
      version: '0.2.0',
      url: 'https://x.test/api/mobile/app-download',
    })
  })

  it('offers nothing to a current phone, or with no release', async () => {
    await expect(newerApk('https://x.test', '0.2.0', answer(android))).resolves.toBeNull()
    await expect(newerApk('https://x.test', '0.1.0', answer({ android: null }))).resolves.toBeNull()
    await expect(newerApk('https://x.test', null, answer(android))).resolves.toBeNull()
  })

  it('a failed check is reported as failed, never as current', async () => {
    await expect(newerApk('https://x.test', '0.1.0', answer(android, false))).resolves.toBe('failed')
    await expect(newerApk('https://x.test', '0.1.0', answer({ android: { version: 2 } }))).resolves.toBe('failed')
    const down = (async () => { throw new Error('offline') }) as unknown as typeof fetch
    await expect(newerApk('https://x.test', '0.1.0', down)).resolves.toBe('failed')
  })
})

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Platform } from 'react-native'
import * as SecureStore from './secureStore'
import * as Crypto from 'expo-crypto'
import { clearMedia } from './mediaCache'
import { mergeGroupReads, resetGroupSeen } from './groupSeen'
import { resetTabBadges } from './tabBadges'
import { resetChatSeen } from './chatSeen'
import { resetAlertReads } from './alertReads'
import * as WebBrowser from 'expo-web-browser'
import * as Linking from 'expo-linking'
import * as Device from 'expo-device'
import Constants, { ExecutionEnvironment } from 'expo-constants'
import { ApiError, createApi, type Api } from './api'
import { API_BASE_URL, IS_OFFICIAL_SERVER, serverTag } from './config'
import { clearWallpaper } from './wallpaper'
import { clearCache, enableCache } from './cache'
import { clearDrafts } from './drafts'
import { setUpdateHold } from './updateHold'
import {
  STATE_CHARSET,
  VERIFIER_CHARSET,
  buildConnectUrl,
  challengeFromVerifier,
  randomString,
  readAuthRedirect,
} from './pkce'
import { t } from './i18n'
import { APP_SCHEME, MOVED_TO_TELLSQUAD_KEY } from './appIdentity'

// A sign-in belongs to the server that issued it: a phone build for another server keeps its
// stored and pending sign-in under keys of its own. The official server keeps the old names, so
// nobody is signed out. The Mac app needs no suffix: its data folder is already per server.
const perServer = (key: string): string => (IS_OFFICIAL_SERVER || Platform.OS === 'web' ? key : `${key}.${serverTag()}`)
const TOKEN_KEY = perServer('bot_inbox_token')

type Status = 'loading' | 'signedOut' | 'signedIn'

interface AuthContextValue {
  status: Status
  api: Api
  /** Resolves to an error message, or null on success / user cancel. */
  signIn: () => Promise<string | null>
  /** Finish a sign-in from a deep link that reached the app outside the auth session (some Android browsers). */
  completeFromUrl: (url: string) => Promise<string | null>
  /** Tellsquad: sign in with the token of a hand-off from the old Bot Inbox app, once confirmed (app/handoff.tsx). */
  adoptToken: (token: string) => Promise<void>
  signOut: () => Promise<void>
  /** Headers for loading our own media (chat images); never send these to another host. */
  mediaHeaders: () => Record<string, string> | undefined
  /** The sign-in token, for the Android keep-alive service (src/keepalive.ts) only. */
  getToken: () => string | null
}

const AuthContext = createContext<AuthContextValue | null>(null)

/** The sign-in in flight. Module scope so a deep link to /auth can finish it too; cleared on first use. */
let pending: { verifier: string; state: string } | null = null
/**
 * The same, on disk: Android may kill the app while the browser is open, and the
 * relaunched app must still be able to finish the sign-in the link comes back with.
 */
const PENDING_KEY = perServer('botinbox.pendingSignIn')
/** The browser session and the /auth deep link can both deliver the same redirect: the second joins the first. */
let completing: Promise<string | null> | null = null
const PENDING_MAX_MS = 10 * 60_000

async function savePending(p: { verifier: string; state: string } | null) {
  try {
    if (p) await SecureStore.setItemAsync(PENDING_KEY, JSON.stringify({ ...p, at: Date.now() }))
    else await SecureStore.deleteItemAsync(PENDING_KEY)
  } catch {
    // Memory still holds it; disk is only the fallback.
  }
}

async function loadPending(): Promise<{ verifier: string; state: string } | null> {
  try {
    const raw = await SecureStore.getItemAsync(PENDING_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as { verifier?: unknown; state?: unknown; at?: unknown }
    if (typeof v.verifier !== 'string' || typeof v.state !== 'string' || typeof v.at !== 'number') return null
    if (Date.now() - v.at > PENDING_MAX_MS) return null
    return { verifier: v.verifier, state: v.state }
  } catch {
    return null
  }
}

export function redirectUri(): string {
  // Expo Go cannot open the app's scheme, so it uses its own exp:// URL, which the server
  // must be set up to accept.
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return Linking.createURL('auth')
  // tellsquad://auth, or botinbox://auth in an old Bot Inbox build (src/appIdentity.ts).
  return `${APP_SCHEME}://auth`
}

function sha256Base64(s: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, s, { encoding: Crypto.CryptoEncoding.BASE64 })
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>('loading')
  const tokenRef = useRef<string | null>(null)

  const clearToken = useCallback(async () => {
    tokenRef.current = null
    clearCache()
    clearDrafts()
    clearWallpaper()
    clearMedia()
    resetGroupSeen()
    resetTabBadges()
    resetChatSeen()
    resetAlertReads()
    setStatus('signedOut')
    await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => undefined)
  }, [])

  const api = useMemo(
    () =>
      createApi({
        baseUrl: API_BASE_URL,
        onGroupList: mergeGroupReads,
        getToken: () => tokenRef.current,
        // Several calls can 401 at once; only the first one clears, and only if the
        // rejected request was made with the token we still hold.
        onUnauthorized: (usedToken) => {
          if (tokenRef.current !== null && tokenRef.current === usedToken) void clearToken()
        },
      }),
    [clearToken],
  )

  useEffect(() => {
    SecureStore.getItemAsync(TOKEN_KEY)
      .then((t) => {
        tokenRef.current = t
        setStatus(t ? 'signedIn' : 'signedOut')
      })
      .catch(() => setStatus('signedOut'))
  }, [])

  const finish = useCallback(
    async (url: string): Promise<string | null> => {
      // Already signed in: a late duplicate of the redirect that did it.
      if (tokenRef.current) return null
      const p = pending ?? (await loadPending())
      pending = null
      void savePending(null)
      // A link with no sign-in waiting for it (an old link, or an attempt from before a restart).
      if (!p) return t('auth.notFinished')
      const r = readAuthRedirect(url, p.state)
      if (!r.ok) {
        if (r.reason === 'state_mismatch') return t('auth.notVerified')
        if (r.reason === 'denied') return null
        return t('error.signInExpired')
      }
      // The verifier is gone from storage now: no update restart until this finishes.
      setUpdateHold('sign-in', true)
      try {
        const { token } = await api.exchangeCode(r.code, p.verifier)
        await SecureStore.setItemAsync(TOKEN_KEY, token)
        tokenRef.current = token
        enableCache()
        setStatus('signedIn')
        return null
      } catch (e) {
        if (e instanceof ApiError && (e.code === 'invalid_grant' || e.status === 400)) return t('error.signInExpired')
        return e instanceof ApiError ? e.message : t('auth.failed')
      } finally {
        setUpdateHold('sign-in', false)
      }
    },
    [api],
  )

  /** Sign in with a token obtained elsewhere (a hand-off the person confirmed, app/handoff.tsx). */
  const adoptToken = useCallback(async (token: string) => {
    await SecureStore.setItemAsync(TOKEN_KEY, token)
    tokenRef.current = token
    enableCache()
    setStatus('signedIn')
  }, [])

  const completeFromUrl = useCallback(
    (url: string): Promise<string | null> => {
      if (completing) return completing
      completing = finish(url).finally(() => {
        completing = null
      })
      return completing
    },
    [finish],
  )

  const signIn = useCallback(async (): Promise<string | null> => {
    const verifier = randomString(64, VERIFIER_CHARSET, Crypto.getRandomBytes)
    const state = randomString(43, STATE_CHARSET, Crypto.getRandomBytes)
    const codeChallenge = await challengeFromVerifier(verifier, sha256Base64)
    pending = { verifier, state }
    await savePending(pending)
    const uri = redirectUri()
    const url = buildConnectUrl(API_BASE_URL, {
      redirectUri: uri,
      state,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      device: Device.deviceName ?? Device.modelName ?? (Platform.OS === 'web' ? 'Mac' : null),
      codeChallenge,
    })
    // The Mac app: the page opens in the person's own browser, and the tellsquad:// link it
    // ends on comes back to the app's /auth screen, which finishes the sign-in.
    if (Platform.OS === 'web') {
      try {
        await Linking.openURL(url)
      } catch {
        pending = null
        void savePending(null)
        return t('auth.browserFailed')
      }
      return null
    }
    let result: WebBrowser.WebBrowserAuthSessionResult
    try {
      result = await WebBrowser.openAuthSessionAsync(url, uri)
    } catch {
      pending = null
      void savePending(null)
      return t('auth.browserFailed')
    }
    if (result.type !== 'success') {
      // A deep link may still finish it (handled by app/auth.tsx); otherwise it was cancelled.
      return null
    }
    return completeFromUrl(result.url)
  }, [completeFromUrl])

  const signOut = useCallback(async () => {
    try {
      await api.signOut()
    } catch {
      // Revocation failing (offline, already revoked) must not keep the user signed in here.
    }
    await SecureStore.deleteItemAsync(MOVED_TO_TELLSQUAD_KEY).catch(() => undefined)
    await clearToken()
  }, [api, clearToken])

  const mediaHeaders = useCallback(
    () => (tokenRef.current ? { Authorization: `Bearer ${tokenRef.current}` } : undefined),
    [],
  )

  const getToken = useCallback(() => tokenRef.current, [])

  const value = useMemo(
    () => ({ status, api, signIn, completeFromUrl, adoptToken, signOut, mediaHeaders, getToken }),
    [status, api, signIn, completeFromUrl, adoptToken, signOut, mediaHeaders, getToken],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const v = useContext(AuthContext)
  if (!v) throw new Error('useAuth outside AuthProvider')
  return v
}

export function useApi(): Api {
  return useAuth().api
}

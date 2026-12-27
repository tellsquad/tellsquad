import { useCallback, useEffect, useRef, useState } from 'react'
import * as WebBrowser from 'expo-web-browser'
import { ActionSheet, type SheetOption } from './ActionSheet'
import { ApiError, type Api, type ApiSession } from './api'
import { useApi, useAuth } from './auth'
import { readCache, writeCache } from './cache'
import { API_BASE_URL, IS_OFFICIAL_SERVER, serverTag } from './config'
import { errorMessage } from './hooks'
import { isMissingRoute, launchTermsLinks, reportOutcome, reviewerLine, TERMS_VERSION, termsState } from './moderation'
import { blockConfirm, personOptions, ReportSheet, reportSheetKey, useTermsGate, type TermsSource } from './ModerationUi'
import { toast } from './toast'
import { t } from './i18n'

/** Blocking, reporting and the community rules for an account on the Launch server. */

const missing = (e: unknown) => e instanceof ApiError && isMissingRoute(e.status, e.code)

export function moderationError(e: unknown, kind: 'block' | 'report' = 'block'): string {
  if (missing(e)) return t('moderation.unavailable')
  if (e instanceof ApiError && e.status === 409 && e.code === 'too_many') return t('block.tooMany')
  if (e instanceof ApiError && kind === 'report' && e.status === 429) return t('report.tooMany')
  return errorMessage(e)
}

// The people this account blocked, as far as this app knows: filled by a load of the list and
// by blocks made here. Kept with the sign-in it belongs to, so another account never reads it.
let blockedFor: { owner: string; ids: Set<string> } | null = null
const listeners = new Set<() => void>()
// Bumped by every block and unblock made here: a list asked for before one is older than it, and
// is dropped rather than undoing it.
let blockRev = 0
function blockedSet(owner: string | null): Set<string> | null {
  return owner && blockedFor?.owner === owner ? blockedFor.ids : null
}
function noteBlocked(owner: string, userId: string, blocked: boolean) {
  blockRev++
  if (blockedFor?.owner !== owner) blockedFor = { owner, ids: new Set() }
  const ids = new Set(blockedFor.ids)
  if (blocked) ids.add(userId)
  else ids.delete(userId)
  blockedFor = { owner, ids }
  for (const l of listeners) l()
}
function noteBlockedList(owner: string, userIds: string[]) {
  blockedFor = { owner, ids: new Set(userIds) }
  for (const l of listeners) l()
}

/** A fingerprint of the sign-in, so what is kept for one account is never read by another. */
export function useBlockOwner(): string | null {
  const { getToken } = useAuth()
  const token = getToken()
  return token ? serverTag(token) : null
}

/** The sign-in as it is at this instant, and whose blocks belong to it. Both are taken together:
 * while `session.current()` holds, `owner` is still the account the answer is for. */
export type SignedIn = { session: ApiSession; owner: string | null }
export function useSignedIn(): () => SignedIn {
  const { api, getToken } = useAuth()
  return useCallback(() => {
    const token = getToken()
    return { session: api.session(), owner: token ? serverTag(token) : null }
  }, [api, getToken])
}

/** Draws again when the known blocks change. */
function useBlockedRedraw() {
  const [, redraw] = useState(0)
  useEffect(() => {
    const l = () => redraw((n) => n + 1)
    listeners.add(l)
    return () => void listeners.delete(l)
  }, [])
}

/**
 * Whether I blocked this person. With `load`, the list is asked for once (a direct chat that
 * became read-only, to tell "you blocked them" apart from "no longer friends").
 */
export function useBlocked(userId: string | null | undefined, load: boolean): boolean {
  const api = useApi()
  const owner = useBlockOwner()
  const signedIn = useSignedIn()
  useBlockedRedraw()
  useEffect(() => {
    if (!load || !owner || !userId) return
    void loadBlocked(api, signedIn()).catch(() => undefined)
  }, [api, signedIn, owner, userId, load])
  return !!userId && !!blockedSet(owner)?.has(userId)
}

/**
 * The list for Settings > Blocked people, kept in step with blocks made elsewhere. `asked` is the
 * sign-in it was asked under; null when that sign-in ended before the answer came, or a block or
 * unblock was made here while it was out (the answer is older than that; ask again).
 */
export async function loadBlocked(api: Api, asked: SignedIn) {
  const rev = blockRev
  const r = await api.blocks()
  if (!asked.owner || !asked.session.current() || rev !== blockRev) return null
  noteBlockedList(asked.owner, r.blocked.map((b) => b.userId))
  return r.blocked
}

type ReportTarget = { name: string; userId: string; target: { groupId: string; messageId: string } | { userId: string } }

/**
 * Report and Block for people on the Launch server. Render `element`; `options(...)` gives the
 * sheet rows for one person (and one of their messages). `onChanged` runs after a block or an
 * unblock made here, so the screen can reload.
 */
export function useLaunchModeration(onChanged?: () => void) {
  const api = useApi()
  const owner = useBlockOwner()
  const signedIn = useSignedIn()
  useBlockedRedraw()
  const [report, setReport] = useState<ReportTarget | null>(null)
  const [confirm, setConfirm] = useState<{ userId: string; name: string; message?: { groupId: string; messageId: string } } | null>(null)
  const changed = useRef(onChanged)
  changed.current = onChanged
  const review = reviewerLine(IS_OFFICIAL_SERVER, API_BASE_URL)

  /** From a line, the server blocks that line's stored writer (it works after they left the chat). */
  const block = async (userId: string, name: string, message?: { groupId: string; messageId: string }) => {
    // Captured before the request: an answer for one account never lands on another.
    const { session, owner: who } = signedIn()
    try {
      await api.block(userId, message)
      if (!session.current() || !who) return
      noteBlocked(who, userId, true)
      toast(t('block.done', { name }))
      changed.current?.()
    } catch (e) {
      if (session.current()) toast(moderationError(e))
    }
  }
  /** Resolves true when the unblock was made under the sign-in that asked for it. */
  const unblock = async (userId: string, name: string): Promise<boolean> => {
    const { session, owner: who } = signedIn()
    try {
      await api.unblock(userId)
      if (!session.current() || !who) return false
      noteBlocked(who, userId, false)
      toast(t('block.undone', { name }))
      changed.current?.()
      return true
    } catch (e) {
      if (session.current()) toast(moderationError(e))
      return false
    }
  }
  const isBlocked = (userId: string) => !!blockedSet(owner)?.has(userId)

  const options = (person: { userId: string; name: string }, message?: { groupId: string; messageId: string }): SheetOption[] => {
    const blocked = isBlocked(person.userId)
    return personOptions(person.name, {
      ...(message
        ? { reportMessage: () => setReport({ name: person.name, userId: person.userId, target: message }) }
        : { report: () => setReport({ name: person.name, userId: person.userId, target: { userId: person.userId } }) }),
      ...(blocked
        ? { unblock: () => void unblock(person.userId, person.name) }
        : { block: () => setConfirm({ userId: person.userId, name: person.name, message }) }),
    })
  }

  const confirmSheet = confirm ? blockConfirm(confirm.name, () => void block(confirm.userId, confirm.name, confirm.message)) : null
  const element = (
    <>
      <ReportSheet
        key={reportSheetKey(owner, report?.userId, report && 'messageId' in report.target ? report.target.messageId : null)}
        target={report ? { name: report.name, message: 'messageId' in report.target, canBlock: !isBlocked(report.userId) } : null}
        reviewer={t(review.key, review.vars)}
        onClose={() => setReport(null)}
        onSend={async (choice) => {
          if (!report) return
          const { session, owner: who } = signedIn()
          let answer: { blocked?: boolean }
          try {
            answer = await api.report(report.target, choice)
          } catch (e) {
            throw new Error(moderationError(e, 'report'))
          }
          const outcome = reportOutcome(choice.alsoBlock, answer)
          if (!session.current() || !who) return outcome
          // Marked blocked only when the server says the block was made.
          if (outcome === 'blocked') {
            noteBlocked(who, report.userId, true)
            changed.current?.()
          }
          return outcome
        }}
      />
      <ActionSheet
        visible={confirmSheet !== null}
        title={confirmSheet?.title}
        subtitle={confirmSheet?.subtitle}
        subtitleLines={0}
        options={confirmSheet?.options ?? []}
        cancel
        onClose={() => setConfirm(null)}
      />
    </>
  )
  // Changes whenever the known blocks do, for lists that redraw only when their inputs change.
  const blockedKey = [...(blockedSet(owner) ?? [])].join(',')
  return { element, options, isBlocked, unblock, blockedKey }
}

/** Accounts on servers without the rules (an older Launch server): never asked, this app run. */
const noRules = new Set<string>()
/** One fetch of the account's rules answer at a time, and none once it is known. */
const priming = new Map<string, Promise<void>>()
/** Where this phone remembers the acceptance: per server and account (a fingerprint, never the token). */
const acceptedKey = (token: string) => `terms_${serverTag()}_${serverTag(token)}`

/**
 * Asks the server once per sign-in whether this account agreed already (on another device, or
 * before this phone forgot): then it is never asked here. Until the answer comes it counts as not
 * agreed. Remembered in the cache, which sign-out clears.
 */
export function primeLaunchTerms(api: Api, token: string | null) {
  if (!token) return
  const key = termsKey(token)
  if (readCache<string>(acceptedKey(token)) === TERMS_VERSION || noRules.has(key) || priming.has(key)) return
  const session = api.session()
  const asked = api
    .termsVersion()
    .then((r) => {
      if (!session.current()) return
      const state = termsState(r.version)
      if ('accepted' in state && state.accepted === TERMS_VERSION) writeCache(acceptedKey(token), TERMS_VERSION)
      if ('noRules' in state) noRules.add(key)
    })
    .catch((e) => {
      // An older server without the rules: never asked. Anything else is asked again next time.
      if (missing(e) && session.current()) noRules.add(key)
    })
    .finally(() => priming.delete(key))
  priming.set(key, asked)
}

/** Fetches the rules answer for whoever is signed in (the app start, and each sign-in). */
export function usePrimeLaunchTerms() {
  const { api, getToken } = useAuth()
  const token = getToken()
  useEffect(() => primeLaunchTerms(api, token), [api, token])
}

/** Accounts whose block list was loaded (or is loading) since the app started. */
const blocksPrimed = new Set<string>()
/**
 * At the start and each sign-in: the rules answer, and the people this account blocked, so a
 * shared group never offers Block for someone already blocked. A failed list is simply asked for
 * again next time.
 */
export function usePrimeLaunchModeration() {
  const { api, getToken } = useAuth()
  const token = getToken()
  usePrimeLaunchTerms()
  useEffect(() => {
    const owner = token ? serverTag(token) : null
    if (!owner || blocksPrimed.has(owner)) return
    blocksPrimed.add(owner)
    const asked = { session: api.session(), owner }
    // Overtaken by a block made here meanwhile: asked once more, as it now stands.
    const load = (tries: number): Promise<void> =>
      loadBlocked(api, asked).then((list) => {
        if (list) return
        if (tries > 1 && asked.session.current()) return load(tries - 1)
        blocksPrimed.delete(owner)
      })
    void load(2).catch(() => blocksPrimed.delete(owner))
  }, [api, token])
}

/**
 * The community rules gate for the Launch account. `allowed()` answers at once: true when this
 * account agreed (or the server has no rules); otherwise it shows the rules and answers false, and
 * the caller does nothing. `agreedNow()` only answers (for work nobody tapped, like a queued line).
 */
export function useLaunchTerms() {
  const { api, getToken } = useAuth()
  const gate = useTermsGate(launchTermsLinks(IS_OFFICIAL_SERVER, API_BASE_URL), (url) => void WebBrowser.openBrowserAsync(url).catch(() => undefined))
  usePrimeLaunchTerms()
  const source = useCallback((): TermsSource | null => {
    const token = getToken()
    if (!token) return null
    const key = termsKey(token)
    const session = api.session()
    return {
      key,
      current: session.current,
      known: () => readCache<string>(acceptedKey(token)) === TERMS_VERSION || noRules.has(key),
      accept: async () => {
        try {
          await api.acceptTerms(TERMS_VERSION)
        } catch (e) {
          // No rules route: nothing to agree to on this server, so it is not asked again.
          if (missing(e)) {
            if (session.current()) noRules.add(key)
            return
          }
          throw new Error(errorMessage(e))
        }
        if (session.current()) writeCache(acceptedKey(token), TERMS_VERSION)
      },
    }
  }, [api, getToken])
  const { allowed: gateAllowed, agreedNow: gateAgreed } = gate
  const allowed = useCallback(() => gateAllowed(source()), [gateAllowed, source])
  const agreedNow = useCallback(() => gateAgreed(source()), [gateAgreed, source])
  return { allowed, agreedNow, element: gate.element }
}

/** The account and server one rules acceptance belongs to (never carried to another account). */
const termsKey = (token: string) => `launch:${serverTag()}:${serverTag(token)}`

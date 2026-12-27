import { useEffect, useState } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import { router } from 'expo-router'
import { ApiError } from './api'
import { useApi } from './auth'
import { errorMessage } from './hooks'
import { handleLine, PersonAvatar } from './friendsUi'
import { usePalette } from './theme'
import { Banner, SmallButton } from './ui'
import type { FriendState, PersonCard } from './types'
import { t } from './i18n'
import { useLaunchModeration, useLaunchTerms } from './launchModeration'

const lookupError = (e: unknown) =>
  e instanceof ApiError && e.status === 404 ? t('friends.notFound') : e instanceof ApiError && e.code === 'invalid_handle' ? t('friends.badId') : errorMessage(e)

/**
 * Someone found by their Bot Inbox ID (typed, or from a friend link), with the one
 * thing to do next: add them, accept their request, or open our chat.
 */
export function FriendLookup({ handle }: { handle: string }) {
  const api = useApi()
  const p = usePalette()
  const [found, setFound] = useState<{ person: PersonCard; state: FriendState; blockedByMe?: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const terms = useLaunchTerms()
  // Bumped to look them up again (after an unblock).
  const [rev, setRev] = useState(0)
  const moderation = useLaunchModeration()

  useEffect(() => {
    let live = true
    setFound(null)
    setError(null)
    api
      .lookupFriend(handle)
      .then((r) => live && setFound(r))
      .catch((e) => live && setError(lookupError(e)))
    return () => {
      live = false
    }
  }, [handle, api, rev])

  const openChat = (groupId: string | null) => {
    if (groupId) router.replace({ pathname: '/group/[id]', params: { id: groupId } })
  }

  const add = async () => {
    if (!found || busy) return
    // Every call here can reach another person (an Accept turns into a new request if theirs
    // was taken back meanwhile): the community rules come first, whatever the card showed.
    if (!terms.allowed()) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.addFriend(handle)
      if (r.status === 'sent') setFound({ person: r.person, state: 'sent' })
      else openChat(r.groupId)
    } catch (e) {
      // I blocked them (the lookup was older than the block): the same card as a lookup that says so.
      if (e instanceof ApiError && e.status === 409 && e.code === 'blocked') setFound((f) => (f ? { ...f, blockedByMe: true } : f))
      else setError(e instanceof ApiError && e.code === 'too_many' ? t('friends.tooMany') : lookupError(e))
    } finally {
      setBusy(false)
    }
  }

  if (!found) {
    return error ? <Banner text={error} /> : <ActivityIndicator style={{ marginTop: 24 }} />
  }
  const rules = terms.element
  const { person, state } = found
  const unblock = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    // Then looked up afresh: what they are to me now comes from the server.
    const done = await moderation.unblock(person.userId, person.name)
    setBusy(false)
    if (done) setRev((n) => n + 1)
  }
  if (found.blockedByMe && state !== 'self') {
    return (
      <View style={{ alignItems: 'center', paddingVertical: 16 }}>
        {error ? <Banner text={error} /> : null}
        <PersonAvatar userId={person.userId} name={person.name} size={64} />
        <Text style={{ color: p.text, fontSize: 20, fontWeight: '700', marginTop: 10 }} numberOfLines={1}>{person.name}</Text>
        {handleLine(person.name, person.handle) ? <Text style={{ color: p.secondary, fontSize: 14, marginTop: 2 }}>{handleLine(person.name, person.handle)}</Text> : null}
        <Text style={{ color: p.secondary, fontSize: 14, marginTop: 10 }}>{t('block.blockedThisPerson')}</Text>
        <SmallButton
          label={t('block.unblock')}
          disabled={busy}
          onPress={() => void unblock()}
          style={{ alignItems: 'center', paddingVertical: 12, paddingHorizontal: 32, marginRight: 0, marginTop: 16, alignSelf: 'stretch' }}
        />
        {moderation.element}
      </View>
    )
  }
  const label =
    state === 'none'
      ? t('friends.add')
      : state === 'incoming'
        ? t('friends.accept')
        : state === 'friends'
          ? t('friends.message')
          : state === 'sent'
            ? t('friends.sent')
            : t('friends.isYou')
  return (
    <View style={{ alignItems: 'center', paddingVertical: 16 }}>
      {error ? <Banner text={error} /> : null}
      <PersonAvatar userId={person.userId} name={person.name} size={64} />
      <Text style={{ color: p.text, fontSize: 20, fontWeight: '700', marginTop: 10 }} numberOfLines={1}>{person.name}</Text>
      {handleLine(person.name, person.handle) ? <Text style={{ color: p.secondary, fontSize: 14, marginTop: 2 }}>{handleLine(person.name, person.handle)}</Text> : null}
      {state === 'incoming' ? <Text style={{ color: p.secondary, fontSize: 14, marginTop: 10 }}>{t('friends.theyAsked')}</Text> : null}
      {state === 'friends' ? <Text style={{ color: p.secondary, fontSize: 14, marginTop: 10 }}>{t('friends.alreadyFriends')}</Text> : null}
      <SmallButton
        label={busy ? t('friends.adding') : label}
        primary={state === 'none' || state === 'incoming' || state === 'friends'}
        disabled={busy || state === 'sent' || state === 'self'}
        onPress={() => void add()}
        style={{ alignItems: 'center', paddingVertical: 12, paddingHorizontal: 32, marginRight: 0, marginTop: 16, alignSelf: 'stretch' }}
      />
      {state === 'sent' ? <Text style={{ color: p.secondary, fontSize: 13, marginTop: 10, textAlign: 'center' }}>{t('friends.sentNote')}</Text> : null}
      {rules}
    </View>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { ApiError } from '../src/api'
import { useApi } from '../src/auth'
import { DesktopSubShell } from '../src/DesktopShell'
import { handleLine, PersonAvatar } from '../src/friendsUi'
import { loadBlocked, moderationError, useLaunchModeration, useSignedIn, type SignedIn } from '../src/launchModeration'
import { isMissingRoute } from '../src/moderation'
import { usePalette } from '../src/theme'
import { Banner, SmallButton } from '../src/ui'
import type { BlockedPerson } from '../src/types'
import { t } from '../src/i18n'

/** Settings > Blocked people: everyone this account blocked, each with Unblock. */
export default function BlockedPeople() {
  const api = useApi()
  const p = usePalette()
  const signedIn = useSignedIn()
  const [list, setList] = useState<BlockedPerson[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const moderation = useLaunchModeration()

  // `asked`: the sign-in this load belongs to; an answer for an earlier one is dropped. An answer
  // overtaken by a block or unblock made meanwhile is asked for once more, so the list (and the
  // first load's spinner) never stays on what it was.
  const load = useCallback(async (asked: SignedIn = signedIn(), again = true): Promise<void> => {
    try {
      const blocked = await loadBlocked(api, asked)
      if (!blocked) {
        if (again && asked.session.current()) return load(asked, false)
        return
      }
      setList(blocked)
      setError(null)
    } catch (e) {
      if (!asked.session.current()) return
      if (e instanceof ApiError && isMissingRoute(e.status, e.code)) setUnavailable(true)
      else setError(moderationError(e))
    }
  }, [api, signedIn])
  useEffect(() => void load(), [load])

  const unblock = async (person: BlockedPerson) => {
    // The refresh after it belongs to the same sign-in as the unblock, or is skipped.
    const asked = signedIn()
    setBusy(person.userId)
    const done = await moderation.unblock(person.userId, person.name)
    if (!asked.session.current()) return
    setBusy(null)
    // Gone from the list at once on the unblock's own answer (the shared state already knows); a
    // refresh after it that fails cannot bring the row back.
    if (done) setList((l) => l?.filter((b) => b.userId !== person.userId) ?? l)
    await load(asked)
  }

  return (
    <DesktopSubShell active="settings" title={t('block.title')} backHref="/settings">
      <ScrollView
        style={{ flex: 1, backgroundColor: p.groupedBg }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true)
              void load().finally(() => setRefreshing(false))
            }}
          />
        }
      >
        {error ? <Banner text={error} /> : null}
        {unavailable ? (
          <Text style={[styles.note, { color: p.secondary }]}>{t('moderation.unavailable')}</Text>
        ) : (
          <>
            <Text style={[styles.note, { color: p.secondary }]}>{t('block.hint')}</Text>
            {list === null ? (
              error ? null : <ActivityIndicator style={{ marginVertical: 16 }} />
            ) : list.length === 0 ? (
              <Text style={[styles.note, { color: p.secondary }]}>{t('block.empty')}</Text>
            ) : (
              <View style={[styles.group, { backgroundColor: p.card, borderColor: p.border }]}>
                {list.map((b, i) => (
                  <View key={b.userId} style={[styles.row, i > 0 && { borderTopColor: p.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
                    <PersonAvatar userId={b.userId} name={b.name} />
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <Text style={{ color: p.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>{b.name}</Text>
                      {b.handle && handleLine(b.name, b.handle) ? (
                        <Text style={{ color: p.secondary, fontSize: 13, marginTop: 2 }} numberOfLines={1}>{handleLine(b.name, b.handle)}</Text>
                      ) : null}
                    </View>
                    <SmallButton label={t('block.unblock')} disabled={busy === b.userId} onPress={() => void unblock(b)} style={{ marginRight: 0 }} />
                  </View>
                ))}
              </View>
            )}
          </>
        )}
        <View style={{ height: 32 }} />
      </ScrollView>
      {moderation.element}
    </DesktopSubShell>
  )
}

const styles = StyleSheet.create({
  note: { fontSize: 14, marginHorizontal: 32, marginTop: 20, marginBottom: 4 },
  group: { marginHorizontal: 16, marginTop: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10 },
})

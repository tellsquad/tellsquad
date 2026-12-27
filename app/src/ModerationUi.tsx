import { useCallback, useEffect, useRef, useState } from 'react'
import { KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'
import type { SheetOption } from './ActionSheet'
import { usePalette } from './theme'
import { toast } from './toast'
import { t } from './i18n'
import { alsoBlockByDefault, REASON_LABEL, REPORT_NOTE_MAX, REPORT_REASONS, reportNote, type ReportReason } from './moderation'

/**
 * The screens for blocking, reporting and the community rules. They are shared by both kinds
 * of account (the Launch server and Tellsquad servers), so nothing here talks to a server:
 * each caller passes what to do.
 */

export type ReportChoice = { reason: ReportReason; note?: string; alsoBlock: boolean }

function Button({ label, onPress, primary, disabled }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  const p = usePalette()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.button,
        disabled
          ? { backgroundColor: p.chip, borderColor: p.buttonBorder }
          : primary
            ? { backgroundColor: p.primary, borderColor: p.primary }
            : { backgroundColor: pressed ? p.chip : p.card, borderColor: p.buttonBorder },
      ]}
    >
      <Text style={{ color: disabled ? p.secondary : primary ? p.onPrimary : p.primary, fontWeight: '600', fontSize: 15 }}>{label}</Text>
    </Pressable>
  )
}

/** The ReportSheet key: one per account and target, so nothing of one report reaches another. */
export function reportSheetKey(...parts: (string | number | null | undefined)[]): string {
  return JSON.stringify(parts.map((x) => x ?? null))
}

/**
 * Report a message or a person: a reason, an optional note, and whether to block them too.
 * `reviewer` says who will read it (see reviewerLine). Nothing about what happens next is shown.
 *
 * Give it a `key` naming the account and what is reported (see reportSheetKey): each target then
 * opens with fresh state, and a report still on its way for an earlier one, once answered,
 * neither closes nor thanks for the sheet now showing.
 */
export function ReportSheet({
  target,
  reviewer,
  onSend,
  onClose,
}: {
  /** null hides the sheet. `canBlock`: false when they are blocked already. */
  target: { name: string; message: boolean; canBlock?: boolean } | null
  reviewer: string
  /** Resolves 'notBlocked' when the report went in but the block asked for was not made. */
  onSend: (choice: ReportChoice) => Promise<'reported' | 'blocked' | 'notBlocked' | void>
  onClose: () => void
}) {
  const p = usePalette()
  const [reason, setReason] = useState<ReportReason | null>(null)
  const [note, setNote] = useState('')
  const [alsoBlock, setAlsoBlock] = useState(false)
  // Once ticked or unticked by hand, a later reason leaves the box alone.
  const touched = useRef(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const visible = target !== null
  // False once this sheet is gone (another target, another account, or the screen closed).
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  useEffect(() => {
    if (!visible) return
    setReason(null)
    setNote('')
    setAlsoBlock(false)
    touched.current = false
    setError(null)
  }, [visible])
  const close = () => {
    if (!sending) onClose()
  }
  const pick = (r: ReportReason) => {
    setReason(r)
    if (!touched.current) setAlsoBlock(alsoBlockByDefault(r))
  }
  const canBlock = target?.canBlock !== false
  const send = async () => {
    if (!reason || sending) return
    setSending(true)
    setError(null)
    try {
      const name = target?.name ?? ''
      const outcome = await onSend({ reason, note: reportNote(note), alsoBlock: canBlock && alsoBlock })
      if (!live.current) return
      onClose()
      toast(outcome === 'notBlocked' ? t('report.thanksNotBlocked', { name }) : t('report.thanks'))
    } catch (e) {
      if (live.current) setError(e instanceof Error && e.message ? e.message : t('error.server'))
    } finally {
      if (live.current) setSending(false)
    }
  }
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel={t('common.close')}>
          <Pressable style={[styles.card, { backgroundColor: p.card }]}>
            <ScrollView bounces={false} keyboardShouldPersistTaps="handled">
              <Text style={{ color: p.text, fontSize: 17, fontWeight: '600' }} numberOfLines={2}>
                {target?.message ? t('report.titleMessage') : t('report.titlePerson', { name: target?.name ?? '' })}
              </Text>
              <Text style={{ color: p.secondary, fontSize: 14, marginTop: 4 }}>{t('report.why')}</Text>
              <View accessibilityRole="radiogroup" style={{ marginTop: 8 }}>
                {REPORT_REASONS.map((r) => {
                  const on = reason === r
                  return (
                    <Pressable
                      key={r}
                      onPress={() => pick(r)}
                      disabled={sending}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: on }}
                      style={({ pressed }) => [styles.choice, pressed && { backgroundColor: p.chip }]}
                    >
                      <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={21} color={on ? p.primary : p.secondary} />
                      <Text style={{ color: p.text, fontSize: 15.5, marginLeft: 10, flex: 1 }}>{t(REASON_LABEL[r])}</Text>
                    </Pressable>
                  )
                })}
              </View>
              {reason === 'child_safety' || reason === 'violence' ? (
                <Text style={{ color: p.danger, fontSize: 13.5, marginTop: 6 }}>{t('report.emergency')}</Text>
              ) : null}
              <TextInput
                value={note}
                onChangeText={setNote}
                editable={!sending}
                multiline
                maxLength={REPORT_NOTE_MAX}
                accessibilityLabel={t('report.notePlaceholder')}
                placeholder={t('report.notePlaceholder')}
                placeholderTextColor={p.secondary}
                style={[styles.note, { color: p.text, backgroundColor: p.input, borderColor: p.border }]}
              />
              <Text style={{ color: p.secondary, fontSize: 12, textAlign: 'right', marginTop: 4 }}>
                {note.length}/{REPORT_NOTE_MAX}
              </Text>
              {canBlock ? (
                <Pressable
                  onPress={() => {
                    touched.current = true
                    setAlsoBlock((x) => !x)
                  }}
                  disabled={sending}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: alsoBlock }}
                  style={styles.choice}
                >
                  <Ionicons name={alsoBlock ? 'checkbox' : 'square-outline'} size={21} color={alsoBlock ? p.primary : p.secondary} />
                  <Text style={{ color: p.text, fontSize: 15.5, marginLeft: 10, flex: 1 }} numberOfLines={2}>
                    {t('report.alsoBlock', { name: target?.name ?? '' })}
                  </Text>
                </Pressable>
              ) : null}
              <Text style={{ color: p.secondary, fontSize: 13, marginTop: 8 }}>{reviewer}</Text>
              {error ? (
                <Text accessibilityLiveRegion="polite" style={{ color: p.danger, marginTop: 8 }}>
                  {error}
                </Text>
              ) : null}
              <View style={styles.buttons}>
                <Button label={t('common.cancel')} disabled={sending} onPress={close} />
                <Button label={sending ? t('report.sending') : t('report.send')} primary disabled={!reason || sending} onPress={() => void send()} />
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  )
}

/** The confirm sheet for blocking someone: what it does, then one red button. */
export function blockConfirm(name: string, onBlock: () => void): { title: string; subtitle: string; options: SheetOption[] } {
  return {
    title: t('block.confirmTitle', { name }),
    subtitle: t('block.confirmBody'),
    options: [{ label: t('block.block'), icon: 'ban-outline', danger: true, onPress: onBlock }],
  }
}

/** Report and Block for one person, as rows of an action sheet. */
export function personOptions(
  name: string,
  handlers: { report?: () => void; reportMessage?: () => void; block?: () => void; unblock?: () => void },
): SheetOption[] {
  return [
    ...(handlers.reportMessage ? [{ label: t('report.message'), icon: 'flag-outline', onPress: handlers.reportMessage } as SheetOption] : []),
    ...(handlers.report ? [{ label: t('report.person', { name }), icon: 'flag-outline', onPress: handlers.report } as SheetOption] : []),
    ...(handlers.unblock
      ? [{ label: t('block.unblockName', { name }), icon: 'checkmark-circle-outline', onPress: handlers.unblock } as SheetOption]
      : handlers.block
        ? [{ label: t('block.blockName', { name }), icon: 'ban-outline', danger: true, onPress: handlers.block } as SheetOption]
        : []),
  ]
}

const RULES = ['terms.rule1', 'terms.rule2', 'terms.rule3', 'terms.rule4', 'terms.rule5'] as const

/**
 * The community rules, asked once per account before the first message to other people.
 * There is no way past it but "I agree"; "Not now" drops the action that asked.
 */
export function TermsModal({
  visible,
  links,
  openLink = (url) => void Linking.openURL(url).catch(() => undefined),
  onAgree,
  onCancel,
}: {
  visible: boolean
  links: { terms?: string; privacy?: string }
  openLink?: (url: string) => void
  onAgree: () => Promise<void>
  onCancel: () => void
}) {
  const p = usePalette()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (visible) setError(null)
  }, [visible])
  const agree = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await onAgree()
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t('error.server'))
    } finally {
      setBusy(false)
    }
  }
  const linkRows = [
    links.terms ? { label: t('settings.linkTerms'), url: links.terms } : null,
    links.privacy ? { label: t('settings.linkPrivacy'), url: links.privacy } : null,
  ].filter((x): x is { label: string; url: string } => x !== null)
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => {
      if (!busy) onCancel()
    }} statusBarTranslucent>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: p.card }]}>
          <ScrollView bounces={false}>
            <Text style={{ color: p.text, fontSize: 18, fontWeight: '700' }} accessibilityRole="header">
              {t('terms.title')}
            </Text>
            <Text style={{ color: p.secondary, fontSize: 14, marginTop: 6 }}>{t('terms.intro')}</Text>
            {RULES.map((key) => (
              <View key={key} style={{ flexDirection: 'row', marginTop: 8 }}>
                <Ionicons name="remove-circle-outline" size={17} color={p.danger} style={{ marginTop: 1 }} />
                <Text style={{ color: p.text, fontSize: 15, marginLeft: 8, flex: 1 }}>{t(key)}</Text>
              </View>
            ))}
            <Text style={{ color: p.secondary, fontSize: 14, marginTop: 12 }}>{t('terms.enforce')}</Text>
            {linkRows.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 }}>
                {linkRows.map((l) => (
                  <Pressable key={l.url} onPress={() => openLink(l.url)} accessibilityRole="link" hitSlop={8} style={{ marginRight: 16 }}>
                    <Text style={{ color: p.primary, fontSize: 14 }}>{l.label}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {error ? (
              <Text accessibilityLiveRegion="polite" style={{ color: p.danger, marginTop: 8 }}>
                {error}
              </Text>
            ) : null}
            <View style={styles.buttons}>
              <Button label={t('terms.notNow')} disabled={busy} onPress={onCancel} />
              <Button label={t('terms.agree')} primary disabled={busy} onPress={() => void agree()} />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  )
}

/**
 * Where the rules gate reads and records acceptance for one account. `key` names the account
 * and server (an acceptance is never carried to another account); `known()` says, without
 * waiting on anything, whether this account already agreed (as last heard from the server, or
 * the server has no rules); `current()` turns false once the person signed out or switched.
 */
export type TermsSource = {
  key: string
  known: () => boolean
  accept: () => Promise<void>
  current: () => boolean
}

/** Accounts that agreed to TERMS_VERSION here while the app has been open. */
const agreed = new Set<string>()

/**
 * The community rules, asked before anything reaches other people. `allowed(source)` answers at
 * once: true when the account already agreed, so the action goes on as it always did; otherwise
 * it shows the rules and answers false, and the action does nothing at all (what was typed,
 * picked or queued stays as it is). Having agreed, the person taps again. Render `element`.
 */
export function useTermsGate(links: { terms?: string; privacy?: string }, openLink?: (url: string) => void) {
  const [ask, setAsk] = useState<TermsSource | null>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const agreedNow = useCallback((source: TermsSource | null) => !!source && (agreed.has(source.key) || source.known()), [])
  const allowed = useCallback(
    (source: TermsSource | null): boolean => {
      if (agreedNow(source)) return true
      if (source && open.current) setAsk(source)
      return false
    },
    [agreedNow],
  )
  const element = (
    <TermsModal
      visible={ask !== null}
      links={links}
      openLink={openLink}
      onCancel={() => setAsk(null)}
      onAgree={async () => {
        const a = ask
        if (!a) return
        await a.accept()
        if (a.current()) agreed.add(a.key)
        setAsk(null)
      }}
    />
  )
  return { allowed, agreedNow, element }
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.4)' },
  card: { borderRadius: 16, padding: 18, alignSelf: 'center', width: '100%', maxWidth: 520, maxHeight: '90%' },
  choice: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, paddingHorizontal: 4, borderRadius: 8 },
  note: { marginTop: 10, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, minHeight: 72, textAlignVertical: 'top' },
  // Wraps: a long Cancel or Send (French, German, Russian) goes to its own line on a narrow phone.
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8, marginTop: 14 },
  button: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 9 },
})

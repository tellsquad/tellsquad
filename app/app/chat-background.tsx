import { useEffect, useRef, useState } from 'react'
import { Image, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { DesktopSubShell } from '../src/DesktopShell'
import { t } from '../src/i18n'
import { pickFile } from '../src/pickFile'
import { darkPalette, lightPalette, useEffectiveScheme, usePalette } from '../src/theme'
import { preparePhoto, presets, saveWallpaper, useWallpaper, type Wallpaper } from '../src/wallpaper'
import { isDarkWallpaper, useWallpaperBubbles, WallpaperSurface } from '../src/WallpaperSurface'

export default function ChatBackground() {
  const p = usePalette()
  const effectiveScheme = useEffectiveScheme()
  const insets = useSafeAreaInsets()
  const saved = useWallpaper()
  const [draft, setDraft] = useState<Wallpaper>(saved)
  const previewScheme: 'light' | 'dark' = isDarkWallpaper(draft) ? 'dark' : effectiveScheme
  const pp = previewScheme === 'dark' ? darkPalette : lightPalette
  const bubbles = useWallpaperBubbles(draft, previewScheme)
  const { width, height, fontScale } = useWindowDimensions()
  // Short windows and large accessibility text need the entire picker to scroll.
  const pinPreview = height >= 460 && fontScale < 1.85
  const [photo, setPhoto] = useState(saved.kind === 'photo' ? saved : null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  async function choosePhoto() {
    setError('')
    setBusy(true)
    let objectUrl: string | undefined
    try {
      const result = await pickFile('wallpaper')
      if ('file' in result && Platform.OS === 'web' && result.file.uri.startsWith('blob:')) objectUrl = result.file.uri
      if (!live.current) return
      if (!result.ok) {
        if (result.reason !== 'cancelled') setError(t(result.reason === 'too_large' ? 'wall.large' : 'wall.error'))
        return
      }
      const uri = await preparePhoto(result.file.uri)
      if (Platform.OS !== 'web') await Image.getSize(uri)
      if (live.current) {
        const next = { kind: 'photo' as const, uri }
        setPhoto(next)
        setDraft(next)
      }
    } catch { if (live.current) setError(t('wall.error')) }
    finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      if (live.current) setBusy(false)
    }
  }
  function apply() {
    try {
      saveWallpaper(draft)
      if (router.canGoBack()) router.back()
      else router.replace('/settings')
    } catch { setError(t('wall.saveError')) }
  }
  const options: Wallpaper[] = presets.map(kind => ({ kind }))
  if (photo) options.push(photo)
  const preview = (
    <View style={[s.preview, { borderColor: p.buttonBorder, minHeight: height >= 760 ? 180 : 132 }]} accessibilityLabel={t('wall.preview')}>
      <WallpaperSurface value={draft} schemeOverride={previewScheme} />
      <View style={[s.incoming, bubbles?.outline ?? { borderWidth: StyleSheet.hairlineWidth, borderColor: pp.botBubbleBorder }, { backgroundColor: bubbles?.incomingColor ?? pp.botBubble }]}>
        <Text style={[s.words, { color: pp.text }]}>{t('wall.incoming')}</Text>
      </View>
      <View style={[s.outgoing, bubbles?.outline, { backgroundColor: pp.mineBubble }]}>
        <Text style={[s.words, { color: pp.onMine }]}>{t('wall.outgoing')}</Text>
      </View>
    </View>
  )
  return (
    <DesktopSubShell active="settings" title={t('wall.title')} backHref="/settings">
    <View style={{ flex: 1, backgroundColor: p.groupedBg }}>
      {pinPreview && <View style={s.previewHeader}>{preview}</View>}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={s.page}>
        {!pinPreview && preview}
        <Text style={[s.caption, { color: p.secondary }]}>{t('wall.scope')}</Text>
        <Pressable disabled={busy} accessibilityLabel={t('wall.choose')} accessibilityRole="button" onPress={() => void choosePhoto()} style={[s.upload, { borderColor: p.buttonBorder, backgroundColor: p.card }]}>
          <Ionicons name="images-outline" color={p.primary} size={22} />
          <Text style={[s.words, { color: p.text, flex: 1 }]}>{t('wall.choose')}</Text>
          <Ionicons name="add" color={p.secondary} size={19} />
        </Pressable>
        <View role="radiogroup" aria-label={t('wall.title')} style={s.grid}>
          {options.map((value, index) => {
            const checked = draft.kind === value.kind
            return (
              <Pressable key={value.kind} nativeID={'wallpaper-' + value.kind}
                {...(Platform.OS === 'web' ? {
                  tabIndex: checked ? 0 as const : -1 as const,
                  onKeyDown: e => {
                    const key = (e.nativeEvent as unknown as KeyboardEvent).key
                    const n = options.length
                    const step = ['ArrowRight', 'ArrowDown'].includes(key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(key) ? -1 : 0
                    if (!step && key !== 'Home' && key !== 'End' && key !== ' ' && key !== 'Enter') return
                    e.preventDefault()
                    const next = options[key === 'Home' ? 0 : key === 'End' ? n - 1 : (index + step + n) % n]
                    setError('')
                    setDraft(next)
                    document.getElementById('wallpaper-' + next.kind)?.focus()
                  },
                } : {})} accessibilityRole="radio" aria-checked={checked} accessibilityState={Platform.OS === 'web' ? undefined : { checked }} accessibilityLabel={t(`wall.${value.kind}`)}
                onPress={() => { setError(''); setDraft(value) }} style={[s.tile, width >= 390 && s.compactTile]}>
                <View style={[s.swatch, { borderColor: checked ? p.primary : p.buttonBorder, borderWidth: checked ? 3 : 1 }]}>
                  <WallpaperSurface value={value} />
                  {checked && <View style={[s.check, { backgroundColor: p.primary }]}><Ionicons name="checkmark" size={15} color={p.onPrimary} /></View>}
                </View>
                <Text style={{ fontSize: 14, color: checked ? p.primary : p.text, fontWeight: checked ? '700' : '500' }}>{t(`wall.${value.kind}`)}</Text>
              </Pressable>
            )
          })}
        </View>
      </ScrollView>
      <View style={[s.footer, { backgroundColor: p.card, borderTopColor: p.border, paddingBottom: Math.max(10, insets.bottom) }]}>
        <View style={s.footerContent}>
          {error ? <Text accessibilityRole="alert" style={{ color: p.danger }}>{error}</Text> : null}
          <Pressable accessibilityRole="button" disabled={busy} onPress={apply} style={({ pressed }) => ({ minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: p.primary, opacity: busy || pressed ? .75 : 1 })}>
            <Text style={{ color: p.onPrimary, fontSize: 16, fontWeight: '600' }}>{t('wall.apply')}</Text>
          </Pressable>
        </View>
      </View>
    </View>
    </DesktopSubShell>
  )
}
const s = StyleSheet.create({
  page: { alignSelf: 'center', width: '100%', maxWidth: 600, padding: 16, gap: 16 },
  previewHeader: { alignSelf: 'center', width: '100%', maxWidth: 600, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, paddingHorizontal: 16 },
  footerContent: { alignSelf: 'center', width: '100%', maxWidth: 568, gap: 6 },
  preview: { borderRadius: 18, overflow: 'hidden', padding: 14, justifyContent: 'center', gap: 10, borderWidth: 1 },
  incoming: { alignSelf: 'flex-start', maxWidth: '84%', borderRadius: 13, borderBottomStartRadius: 4, paddingHorizontal: 12, paddingVertical: 9 },
  outgoing: { alignSelf: 'flex-end', maxWidth: '84%', borderRadius: 13, borderBottomEndRadius: 4, paddingHorizontal: 12, paddingVertical: 9 },
  words: { fontSize: 16, lineHeight: 22 },
  caption: { fontSize: 14, lineHeight: 20 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { width: '46%', flexGrow: 1, maxWidth: '49%', gap: 5, paddingBottom: 3 },
  compactTile: { width: '31%', maxWidth: '31%' },
  swatch: { height: 64, borderRadius: 10, overflow: 'hidden' },
  check: { position: 'absolute', top: 5, end: 5, width: 21, height: 21, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  upload: { minHeight: 50, borderRadius: 12, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
})

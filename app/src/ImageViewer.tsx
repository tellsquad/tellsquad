import Ionicons from '@expo/vector-icons/Ionicons'
import { type ComponentProps, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Animated, I18nManager, Image, Modal, PanResponder, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorMessage } from './hooks'
import { cacheMedia, cachedMedia, forgetMedia } from './mediaCache'
import { copyImage, type ImageSrc, type LocalImage, localImage, openImageWith, saveImage } from './imageActions'
import { ActionSheet } from './ActionSheet'
import { rightClick } from './rightClick'
import { copyDesktopImage, downloadDesktopImage } from './desktopImageActions'
import { toast } from './toast'
import { clampOffset, distance, MIN_ZOOM, pinchZoom, TAP_ZOOM } from './zoom'
import { dragOffset, swipeStep } from './galleryLogic'
import { t } from './i18n'

// Two taps closer than this are a double tap; a lone tap waits this long before it closes the viewer.
const DOUBLE_TAP_MS = 280
// A finger that moves less than this is a tap, not a drag.
const TAP_SLOP = 8
// How long a picture takes to slide out and the next one in.
const SLIDE_MS = 160
// Right to left (Arabic): the next picture comes from the left, and the app swaps left and
// right in layout (i18n.ts), so the previous arrow sits on the right. Gestures and slides
// are measured on screen, so they are mirrored here by hand.
const FLIP = I18nManager.isRTL ? -1 : 1

type Action = 'copy' | 'save' | 'open'

/**
 * A picture full screen: pinch with two fingers to zoom, drag to move around a
 * zoomed picture, double tap to zoom in or back out. A tap (or the X) closes it.
 * Below it: Copy, Save, and on Android Open with (see imageActions).
 * With onPrev / onNext (a chat's other pictures, see gallery.tsx), dragging an unzoomed
 * picture sideways or the arrows at the sides go to the one before or after.
 * Plain PanResponder, no gesture library, so it ships without a new app build.
 */
export function ImageViewer({
  source,
  name,
  visible,
  onClose,
  onPrev,
  onNext,
  position,
  pictureKey,
}: {
  source: ImageSrc
  name: string
  visible: boolean
  onClose: () => void
  /** The picture before this one in the chat, if there is one; false if it could not be shown. */
  onPrev?: () => boolean | void
  /** The picture after this one in the chat, if there is one; false if it could not be shown. */
  onNext?: () => boolean | void
  /** Where this picture is among the chat's, e.g. 3 of 7. */
  position?: { n: number; total: number }
  /** Which of the chat's pictures this is; a change means another picture (its link may change on its own). */
  pictureKey?: string
}) {
  const insets = useSafeAreaInsets()
  // Read when a gesture ends, so the gesture handler is made once and a redraw of the
  // chat behind (a poll) never swaps it in the middle of a drag.
  const cb = useRef({ onClose, onPrev, onNext })
  cb.current = { onClose, onPrev, onNext }
  const shownNow = useRef(visible)
  shownNow.current = visible
  const [busy, setBusy] = useState<Action | null>(null)
  const [menu, setMenu] = useState(false)
  const [feedback, setFeedback] = useState('')
  const opening = useRef(0)
  useEffect(() => {
    setFeedback('')
    setMenu(false)
    return () => { opening.current++ }
  }, [visible, pictureKey ?? source.uri])
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(''), 3500)
    return () => clearTimeout(timer)
  }, [feedback])
  const pic = useViewerPicture(source, visible)
  // The picture as a file, fetched on the first action of each opening.
  const local = useRef<Promise<LocalImage> | null>(null)
  useEffect(() => {
    local.current = null
  }, [visible, source.uri])
  const act = async (action: Action) => {
    if (busy) return
    setBusy(action)
    const current = opening.current
    try {
      if (Platform.OS === 'web') {
        setFeedback('')
        const original = pic.full ? { uri: pic.full } : source
        if (action === 'copy') {
          await copyDesktopImage(original)
          if (opening.current === current) setFeedback(t('image.copied'))
        } else if (action === 'save') {
          await downloadDesktopImage(original, name)
        }
        return
      }
      // The full picture once it is on this device; otherwise downloaded for the action.
      local.current ??= localImage(pic.full?.startsWith('file://') ? { uri: pic.full } : source, name)
      const img = await local.current.catch((e: unknown) => {
        local.current = null
        throw e
      })
      if (action === 'copy') {
        await copyImage(img)
        toast(t('image.copied'))
      } else if (action === 'save') {
        if ((await saveImage(img)) && Platform.OS === 'android') toast(t('common.saved'))
      } else {
        await openImageWith(img)
      }
    } catch (e) {
      if (Platform.OS === 'web') {
        if (opening.current === current) setFeedback(e instanceof Error && e.message ? e.message : errorMessage(e))
      } else toast(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  const actions: { key: Action; label: string; icon: ComponentProps<typeof Ionicons>['name'] }[] = [
    { key: 'copy', label: t('image.copy'), icon: 'copy-outline' },
    { key: 'save', label: Platform.OS === 'ios' ? t('image.saveShare') : t('common.save'), icon: 'download-outline' },
    ...(Platform.OS === 'android' ? [{ key: 'open' as const, label: t('image.openWith'), icon: 'open-outline' as const }] : []),
  ]
  const zoom = useRef(new Animated.Value(1)).current
  const tx = useRef(new Animated.Value(0)).current
  const ty = useRef(new Animated.Value(0)).current
  const s = useRef({
    zoom: 1,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    // The pinch under way: where it started.
    pinchFrom: 0,
    pinchZoomFrom: 1,
    // The one finger moving the picture: where it was last.
    lastX: null as number | null,
    lastY: null as number | null,
    moved: false,
    startX: 0,
    startY: 0,
    lastTap: 0,
    closeTimer: null as ReturnType<typeof setTimeout> | null,
    // A sideways drag of an unzoomed picture, toward the one before or after.
    swiping: false,
    pinched: false,
    dx: 0,
    dy: 0,
    // Set while one picture slides out: the side the next one comes in from.
    enter: 0 as -1 | 0 | 1,
    // Counts slides; closing bumps it, so a slide still running asks for nothing.
    slide: 0,
    slideTimer: null as ReturnType<typeof setTimeout> | null,
  }).current

  const apply = (animated: boolean) => {
    if (animated) {
      Animated.parallel([
        Animated.timing(zoom, { toValue: s.zoom, duration: 180, useNativeDriver: true }),
        Animated.timing(tx, { toValue: s.x, duration: 180, useNativeDriver: true }),
        Animated.timing(ty, { toValue: s.y, duration: 180, useNativeDriver: true }),
      ]).start()
    } else {
      zoom.setValue(s.zoom)
      tx.setValue(s.x)
      ty.setValue(s.y)
    }
  }

  const reset = () => {
    s.zoom = 1
    s.x = 0
    s.y = 0
    apply(false)
  }

  // Each opening starts at full view.
  useEffect(() => {
    if (visible) reset()
    return () => {
      if (s.closeTimer) clearTimeout(s.closeTimer)
      s.closeTimer = null
      if (s.slideTimer) clearTimeout(s.slideTimer)
      s.slideTimer = null
      s.slide++
      s.enter = 0
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  // Another picture: shown at full view, sliding in from the side it was asked for.
  useEffect(() => {
    const from = s.enter
    s.enter = 0
    if (s.slideTimer) clearTimeout(s.slideTimer)
    s.slideTimer = null
    reset()
    if (from && s.w) {
      tx.setValue(from * s.w * FLIP)
      Animated.timing(tx, { toValue: 0, duration: SLIDE_MS, useNativeDriver: true }).start()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pictureKey ?? source.uri])

  // Slide this picture out toward `step` and ask for the next (1) or previous (-1) one.
  const back = () => Animated.timing(tx, { toValue: 0, duration: SLIDE_MS, useNativeDriver: true }).start()
  const go = (step: -1 | 1) => {
    if (!(step > 0 ? cb.current.onNext : cb.current.onPrev)) {
      back()
      return
    }
    if (s.closeTimer) clearTimeout(s.closeTimer)
    s.closeTimer = null
    s.lastTap = 0
    const slide = ++s.slide
    Animated.timing(tx, { toValue: -step * (s.w || 400) * FLIP, duration: SLIDE_MS, useNativeDriver: true }).start(({ finished }) => {
      // Closed, or another slide began, while this one ran: it no longer asks for anything.
      if (slide !== s.slide || !shownNow.current) return
      const to = step > 0 ? cb.current.onNext : cb.current.onPrev
      s.enter = step
      if (!finished || !to || to() === false) {
        s.enter = 0
        back()
        return
      }
      // The new picture slides in when it arrives; if it never does, bring this one back.
      s.slideTimer = setTimeout(() => {
        s.slideTimer = null
        if (s.enter) {
          s.enter = 0
          back()
        }
      }, 600)
    })
  }

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          const t = e.nativeEvent.touches
          // A new touch is not a lone tap's close: it may be the second tap, or a pinch.
          if (s.closeTimer) clearTimeout(s.closeTimer)
          s.closeTimer = null
          s.moved = false
          s.startX = t[0]?.pageX ?? 0
          s.startY = t[0]?.pageY ?? 0
          s.lastX = null
          s.lastY = null
          s.pinchFrom = t.length >= 2 ? distance(t[0], t[1]) : 0
          s.pinchZoomFrom = s.zoom
          s.swiping = false
          s.pinched = t.length >= 2
          s.dx = 0
          s.dy = 0
        },
        onPanResponderMove: (e) => {
          const t = e.nativeEvent.touches
          if (t.length >= 2) {
            const d = distance(t[0], t[1])
            // The second finger can land after the first: the pinch starts then.
            if (!s.pinchFrom) {
              s.pinchFrom = d
              s.pinchZoomFrom = s.zoom
            }
            s.moved = true
            s.pinched = true
            // A second finger ends a sideways drag: the picture goes back to the middle.
            if (s.swiping) {
              s.swiping = false
              s.x = 0
            }
            s.lastX = null
            s.lastY = null
            s.zoom = pinchZoom(s.pinchZoomFrom, s.pinchFrom, d)
            const c = clampOffset(s.x, s.y, s.zoom, s.w, s.h)
            s.x = c.x
            s.y = c.y
            apply(false)
            return
          }
          // Back to one finger: a later second finger starts a new pinch from here.
          s.pinchFrom = 0
          const f = t[0]
          if (!f) return
          if (Math.abs(f.pageX - s.startX) > TAP_SLOP || Math.abs(f.pageY - s.startY) > TAP_SLOP) s.moved = true
          s.dx = f.pageX - s.startX
          s.dy = f.pageY - s.startY
          // An unzoomed picture dragged sideways follows the finger toward the next one.
          if (s.zoom <= MIN_ZOOM && !s.pinched && (s.swiping || (Math.abs(s.dx) > TAP_SLOP && Math.abs(s.dx) > Math.abs(s.dy)))) {
            s.swiping = true
            tx.setValue(dragOffset(s.dx * FLIP, !!cb.current.onPrev, !!cb.current.onNext) * FLIP)
            return
          }
          if (s.zoom > MIN_ZOOM && s.lastX !== null && s.lastY !== null) {
            const c = clampOffset(s.x + f.pageX - s.lastX, s.y + f.pageY - s.lastY, s.zoom, s.w, s.h)
            s.x = c.x
            s.y = c.y
            apply(false)
          }
          s.lastX = f.pageX
          s.lastY = f.pageY
        },
        onPanResponderRelease: () => {
          s.pinchFrom = 0
          s.lastX = null
          s.lastY = null
          if (s.swiping) {
            s.swiping = false
            const step = swipeStep(s.dx * FLIP, s.dy, s.w, !!cb.current.onPrev, !!cb.current.onNext)
            if (step) go(step)
            else back()
            return
          }
          if (s.moved) return
          const now = Date.now()
          if (now - s.lastTap < DOUBLE_TAP_MS) {
            // Double tap: zoom in on the middle, or back out.
            if (s.closeTimer) clearTimeout(s.closeTimer)
            s.closeTimer = null
            s.lastTap = 0
            s.zoom = s.zoom > MIN_ZOOM ? MIN_ZOOM : TAP_ZOOM
            s.x = 0
            s.y = 0
            apply(true)
            return
          }
          s.lastTap = now
          // A lone tap closes, unless a second one follows (a double tap) or the picture is zoomed.
          if (s.zoom > MIN_ZOOM) return
          s.closeTimer = setTimeout(() => {
            s.closeTimer = null
            cb.current.onClose()
          }, DOUBLE_TAP_MS)
        },
        onPanResponderTerminate: () => {
          s.pinchFrom = 0
          s.lastX = null
          s.lastY = null
          if (s.swiping) {
            s.swiping = false
            back()
          }
        },
      }),
    // s, cb and the animated values are refs: the handler is made once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={menu ? () => setMenu(false) : onClose} statusBarTranslucent>
      <View
        style={styles.viewer}
        onLayout={(e) => {
          s.w = e.nativeEvent.layout.width
          s.h = e.nativeEvent.layout.height
        }}
        {...responder.panHandlers}
        {...rightClick(() => {
          if (s.closeTimer) clearTimeout(s.closeTimer)
          s.closeTimer = null
          s.lastTap = 0
          s.moved = true
          if (!busy) setMenu(true)
        })}
      >
        <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateX: tx }, { translateY: ty }, { scale: zoom }] }]}>
          {pic.preview && !pic.fullLoaded ? (
            <Image source={{ uri: pic.preview }} style={styles.image} resizeMode="contain" accessibilityLabel={t('image.alt')} onError={pic.onPreviewError} />
          ) : null}
          {pic.fullSource ? (
            <Image
              source={pic.fullSource}
              style={[styles.image, pic.preview ? styles.layer : null, pic.fullLoaded || !pic.preview ? null : styles.hidden]}
              resizeMode="contain"
              accessibilityLabel={t('image.alt')}
              onLoad={pic.onFullLoad}
              onError={pic.onFullError}
            />
          ) : null}
          {!pic.preview && !pic.fullLoaded ? (
            <View style={styles.loading} pointerEvents="none">
              <ActivityIndicator color="#ffffff" />
            </View>
          ) : null}
        </Animated.View>
      </View>
      <Pressable
        onPress={onClose}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel={t('image.close')}
        style={[styles.close, { top: insets.top + 12 }]}
      >
        <Ionicons name="close" size={26} color="#ffffff" />
      </Pressable>
      {position ? (
        <View
          style={[styles.position, { top: insets.top + 12 }]}
          accessible
          accessibilityLabel={t('image.position', { n: position.n, total: position.total })}
        >
          <Text style={styles.positionText}>
            {position.n} / {position.total}
          </Text>
        </View>
      ) : null}
      {onPrev ? (
        <Pressable
          onPress={() => go(-1)}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t('image.previous')}
          style={[styles.arrow, { left: 12 }]}
        >
          <Ionicons name={FLIP > 0 ? 'chevron-back' : 'chevron-forward'} size={26} color="#ffffff" />
        </Pressable>
      ) : null}
      {onNext ? (
        <Pressable
          onPress={() => go(1)}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t('image.next')}
          style={[styles.arrow, { right: 12 }]}
        >
          <Ionicons name={FLIP > 0 ? 'chevron-forward' : 'chevron-back'} size={26} color="#ffffff" />
        </Pressable>
      ) : null}
      {feedback ? (
        <View pointerEvents="none" style={[styles.feedback, { bottom: insets.bottom + 66 }]}>
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.actionLabel}>{feedback}</Text>
        </View>
      ) : null}
      {menu && visible ? (
        <ActionSheet
          visible
          title={name}
          options={actions.map(a => ({ label: a.label, icon: a.icon, onPress: () => void act(a.key) }))}
          cancel
          onClose={() => setMenu(false)}
        />
      ) : null}
      <View style={[styles.bar, { bottom: insets.bottom + 16 }]}>
        {actions.map((a) => (
          <Pressable
            key={a.key}
            onPress={() => void act(a.key)}
            disabled={busy !== null}
            accessibilityRole="button"
            accessibilityLabel={a.label}
            style={({ pressed }) => [styles.action, pressed && { backgroundColor: 'rgba(0,0,0,0.85)' }]}
          >
            {busy === a.key ? <ActivityIndicator size="small" color="#ffffff" /> : <Ionicons name={a.icon} size={20} color="#ffffff" />}
            <Text style={styles.actionLabel}>{a.label}</Text>
          </Pressable>
        ))}
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.94)', overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  layer: { position: 'absolute', top: 0, left: 0 },
  hidden: { opacity: 0 },
  loading: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  bar: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 10 },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    height: 40,
    borderRadius: 20,
    // Dark, so the buttons stay readable over a white picture too.
    backgroundColor: 'rgba(0,0,0,0.62)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  feedback: { position: 'absolute', alignSelf: 'center', maxWidth: '92%', paddingVertical: 8, paddingHorizontal: 14, borderRadius: 14, backgroundColor: '#191919' },
  actionLabel: { color: '#ffffff', fontSize: 15, fontWeight: '500' },
  position: {
    position: 'absolute',
    alignSelf: 'center',
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    justifyContent: 'center',
    // Dark, so it stays readable over a white picture too.
    backgroundColor: 'rgba(0,0,0,0.62)',
  },
  positionText: { color: '#ffffff', fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
  arrow: {
    position: 'absolute',
    top: '50%',
    marginTop: -22,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.62)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  close: {
    position: 'absolute',
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    // Dark, so the buttons stay readable over a white picture too.
    backgroundColor: 'rgba(0,0,0,0.62)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
})

type Got = { key: string; preview: string | null; previewFailed: boolean; full: string | null; fullFailed: boolean; loaded: boolean }
const fresh = (key: string): Got => ({ key, preview: null, previewFailed: false, full: null, fullFailed: false, loaded: false })

/**
 * What the viewer draws. With a smaller copy (source.preview): that copy at once, and the full
 * picture downloaded in the background, kept on this device and swapped in when it has loaded,
 * so the viewer never sits empty and opening it again is instant. Without one: the picture as
 * given, with a spinner until it has loaded.
 */
/** Exported for tests. */
export function useViewerPicture(source: ImageSrc, visible: boolean) {
  const key = source.uri
  const [got, setGot] = useState<Got>(() => fresh(key))
  const cur = got.key === key ? got : fresh(key)
  const update = (k: string, change: Partial<Got>) => setGot((g) => ({ ...(g.key === k ? g : fresh(k)), ...change }))
  // The picture on screen now: an error from one swiped past must not touch the next one's state.
  const shownKey = useRef(key)
  shownKey.current = key
  const remotePreview = !!source.preview && /^https?:\/\//i.test(source.preview)
  // A smaller copy that would not draw (the device cleared it) is dropped: the spinner shows instead of a blank screen.
  const preview = source.preview && !cur.previewFailed ? (cur.preview ?? (remotePreview ? cachedMedia(source.preview) : source.preview)) : null
  const full = source.preview ? (cur.full ?? cachedMedia(source.uri)) : null
  useEffect(() => {
    if (!visible || !source.preview) return
    let alive = true
    const k = source.uri
    if (remotePreview && !cachedMedia(source.preview)) {
      void cacheMedia(source.preview, source.headers).then((u) => {
        if (alive && u) update(k, { preview: u })
      })
    }
    let own: string | null = null
    // Closing or swiping away cancels an original still downloading.
    const abort = new AbortController()
    if (cachedMedia(source.uri)) {
      // Already on this device.
    } else if (Platform.OS === 'web') {
      // The Mac app keeps pictures in memory, not on disk: an original (often several MB) stays
      // only while it is on screen, in its own address released on close, instead of piling up
      // in the shared cache for as long as the window is open.
      void fetch(source.uri, { headers: source.headers, signal: abort.signal })
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const u = URL.createObjectURL(await res.blob())
          if (!alive) return URL.revokeObjectURL(u)
          own = u
          update(k, { full: u })
        })
        .catch(() => {
          if (alive) update(k, { fullFailed: true })
        })
    } else {
      // Keeps downloading after the viewer closes: the next opening finds it on this device.
      void cacheMedia(source.uri, source.headers).then((u) => {
        if (alive) update(k, u ? { full: u } : { fullFailed: true })
      })
    }
    return () => {
      alive = false
      abort.abort()
      if (own) {
        URL.revokeObjectURL(own)
        // Opening it again fetches a new copy rather than drawing the released address.
        update(k, { full: null, loaded: false })
      }
    }
    // headers are read once per picture; a new token does not change the picture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, source.uri, source.preview])
  const plain = { uri: source.uri, headers: source.headers }
  // No smaller copy: the picture as given. With one: the full picture once it is on this
  // device, or straight from the network if keeping it failed.
  const fullSource = !source.preview ? plain : full ? { uri: full } : cur.fullFailed ? plain : null
  return {
    preview,
    full,
    fullSource,
    fullLoaded: cur.loaded,
    onFullLoad: () => update(key, { loaded: true }),
    onPreviewError: () => {
      if (remotePreview && source.preview) void forgetMedia(source.preview)
      if (shownKey.current === key) update(key, { preview: null, previewFailed: true })
    },
    // The kept copy would not open (the device cleared it): drop it and show it from the network.
    onFullError: () => {
      if (!source.preview || !full) return
      void forgetMedia(source.uri)
      update(key, { full: null, fullFailed: true })
    },
  }
}

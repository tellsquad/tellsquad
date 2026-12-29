import { useEffect } from 'react'
import { I18nManager, Platform, Pressable, Text, View, useWindowDimensions } from 'react-native'
import { router, Stack } from 'expo-router'
import { NavigationBar } from 'expo-navigation-bar'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
import Ionicons from '@expo/vector-icons/Ionicons'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { AuthProvider, useApi, useAuth } from '../src/auth'
import { PushProvider } from '../src/PushProvider'
import { DesktopNotifier } from '../src/DesktopNotifier'
import { NoticeHost } from '../src/NoticeHost'
import { ChatOpenPathTracker } from '../src/ChatOpenPathTracker'
import { DESKTOP_RAIL_WIDTH } from '../src/DesktopShell'
import { resetPendingSubBots } from '../src/pendingSubBots'
import { SubBotReadyBar } from '../src/SubBotProgress'
import { FloatingBars, UpdateBannerHost, UpdatesProvider, useAppUpdates } from '../src/UpdatesProvider'
import { useEffectiveScheme, usePalette } from '../src/theme'
import { updateHeld } from '../src/updateHold'
import { applyDirection, isRtl, t } from '../src/i18n'
import { checkShare, currentShare, onShareArrived } from '../src/share'
import { takeFriend, takeInvite } from '../src/pendingInvite'
import { usePrimeLaunchModeration } from '../src/launchModeration'
import { appTimeZoneRevision, setAppTimeZone } from '../src/timeZone'

// Arabic lays out right to left; set before the first screen draws.
applyDirection()

// Forms and settings that don't mount DesktopSubShell keep a centered reading width on desktop.
const desktopForms = new Set([
  'new-bot', 'new-file-bot', 'new-group', 'add-friend', 'friend-requests',
  'group-todos/[id]', 'group-conversations/[id]',
  'send-to', 'share', 'join', 'friend',
])

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <UpdatesProvider>
        <AuthProvider>
          <PushProvider>
            <RootStack />
          </PushProvider>
        </AuthProvider>
      </UpdatesProvider>
    </SafeAreaProvider>
  )
}

function RootStack() {
  const { status } = useAuth()
  const api = useApi()
  const p = usePalette()
  const scheme = useEffectiveScheme()
  const { width } = useWindowDimensions()
  const desktopRail = Platform.OS === 'web' && width >= DESKTOP_RAIL_WIDTH
  const updates = useAppUpdates()
  // Nothing to lose before sign-in: a new install lands on the latest version
  // instead of meeting an "Update ready" bar right after signing in.
  useEffect(() => {
    if (status === 'signedOut' && updates.status === 'ready' && !updateHeld()) void updates.restart()
  }, [status, updates.status, updates.restart])
  // Keep root surface (Android nav strip + web document body) synced with theme.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(p.bg).catch(() => undefined)
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.documentElement.style.backgroundColor = p.bg
      document.body.style.backgroundColor = p.bg
    }
  }, [p.bg])
  // Background sub-bot adds belong to the account that started them.
  useEffect(() => {
    if (status === 'signedOut') resetPendingSubBots()
  }, [status])
  // Shared from another app (Android share menu): at launch, or while open. A share that
  // comes in signed out waits in src/share.ts and opens once signed in.
  useEffect(() => {
    if (status === 'loading') return
    const open = () => {
      if (status === 'signedIn' && currentShare()) router.push('/share')
    }
    void checkShare().then(open)
    return onShareArrived(() => void checkShare().then(open))
  }, [status])
  // Times show in the account's zone, not the device's (a Mac on another zone looked hours stale).
  useEffect(() => {
    if (status === 'signedOut') setAppTimeZone(null)
    if (status !== 'signedIn') return
    let live = true
    // A save in Settings while this read is in flight wins over what the read returns.
    const rev = appTimeZoneRevision()
    api
      .settings()
      .then((s) => {
        if (live && rev === appTimeZoneRevision()) setAppTimeZone(s.timezone)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [status, api])
  // An invite opened while signed out (app/join.tsx held it): open it again once signed in.
  useEffect(() => {
    if (status !== 'signedIn') return
    const code = takeInvite()
    if (code) router.push({ pathname: '/join', params: { code } })
    // A friend link opened while signed out (app/friend.tsx held it).
    const friend = takeFriend()
    if (friend) router.push({ pathname: '/friend', params: { id: friend } })
  }, [status])
  // For whoever is signed in, at the start and each sign-in: the community rules answer (someone
  // who agreed on another device is not asked again) and the people they blocked.
  usePrimeLaunchModeration()
  if (status === 'loading') return <View style={{ flex: 1, backgroundColor: p.bg }} />
  const signedIn = status === 'signedIn'
  const backFallback = (routeName: string): '/' | '/settings' | '/groups' | '/sessions' | '/bots' => {
    if (routeName === 'chat-background' || routeName === 'blocked') return '/settings'
    if (routeName.startsWith('group')) return '/groups'
    if (routeName === 'chat-files') return '/sessions'
    if (routeName === 'bot/[key]' || routeName === 'add-friend' || routeName === 'friend-requests') return '/bots'
    return '/'
  }
  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <DesktopNotifier />
      {/* Set on every theme change: Android otherwise keeps the old buttons and backdrop on a live switch. */}
      <NavigationBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={({ route }) => ({
          headerShown: false,
          contentStyle: [
            { backgroundColor: p.bg, direction: isRtl() ? 'rtl' : 'ltr' },
            Platform.OS === 'web' && desktopForms.has(route.name) && { width: '100%', maxWidth: 920, alignSelf: 'center' },
          ],
          headerStyle: { backgroundColor: p.bg, borderBottomColor: p.border },
          headerShadowVisible: false,
          headerTintColor: p.primary,
          headerTitleStyle: { color: p.text, fontWeight: '600' },
          headerLeft: () => (
            <Pressable
              onPress={() => (router.canGoBack() ? router.back() : router.replace(backFallback(route.name)))}
              accessibilityRole="button"
              accessibilityLabel={t('common.back')}
              hitSlop={8}
              style={{ flexDirection: 'row', alignItems: 'center', minHeight: 40, paddingRight: 10, paddingLeft: Platform.OS === 'web' ? 8 : 0 }}
            >
              <Ionicons name={(Platform.OS === 'web' ? isRtl() : I18nManager.isRTL) ? 'chevron-forward' : 'chevron-back'} size={24} color={p.primary} />
              <Text style={{ color: p.primary, fontSize: 16, fontWeight: '500' }}>{t('common.back')}</Text>
            </Pressable>
          ),
        })}
      >
        {/* redirectTo is required: without it expo-router falls back to the first open
            route, which is /auth, and that bounced back to / forever (white screen). */}
        <Stack.Protected guard={signedIn} redirectTo="/sign-in">
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="chat/[key]" />
          <Stack.Screen name="group/[id]" />
          <Stack.Screen name="new-bot" options={{ presentation: 'modal', headerShown: true, title: t('nav.connectBot') }} />
          <Stack.Screen name="new-file-bot" options={{ presentation: 'modal', headerShown: true, title: t('nav.newFileBot') }} />
          <Stack.Screen name="files/[id]" options={{ headerShown: true, title: t('files.title') }} />
          <Stack.Screen name="chat-files" options={{ headerShown: !desktopRail, title: t('chatFiles.title') }} />
          <Stack.Screen name="html-view" options={{ headerShown: true }} />
          <Stack.Screen name="add-friend" options={{ headerShown: true, title: t('friends.addTitle') }} />
          <Stack.Screen name="friend-requests" options={{ headerShown: true, title: t('friends.newFriends') }} />
          <Stack.Screen name="send-to" options={{ presentation: 'modal', headerShown: true, title: t('sendTo.title') }} />
          <Stack.Screen name="new-group" options={{ presentation: 'modal', headerShown: true, title: t('nav.newGroup') }} />
          <Stack.Screen name="group-info/[id]" options={{ headerShown: !desktopRail, title: t('nav.groupInfo') }} />
          <Stack.Screen name="group-todos/[id]" options={{ headerShown: true, title: t('check.todos') }} />
          <Stack.Screen name="group-conversations/[id]" options={{ headerShown: true, title: t('conv.title') }} />
          <Stack.Screen name="group-conversation/[id]" options={{ headerShown: true, title: t('conv.readTitle') }} />
          <Stack.Screen name="bot/[key]" options={{ headerShown: !desktopRail, title: t('nav.bot') }} />
          <Stack.Screen name="chat-background" options={{ headerShown: !desktopRail, title: t('wall.title') }} />
          <Stack.Screen name="blocked" options={{ headerShown: !desktopRail, title: t('block.title') }} />
          <Stack.Screen name="settings" options={{ headerShown: !desktopRail, title: t('common.settings') }} />
          <Stack.Screen name="share" options={{ presentation: 'modal', headerShown: true, title: t('share.title') }} />
          <Stack.Screen name="mini-app/[id]" options={{ headerShown: true, title: t('mini.title') }} />
          <Stack.Screen name="new-mini-app" options={{ presentation: 'modal', headerShown: true, title: t('mini.new') }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn} redirectTo="/">
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
        <Stack.Screen name="auth" />
        {/* The old Bot Inbox app passing its sign-in to Tellsquad (src/MoveToTellsquad.tsx). */}
        <Stack.Screen name="handoff" />
        {/* Open signed in or out: a group invite asks to sign in first and comes back. */}
        <Stack.Screen name="join" options={{ headerShown: true, title: t('nav.join') }} />
        <Stack.Screen name="friend" options={{ headerShown: true, title: t('friends.addTitle') }} />
      </Stack>
      {/* Brief lines and, in the Mac app, dialogs: over every screen, signed in or out. */}
      <NoticeHost />
      <ChatOpenPathTracker />
      {signedIn ? (
        <FloatingBars>
          <SubBotReadyBar />
          <UpdateBannerHost />
        </FloatingBars>
      ) : null}
    </>
  )
}

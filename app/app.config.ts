import type { ExpoConfig } from 'expo/config'

// Renamed from Bot Inbox (com.openclawlaunch.botinbox, scheme botinbox) on 2026-11-22. A new
// package id makes Tellsquad a separate app: the old one passes its sign-in over
// (src/MoveToTellsquad.tsx) and src/appIdentity.ts tells the two apart at runtime.
const BUNDLE_ID = 'com.tellsquad.app'

// The Google Play build (EAS profile "play"): no self-updating APK installer and no keep-alive
// foreground service, both refused or restricted by Play policy. Phones with Play have Google
// push, and src/distribution.ts switches the matching JS off from the native channel "play".
const PLAY = process.env.TELLSQUAD_DISTRIBUTION === 'play'

// The EAS project id. Not a secret; push needs it.
const projectId = process.env.EAS_PROJECT_ID // your EAS project id (eas init)

const config: ExpoConfig = {
  name: 'Tellsquad',
  slug: 'bot-inbox',
  owner: process.env.EAS_OWNER,
  scheme: 'tellsquad',
  // The APK's version: the in-app updater offers an APK whose version is higher.
  version: '0.7.3',
  // OTA compatibility key: an update reaches every build with this runtime version. A native
  // change JS depends on (new required module, SDK bump) needs a new string and a new APK.
  // 0.5.1 kept 0.5.0: it only adds the share menu (modules/share-intake), which the JS treats
  // as optional, so one update still reaches 0.5.0 installs (the iPhone's Xcode build too).
  // 0.5.2 keeps it too: it only adds pasting a picture with the phone's Paste (same module).
  // 0.5.3 keeps it as well: it only adds the startup screen (expo-splash-screen), which no JS imports.
  // 0.5.4 keeps it too: it adds react-native-webview for the HTML viewer, which the JS requires only
  // once its native module is present (src/SealedPage.tsx); older installs keep downloading .html.
  // 0.7.0: the Tellsquad app (new package id and scheme). The old Bot Inbox builds (runtime 0.6.0)
  // still take updates: publish the same commit once more with OTA_RUNTIME_VERSION=0.6.0
  // (release tooling). src/appIdentity.ts makes the JS behave as the app it runs in.
  runtimeVersion: process.env.OTA_RUNTIME_VERSION || '0.7.0',
  // EAS Update (expo-updates). ON_LOAD + 0 ms: launch never waits on the network; an
  // update found at launch is applied on the next launch, or sooner via the in-app
  // "Restart" banner (src/UpdatesProvider.tsx).
  updates: {
    url: `https://u.expo.dev/${projectId}`,
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 0,
  },
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  // Logo: "Chorus, wide bubble", picked 2026-11-30 (two cream voices listen while a lavender
  // bubble speaks: people and bots in one conversation), on plum #1c1235. Drawn as SVG in
  // assets/source/render-icons.mjs. Changing it needs a new APK, not OTA.
  icon: './assets/icon.png',
  ios: {
    bundleIdentifier: BUNDLE_ID,
    supportsTablet: true,
    // Keep phones portrait. iPad multitasking requires all four orientations.
    infoPlist: {
      'UISupportedInterfaceOrientations~ipad': [
        'UIInterfaceOrientationPortrait',
        'UIInterfaceOrientationPortraitUpsideDown',
        'UIInterfaceOrientationLandscapeLeft',
        'UIInterfaceOrientationLandscapeRight',
      ],
    },
    // Only HTTPS and Apple's own crypto: no export-compliance questions on each TestFlight upload.
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: BUNDLE_ID,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundImage: './assets/adaptive-background.png',
      backgroundColor: '#1c1235',
      // Android 13+ themed icons.
      monochromeImage: './assets/adaptive-monochrome.png',
    },
    // Firebase config for push (FCM). Not a secret: it only names the project.
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON || './google-services.json',
    // In-app updates: the app opens the system installer for a new APK it downloaded.
    // A Play Store build must drop this; Google refuses it for apps that self-update.
    permissions: PLAY ? [] : ['android.permission.REQUEST_INSTALL_PACKAGES'],
    ...(PLAY
      ? {
          blockedPermissions: [
            'android.permission.REQUEST_INSTALL_PACKAGES',
            'android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING',
            'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
          ],
        }
      : {}),
  },
  plugins: [
    'expo-router',
    // Android share menu: files, photos and links shared to Tellsquad (modules/share-intake reads them).
    './plugins/withShareTarget',
    // Notifications without Google push (mainland China): a foreground service keeps one
    // connection open (modules/inbox-keepalive). Native: changing it needs a new APK.
    ...(PLAY ? [] : ['./plugins/withKeepalive']),
    'expo-secure-store',
    // Startup screen: the icon tile on the app's own background (white, black in dark mode), so
    // there is no colour jump when the first screen appears. Without this Android shows Expo's
    // placeholder grid of circles. Native: changing it needs a new APK.
    ['expo-splash-screen', { image: './assets/splash-icon.png', imageWidth: 120, resizeMode: 'contain', backgroundColor: '#ffffff', dark: { image: './assets/splash-icon.png', backgroundColor: '#000000' } }],
    // The status-bar icon must be one colour on transparent; without it Android shows a blank square.
    ['expo-notifications', { defaultChannel: 'alerts', icon: './assets/notification-icon.png', color: '#9f8efc' }],
    // Native now, so sending photos and files can ship later as an over-the-air update.
    ['expo-image-picker', { photosPermission: 'Tellsquad lets you send photos to your bots.', cameraPermission: 'Tellsquad lets you take a photo to send to your bots.' }],
    'expo-document-picker',
    // Voice input only; nothing plays in the background. The Play build leaves out expo-audio's
    // media-playback foreground service, which Play would otherwise need declared.
    ['expo-audio', { microphonePermission: 'Tellsquad uses the microphone so you can speak to your bots.', ...(PLAY ? { enableBackgroundPlayback: false } : {}) }],
    '@react-native-community/datetimepicker',
    // arm64 for phones, x86_64 for emulators. The other two ABIs only add size.
    ['expo-build-properties', { android: { enableMinifyInReleaseBuilds: true, enableShrinkResourcesInReleaseBuilds: true, buildArchs: ['arm64-v8a', 'x86_64'] } }],
  ],
  extra: {
    apiBaseUrl: process.env.EXPO_PUBLIC_API_BASE_URL || 'https://openclawlaunch.com',
    eas: { projectId },
  },
}

export default config

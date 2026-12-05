import { TurboModuleRegistry } from 'react-native'

/**
 * A bot's HTML page, run sealed off from the account: its own web view with no cookies, no
 * cache, no file access, no bridge back to the app (no onMessage), and an about:blank origin,
 * so its scripts reach nothing of openclawlaunch.com or of Bot Inbox. Only https loads are
 * followed, inside the same sealed view.
 *
 * react-native-webview arrived in APK 0.5.4. Older installs get this JS by OTA too, and that
 * package throws on import where its native half is missing, so it is required only once the
 * module is known to be there; without it, sealedPageAvailable is false and the caller falls
 * back to the browser (a download) as before.
 */
export const sealedPageAvailable = Boolean(TurboModuleRegistry.get('RNCWebViewModule'))

export function SealedPage({ html }: { html: string }) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { WebView } = require('react-native-webview') as typeof import('react-native-webview')
  return (
    <WebView
      source={{ html, baseUrl: 'about:blank' }}
      // Everything through the check below: a URL outside the whitelist is handed to the
      // system (Linking.openURL) before the check runs, which would let a page open a
      // botinbox: link and steer the app.
      originWhitelist={['*']}
      // https stays inside this sealed view (a map tile, an embed, a link the page follows):
      // it is no more than the page could show itself. Android does not say whether a load is
      // a frame or the page, so one rule for both. Any other scheme (botinbox:, intent:, file:,
      // javascript:, tel:) is refused: those are how a page would reach the app or the phone.
      onShouldStartLoadWithRequest={(req) => /^(about|data|blob|https):/i.test(req.url)}
      javaScriptEnabled
      domStorageEnabled
      incognito
      cacheEnabled={false}
      sharedCookiesEnabled={false}
      thirdPartyCookiesEnabled={false}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      geolocationEnabled={false}
      // No camera or microphone for the page (Android: patches/react-native-webview+14.0.1.patch).
      mediaCapturePermissionGrantType="deny"
      setSupportMultipleWindows={false}
      javaScriptCanOpenWindowsAutomatically={false}
      mixedContentMode="never"
      allowsInlineMediaPlayback
      style={{ flex: 1, backgroundColor: '#ffffff' }}
    />
  )
}

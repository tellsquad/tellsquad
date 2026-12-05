import { useEffect, useState } from 'react'
import { ActivityIndicator, Platform, Pressable, Text, View } from 'react-native'
import { Stack, useLocalSearchParams } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import Ionicons from '@expo/vector-icons/Ionicons'
import { SealedPage } from '../src/SealedPage'
import { usePalette } from '../src/theme'
import { t } from '../src/i18n'

/** Bigger than any page a bot builds by hand; a runaway file is not pulled into memory. */
const MAX_HTML_BYTES = 15 * 1024 * 1024

/**
 * The page's text, read with a byte cap that holds while it downloads: fetch().text() would
 * buffer all of it first, and a string's length is not its size in bytes.
 */
function loadPage(url: string, onAbortable: (abort: () => void) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    const tooBig = () => {
      x.abort()
      reject(new Error('too_big'))
    }
    onAbortable(() => x.abort())
    x.open('GET', url)
    // No credentials: attachment links are signed or public, and the page gets nothing of ours.
    x.withCredentials = false
    // The browser engine would otherwise guess the charset of a file served as a download.
    if (Platform.OS === 'web') x.overrideMimeType('text/html; charset=utf-8')
    x.onreadystatechange = () => {
      if (x.readyState === 2 && Number(x.getResponseHeader('content-length') || 0) > MAX_HTML_BYTES) tooBig()
    }
    x.onprogress = (e) => {
      if (e.loaded > MAX_HTML_BYTES) tooBig()
    }
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve(x.responseText) : reject(new Error(String(x.status))))
    x.onerror = () => reject(new Error('network'))
    x.send()
  })
}

/** A bot's .html attachment, shown and run inside the app (see SealedPage) instead of downloaded. */
export default function HtmlView() {
  const { url, name } = useLocalSearchParams<{ url: string; name?: string }>()
  const p = usePalette()
  const [html, setHtml] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    let abort = () => {}
    loadPage(url, (a) => (abort = a)).then(
      (text) => {
        if (live) setHtml(text)
      },
      (e: Error) => {
        if (live) setFailed(e.message === 'too_big' ? t('htmlView.tooBig') : t('htmlView.failed'))
      },
    )
    return () => {
      live = false
      abort()
    }
  }, [url])

  const openInBrowser = () => void WebBrowser.openBrowserAsync(url).catch(() => undefined)
  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <Stack.Screen
        options={{
          headerShown: true,
          title: name || t('chat.attachmentFallback'),
          headerRight: () => (
            <Pressable onPress={openInBrowser} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('htmlView.openInBrowser')}>
              <Ionicons name="open-outline" size={22} color={p.primary} />
            </Pressable>
          ),
        }}
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: '#ecfdf5' }}>
        <Ionicons name="lock-closed" size={12} color="#065f46" />
        <Text style={{ color: '#065f46', fontSize: 12, flex: 1 }}>{t('htmlView.sealed')}</Text>
      </View>
      {html !== null ? (
        <SealedPage html={html} />
      ) : failed ? (
        <View style={{ padding: 24, alignItems: 'center', gap: 12 }}>
          <Text style={{ color: p.text, fontSize: 15, textAlign: 'center' }}>{failed}</Text>
          <Pressable onPress={openInBrowser} accessibilityRole="button">
            <Text style={{ color: p.primary, fontSize: 15, fontWeight: '600' }}>{t('htmlView.openInBrowser')}</Text>
          </Pressable>
        </View>
      ) : (
        <ActivityIndicator style={{ marginTop: 32 }} />
      )}
    </View>
  )
}

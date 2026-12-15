import { useEffect, useState } from 'react'
import { Image, Platform, StyleSheet, Text, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'
import { absoluteUrl } from './api'
import { useAuth } from './auth'
import { fileExt, fileKindOf, fileTileColor } from './chatFiles'
import { API_BASE_URL } from './config'
import { useFilePreview } from './FileCover'
import { cacheMedia, cachedMedia, forgetMedia } from './mediaCache'
import { previewLines } from '../shared/filePreview'
import type { ChatFile } from './types'

export function isLocalBotFile(f: ChatFile) {
  return f.source === 'bot' && !/^https:\/\//i.test(f.value)
}

export function chatFileUrl(f: ChatFile, width?: number) {
  if (!isLocalBotFile(f)) return absoluteUrl(API_BASE_URL, f.value)
  const size = width ? `&w=${width}` : ''
  return `${API_BASE_URL}/api/mobile/chats/${encodeURIComponent(f.key)}/bot-file?path=${encodeURIComponent(f.value)}${size}&m=${encodeURIComponent(f.messageId)}`
}

export function ChatFileTile({ file, seen }: { file: ChatFile; seen: boolean }) {
  const picture = fileKindOf(file.name) === 'image'
  const color = fileTileColor(file.name)
  const label = (fileExt(file.name) || '?').slice(0, 4).toUpperCase()
  const fallback = <View style={[styles.tile, { backgroundColor: color }]}>
    {picture ? <Ionicons name="image-outline" size={21} color="#fff" /> : <Text style={styles.label}>{label}</Text>}
  </View>
  if (!seen) return fallback
  const url = chatFileUrl(file, picture ? 480 : undefined)
  if (picture) {
    // A bot can also send arbitrary links. Only prefetch our own file routes.
    const upload = url.startsWith(API_BASE_URL + '/') && /^\/api\/instances\/[a-f\d-]+\/chat\/files\/[\w.-]+$/i.test(url.slice(API_BASE_URL.length))
    if (!isLocalBotFile(file) && !upload) return fallback
    return <Photo key={url} url={url} fallback={fallback} />
  }
  return <Document key={url} url={url} name={file.name} label={label} color={color} fallback={fallback} />
}

function Photo({ url, fallback }: { url: string; fallback: React.ReactElement }) {
  const { mediaHeaders } = useAuth()
  const [uri, setUri] = useState(() => cachedMedia(url))
  useEffect(() => {
    const cached = cachedMedia(url)
    if (cached) {
      setUri(cached)
      return
    }
    // Uploaded photos may be full size. Keep desktop blobs only for mounted rows.
    if (Platform.OS === 'web') {
      const controller = new AbortController()
      let owned: string | undefined
      void fetch(url, { headers: mediaHeaders(), signal: controller.signal, redirect: 'error' })
        .then(async response => {
          if (!response.ok) return
          const blob = await response.blob()
          if (controller.signal.aborted) return
          owned = URL.createObjectURL(blob)
          setUri(owned)
        }).catch(() => {})
      return () => {
        controller.abort()
        if (owned) URL.revokeObjectURL(owned)
      }
    }
    let active = true
    void cacheMedia(url, mediaHeaders()).then(local => {
      if (active) setUri(local)
    })
    return () => { active = false }
  }, [url, mediaHeaders])
  if (!uri) return fallback
  return <View style={[styles.tile, styles.paper]}>
    <Image source={{ uri }} resizeMode="cover" style={StyleSheet.absoluteFill} onError={() => {
      setUri(null)
      if (cachedMedia(url) === uri) void forgetMedia(url)
    }} />
  </View>
}

function Document({ url, name, label, color, fallback }: {
  url: string; name: string; label: string; color: string; fallback: React.ReactElement
}) {
  const data = useFilePreview(name, url)
  const [failed, setFailed] = useState(false)
  const lines = previewLines(name, data)
  if (failed || (!data?.image && !lines.length)) return fallback
  return <View style={[styles.tile, styles.paper]}>
    {data?.image ? <Image source={{ uri: data.image }} style={StyleSheet.absoluteFill} resizeMode="contain" onError={() => setFailed(true)} /> :
      <View style={styles.excerpt}>
        {lines.slice(0, 4).map((line, i) =>
          <Text key={i} allowFontScaling={false} numberOfLines={1} ellipsizeMode="clip"
            style={[styles.line, !i && { color, fontWeight: '700' }]}>
            {Array.isArray(line) ? line.join('  │  ') : line}
          </Text>)}
      </View>}
    <Text allowFontScaling={false} style={[styles.label, styles.badge, { backgroundColor: color }]}>{label}</Text>
  </View>
}

const styles = StyleSheet.create({
  tile: { width: 46, height: 46, borderRadius: 9, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  label: { color: '#fff', fontSize: 10, fontWeight: '700' },
  paper: { backgroundColor: '#fff', borderWidth: StyleSheet.hairlineWidth, borderColor: '#cbd5e1' },
  excerpt: { position: 'absolute', top: 5, left: 4, right: 4 },
  line: { fontSize: 5, lineHeight: 6, color: '#475569' },
  badge: { position: 'absolute', bottom: 0, left: 0, borderTopRightRadius: 4, paddingHorizontal: 4, fontSize: 9, lineHeight: 13 },
})

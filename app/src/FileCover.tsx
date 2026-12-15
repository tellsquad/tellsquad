import { useEffect, useState } from 'react'
import { View, Text, Image, StyleSheet } from 'react-native'
import { API_BASE_URL } from './config'
import { useAuth } from './auth'
import { fileLabel, previewKind, previewLines, previewPath, type FilePreview } from '../shared/filePreview'

export function useFilePreview(name: string, url: string) {
  const { mediaHeaders } = useAuth()
  const [preview, setPreview] = useState<FilePreview & { path: string }>()
  const path = url.startsWith(API_BASE_URL + '/') ? previewPath(url.slice(API_BASE_URL.length), name) : null
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10000)
    const headers = path.startsWith('/api/mobile/chats/') || path.startsWith('/api/instances/') ? mediaHeaders() : undefined
    void fetch(API_BASE_URL + path, { headers, signal: controller.signal, redirect: 'error' })
      .then(async r => {
        if (r.ok && r.headers.get('content-type')?.includes('application/json')) {
          const data = await r.json()
          if (!controller.signal.aborted) setPreview({ ...data, path })
        }
      }).catch(() => {}).finally(() => clearTimeout(timer))
    return () => { clearTimeout(timer); controller.abort() }
  }, [path, mediaHeaders])
  return preview?.path === path ? preview : null
}

export function FileCover({ name, url, compact }: { name: string; url: string; compact?: boolean }) {
  const data = useFilePreview(name, url)
  const lines = previewLines(name, data)
  const kind = previewKind(name)
  const [ink, bg] = kind === 'pdf' ? ['#b14037', '#fff2ef'] : kind === 'html' ? ['#6044b5', '#f4f1ff']
    : kind === 'table' ? ['#127352', '#eaf8f2'] : ['#365ab6', '#eef4ff']
  return <View style={[styles.cover, { width: compact ? '100%' : 220, backgroundColor: bg }]}>
    {data?.image ? <Image source={{ uri: data.image }} style={{ width: '100%', height: 142 }} resizeMode="contain" /> :
      lines.length ? lines.map((line, i) => Array.isArray(line) ?
        <View key={i} style={{ flexDirection: 'row', gap: 2 }}>
          {line.map((v, j) => <Text numberOfLines={1} key={j}
            style={{ backgroundColor: '#ffffffbc', fontSize: 10, flex: 1, padding: 2, color: ink }}>{v}</Text>)}
        </View> :
        <Text key={i} numberOfLines={i ? 1 : 2} style={{ color: i ? '#42536b' : ink,
          fontWeight: i ? '400' : '700', fontSize: !i && kind === 'html' ? 14 : 11 }}>{line}</Text>) :
        <Text style={{ color: ink, textAlign: 'center', fontSize: 20, fontWeight: '700' }}>{fileLabel(name)}</Text>}
  </View>
}

const styles = StyleSheet.create({
  cover: { borderRadius: 10, minHeight: 84, maxWidth: '100%', overflow: 'hidden', padding: 9, gap: 2, marginBottom: 4, justifyContent: 'center' },
})

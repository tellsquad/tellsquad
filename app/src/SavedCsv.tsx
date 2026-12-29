import { useEffect, useState, type ReactNode } from 'react'
import { ActivityIndicator, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Ionicons from '@expo/vector-icons/Ionicons'
import type { CsvPreview } from '../shared/filePreview'
import { useAuth } from './auth'
import { t } from './i18n'
import { usePalette } from './theme'
import type { FileBotFile } from './types'

export function savedFileLabels(names: string[]) {
  const seen = new Map<string, string | null>()
  for (const name of names) {
    const label = name.replace(/%20/g, ' ')
    if (!seen.has(label)) seen.set(label, name)
    else if (seen.get(label) !== name) seen.set(label, null)
  }
  return (name: string) => {
    const label = name.replace(/%20/g, ' ')
    return seen.get(label) === name ? label : name
  }
}

export function useCsvPreview(botId: string, file: FileBotFile, enabled: boolean, full: boolean) {
  const { api } = useAuth()
  const fileId = file.id
  const [result, setResult] = useState<{ key: string; data: CsvPreview | null }>()
  const key = `${botId}/${fileId}/${full}`
  const data = result?.key === key ? result.data : undefined
  useEffect(() => {
    if (!enabled) return
    let active = true
    void api.fileBotCsv(botId, fileId, full).then(
      value => { if (active) setResult({ key, data: value?.rows?.length ? value : null }) },
      () => { if (active) setResult({ key, data: null }) },
    )
    return () => { active = false }
  }, [api, botId, file, fileId, key, full, enabled])
  return data
}

function CsvRow({ row, columns, header, width }: { row: string[]; columns: number; header: boolean; width?: number }) {
  const palette = usePalette()
  return (
    <View style={{ flexDirection: 'row', backgroundColor: header ? palette.statusOkBg : palette.card }}>
      {Array.from({ length: columns }, (_, index) => (
        <Text key={index} numberOfLines={width ? undefined : 1} selectable={!!width}
          style={[styles.cell, width ? { width, fontSize: 14 } : { flex: 1, fontSize: 12 },
            { borderColor: palette.border, color: header ? palette.statusOkText : palette.text, fontWeight: header ? '600' : '400' }]}>
          {row[index] ?? ''}
        </Text>
      ))}
    </View>
  )
}

export function CsvExcerpt({ data, meta }: { data: CsvPreview; meta: ReactNode }) {
  const palette = usePalette()
  return (
    <View style={{ width: 360, maxWidth: '100%', marginTop: 10 }}>
      <View style={{ borderRadius: 9, overflow: 'hidden' }}>
        {data.rows.map((row, index) => (
          <CsvRow key={index} row={row} columns={Math.min(3, data.columns)} header={!index} />
        ))}
      </View>
      <View style={styles.link}>
        <Ionicons name="expand-outline" size={15} color={palette.mineAccent} />
        <Text style={{ color: palette.mineAccent, fontSize: 13, fontWeight: '600', flexShrink: 1 }}>{t('saved.csvOpen')}</Text>
        <View style={{ flex: 1 }}>{meta}</View>
      </View>
    </View>
  )
}

export function CsvSheet({ fileBotId, file, name, onClose }: { fileBotId: string; file: FileBotFile; name: string; onClose: () => void }) {
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const data = useCsvPreview(fileBotId, file, true, true)
  const sheetWidth = Math.min(width, 960)
  const cellWidth = Math.max(120, Math.floor(sheetWidth / (data?.columns || 1)))
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('common.close')} />
        <View style={[styles.sheet, { width: sheetWidth, height: height * 0.82, paddingBottom: insets.bottom, backgroundColor: palette.card }]}>
          <View style={styles.title}>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} ellipsizeMode="middle" style={{ color: palette.text, fontSize: 16, fontWeight: '600' }}>{name}</Text>
              {data ? <Text style={{ color: palette.secondary, fontSize: 13 }}>{t('saved.csvSize', { rows: data.rowCount, columns: data.columns })}</Text> : null}
            </View>
            <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10}>
              <Text style={{ color: palette.primary, fontSize: 16, fontWeight: '600' }}>{t('common.done')}</Text>
            </Pressable>
          </View>
          {data ? (
            <ScrollView horizontal style={{ flex: 1 }} nestedScrollEnabled>
              <View style={{ width: cellWidth * data.columns }}>
                <FlatList data={data.rows} stickyHeaderIndices={data.rows[0].some(cell => cell.length > 40 || cell.includes('\n')) ? [] : [0]} nestedScrollEnabled
                  initialNumToRender={15} windowSize={5} keyExtractor={(_, index) => String(index)}
                  renderItem={({ item, index }) => <CsvRow row={item} columns={data.columns} header={!index} width={cellWidth} />} />
              </View>
            </ScrollView>
          ) : data === null ? (
            <Text style={{ color: palette.secondary, padding: 16 }}>{t('files.downloadFailed')}</Text>
          ) : <ActivityIndicator color={palette.primary} />}
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  cell: { paddingHorizontal: 7, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderEndWidth: StyleSheet.hairlineWidth },
  link: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8 },
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden' },
  title: { flexDirection: 'row', alignItems: 'center', padding: 16, gap: 12 },
})

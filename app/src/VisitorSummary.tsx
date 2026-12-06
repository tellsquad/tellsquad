import { StyleSheet, Text, View } from 'react-native'
import { MESSAGE_FONT_CAP, usePalette } from './theme'
import type { visitorReport } from './visitorReport'

export function VisitorSummary({ report }: { report: NonNullable<ReturnType<typeof visitorReport>> }) {
  const p = usePalette()
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.period}>
        <Text style={[styles.hours, { color: p.text }]} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>{report.hours}</Text>
        <Text style={[styles.date, { color: p.secondary }]} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>{report.date}</Text>
      </View>
      <View style={styles.metric}>
        <Text accessibilityRole="header" style={[styles.unit, { color: p.text }]} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>
          <Text style={styles.total}>{report.total}</Text>{' '}{report.unit}
        </Text>
        <Text style={[styles.breakdown, { color: p.secondary }]} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>{report.breakdown}</Text>
      </View>
      {report.sources ? <Text style={[styles.sources, { color: p.text }]} maxFontSizeMultiplier={MESSAGE_FONT_CAP}>
        <Text style={{ color: p.secondary }}>{report.sourcesLabel}{' · '}</Text>{report.sources}
      </Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  period: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 4 },
  hours: { fontSize: 13, lineHeight: 18, fontWeight: '600', fontVariant: ['tabular-nums'] },
  date: { fontSize: 12, lineHeight: 18, fontVariant: ['tabular-nums'] },
  metric: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 14, rowGap: 2 },
  unit: { fontSize: 16, fontWeight: '600' },
  total: { fontSize: 29, fontWeight: '700', fontVariant: ['tabular-nums'] },
  breakdown: { fontSize: 13, lineHeight: 19 },
  sources: { fontSize: 13, lineHeight: 19 },
})

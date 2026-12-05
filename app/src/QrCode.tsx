import { useMemo } from 'react'
import { View } from 'react-native'
import qrcode from 'qrcode-generator'

/**
 * A QR code drawn with plain views (no native module, so it works on every installed
 * app version and on the Mac). Each row is drawn as runs of dark cells, not one view per
 * cell, which keeps a friend link's code to a few hundred views.
 */
export function QrCode({ value, size = 200 }: { value: string; size?: number }) {
  const rows = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(value)
    qr.make()
    const n = qr.getModuleCount()
    const out: { start: number; len: number }[][] = []
    for (let r = 0; r < n; r++) {
      const runs: { start: number; len: number }[] = []
      let c = 0
      while (c < n) {
        if (!qr.isDark(r, c)) {
          c++
          continue
        }
        const start = c
        while (c < n && qr.isDark(r, c)) c++
        runs.push({ start, len: c - start })
      }
      out.push(runs)
    }
    return { n, out }
  }, [value])
  // A quiet zone of 2 cells around the code, which scanners need.
  const cell = size / (rows.n + 4)
  return (
    <View style={{ width: size, height: size, backgroundColor: '#ffffff', padding: cell * 2 }} accessibilityRole="image">
      {rows.out.map((runs, r) => (
        <View key={r} style={{ height: cell, flexDirection: 'row' }}>
          {runs.map((run) => (
            <View key={run.start} style={{ position: 'absolute', left: run.start * cell, width: run.len * cell + 0.5, height: cell + 0.5, backgroundColor: '#000000' }} />
          ))}
        </View>
      ))}
    </View>
  )
}

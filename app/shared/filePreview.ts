export type FilePreview = { lines?: string[]; rows?: string[][]; image?: string }
export function previewKind(name: string) {
  if (/\.html?$/i.test(name)) return 'html'
  if (/\.pdf$/i.test(name)) return 'pdf'
  if (/\.(csv|tsv)$/i.test(name)) return 'table'
  if (/\.(txt|md|jsonl?|ya?ml|xml|log|py|tsx?|jsx?|css|sql|toml|diff|go|rs|sh|java|cpp|swift)$/i.test(name)) return 'text'
  return null
}

// Only known first-party file endpoints implement previews. Never forward
// signed-in headers or issue speculative requests to a URL from Markdown.
export function previewPath(path: string, name: string) {
  if (!previewKind(name) || path.includes('\\') || path.includes('#')) return null
  const endpoint = path.split('?')[0]
  if (!/^\/api\/(?:instances\/[a-f\d-]+\/chat\/(?:download|files\/[\w.-]+)|mobile\/(?:(?:alert|sent)-files\/[\w.-]+|chats\/[\w%:-]+\/bot-file|groups\/[a-f\d-]+\/attachments\/[\w.-]+))$/i.test(endpoint)) return null
  if (endpoint.includes('..')) return null
  return path + (path.includes('?') ? '&' : '?') + 'preview=1'
}

export function fileLabel(name: string) {
  return name.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase() || 'FILE'
}

// Parse the bounded excerpt before truncating cells. A physical newline can be
// part of a quoted field, so only an unquoted newline completes a record.
export function tablePreviewRows(name: string, text: string): string[][] {
  return parseRows(name, text, false) ?? []
}

export const MAX_SAVED_CSV_BYTES = 1024 * 1024
export type CsvPreview = { rows: string[][]; rowCount: number; columns: number }

export function savedCsvPreview(text: string, full: boolean): CsvPreview | null {
  if (!text.trim() || /[\u0000\ufffd]/.test(text)) return null
  const rows = parseRows('file.csv', text, true)
  if (!rows?.length) return null
  const columns = rows.reduce((width, row) => Math.max(width, row.length), 0)
  const excerpt = (cell: string) => cell.length <= 100 ? cell : Array.from(cell).slice(0, 100).join('')
  return { rows: full ? rows : rows.slice(0, 5).map(row => row.slice(0, 3).map(excerpt)), rowCount: rows.length - 1, columns }
}

function parseRows(name: string, text: string, complete: boolean): string[][] | null {
  const maxField = complete ? 4096 : 40
  const separator = /\.tsv$/i.test(name) ? '\t' : ','
  const rows: string[][] = []
  let cells = 0
  let row: string[] = []
  let field = ''
  let quoted = false
  let start = text.startsWith('\uFEFF') ? 1 : 0
  for (let i = start; i <= text.length; i++) {
    const ch = text[i]
    if (i === text.length || (!quoted && (ch === separator || ch === '\r' || ch === '\n'))) {
      if (complete && (quoted || row.length >= 32)) return null
      if (complete || row.length < 3) row.push(field)
      field = ''
      const blank = row.length === 1 && i === start && (!complete || i === text.length)
      if (ch === '\r' && text[i + 1] === '\n') i++
      start = i + 1
      if (ch === separator) continue
      if (!blank) {
        rows.push(row)
        cells += row.length
        if (complete && (rows.length > 10_001 || cells > 100_000)) return null
      }
      if (!complete && rows.length === 5) break
      row = []
    } else if (ch === '"' && (i === start || quoted)) {
      if (quoted && text[i + 1] === '"') {
        if (complete && field.length >= maxField) return null
        if (field.length < maxField) field += '"'
        i++
      } else {
        if (complete && quoted && i + 1 < text.length && ![separator, '\r', '\n'].includes(text[i + 1])) return null
        quoted = !quoted
      }
    } else if (field.length < maxField) {
      if (complete && ch === '"') return null
      field += ch === '\r' || ch === '\n' ? (complete ? '\n' : ' ') : ch
      if (ch === '\r' && text[i + 1] === '\n') i++
    } else if (complete) {
      return null
    }
  }
  return rows
}

export function previewLines(name: string, data?: FilePreview | null): (string | string[])[] {
  if (previewKind(name) !== 'table') return data?.lines ?? []
  if (data?.rows) return data.rows
  // Older servers cut physical lines at 120 characters. A missing closing
  // quote at that boundary must not consume the next record.
  const lines = data?.lines ?? []
  const rows: string[][] = []
  let start = 0
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].length < 120 && i < lines.length - 1) continue
    rows.push(...tablePreviewRows(name, lines.slice(start, i + 1).join('\n')))
    start = i + 1
  }
  return rows.slice(0, 5)
}

import { dayKey, dayLabel } from './format'
import type { ChatFile } from './types'

/** The Files page's type filters. */
export type FileKind = 'image' | 'doc' | 'sheet' | 'other'
export const FILE_KINDS: readonly FileKind[] = ['doc', 'sheet', 'image', 'other']

const KIND_EXT: Record<Exclude<FileKind, 'other'>, readonly string[]> = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic', 'heif', 'svg', 'tif', 'tiff'],
  sheet: ['xlsx', 'xls', 'xlsm', 'csv', 'tsv', 'ods', 'numbers'],
  doc: ['pdf', 'doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'pages', 'ppt', 'pptx', 'odp', 'key', 'epub', 'html', 'htm'],
}

/** The file's extension, lower case, without the dot ('' if none). */
export function fileExt(name: string): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(name.trim())
  return m ? m[1].toLowerCase() : ''
}

export function fileKindOf(name: string): FileKind {
  const ext = fileExt(name)
  for (const kind of ['image', 'sheet', 'doc'] as const) if (KIND_EXT[kind].includes(ext)) return kind
  return 'other'
}

/** The colour of a file's type tile. */
export function fileTileColor(name: string): string {
  const ext = fileExt(name)
  if (ext === 'pdf') return '#dc2626'
  if (ext === 'ppt' || ext === 'pptx' || ext === 'key') return '#ea580c'
  const kind = fileKindOf(name)
  if (kind === 'sheet') return '#16a34a'
  if (kind === 'doc') return '#2563eb'
  if (kind === 'image') return '#db2777'
  return '#6b7280'
}

export interface FileFilter {
  /** A bot's chat key, or null for all. */
  bot: string | null
  kind: FileKind | null
  query: string
}

/** Files matching the bot and the words typed (name, session or bot), before the type filter. */
function matchBase(files: readonly ChatFile[], f: Omit<FileFilter, 'kind'>): ChatFile[] {
  const q = f.query.trim().toLowerCase()
  return files.filter(
    (x) =>
      (!f.bot || x.key === f.bot) &&
      (!q || x.name.toLowerCase().includes(q) || (x.sessionTitle ?? '').toLowerCase().includes(q) || x.botName.toLowerCase().includes(q)),
  )
}

export function filterFiles(files: readonly ChatFile[], f: FileFilter): ChatFile[] {
  const base = matchBase(files, f)
  return f.kind ? base.filter((x) => fileKindOf(x.name) === f.kind) : base
}

/** How many files each type filter would show, given the bot and words chosen. */
export function kindCounts(files: readonly ChatFile[], f: Omit<FileFilter, 'kind'>): Record<FileKind | 'all', number> {
  const base = matchBase(files, f)
  const out: Record<FileKind | 'all', number> = { all: base.length, image: 0, doc: 0, sheet: 0, other: 0 }
  for (const x of base) out[fileKindOf(x.name)]++
  return out
}

/** The bots that have files, for the bot chips: in name order. */
export function fileBots(files: readonly ChatFile[]): { key: string; name: string }[] {
  const seen = new Map<string, string>()
  for (const x of files) if (!seen.has(x.key)) seen.set(x.key, x.botName)
  return [...seen].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.key.localeCompare(b.key))
}

export type FileRow = { kind: 'section'; id: string; label: string } | { kind: 'file'; id: string; file: ChatFile }

/** The list's rows: a day heading before each day's files (newest first, as given). */
export function fileRows(files: readonly ChatFile[], now: Date): FileRow[] {
  const rows: FileRow[] = []
  let day: string | null = null
  for (const f of files) {
    const k = dayKey(f.at)
    if (k !== day) {
      day = k
      rows.push({ kind: 'section', id: `day:${k}`, label: dayLabel(f.at, now) })
    }
    rows.push({ kind: 'file', id: f.id, file: f })
  }
  return rows
}

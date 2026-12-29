// Shared by the server and Tellsquad: what a mini-app is, how a bot's description of one is
// checked, and how taps and bot rewrites change it.
//
// A mini-app is a small live app one of a person's bots builds for them (a tracker, a
// checklist, a dashboard). It is a JSON document of blocks that the app draws natively.
// The bot writes it inside a fenced ```tellsquad-miniapp block in a chat reply, or, for an
// inbox bot, through PUT /api/v1/mini-apps/<id>. The person taps it (log a feed, tick an
// item) and those taps are stored on the server, where the bot sees them next time.
//
// Nothing here renders HTML or runs code from the bot: every field is plain text or a number,
// trimmed and capped, so a bad or hostile description can at worst look wrong.

/** The fence language a bot's reply uses for a mini-app. */
export const MINI_APP_FENCE = 'tellsquad-miniapp'

export const MAX_MINI_APP_BYTES = 120_000
export const MAX_BLOCKS = 24
export const MAX_LOG_ENTRIES = 500
export const MAX_CHECK_ITEMS = 100
export const MAX_TABLE_ROWS = 100
export const MAX_TABLE_COLUMNS = 6
export const MAX_BARS = 31
export const MAX_BUTTONS = 6
export const MAX_STATS = 4
/** How many recent log entries a bot is shown when it is asked to change a mini-app. */
export const PROMPT_LOG_ENTRIES = 20

export type Tone = 'normal' | 'good' | 'warn' | 'bad'
export type Period = 'today' | 'week' | 'all'

/** A number counted from a log: entries whose text starts with `match` (any case), in a period. */
export interface CountSource { log: string; match?: string; period: Period }
/** Time since the newest log entry whose text starts with `match`. */
export interface SinceSource { log: string; match?: string }

export interface StatItem {
  label: string
  value?: string
  sub?: string
  tone?: Tone
  count?: CountSource
  since?: SinceSource
}

export interface MiniAppButton {
  id: string
  label: string
  emoji?: string
  /** The log block a tap adds a line to. */
  log: string
  /** The line's text; the label when absent. */
  entry?: string
  /** Ask for a value first (an amount, a weight); it is added to the line. */
  input?: { label: string; unit?: string }
}

export interface CheckItem {
  id: string
  text: string
  sub?: string
  done: boolean
  doneAt?: string
  /** When the person last ticked or unticked it (kept by the server, never taken from a bot). */
  touchedAt?: string
}
/** `by` is set by the server: 'user' for a tap, 'bot' for anything a bot wrote. */
export interface LogEntry { id: string; at: string; text: string; emoji?: string; by?: 'user' | 'bot' }

export type MiniAppBlock =
  | { type: 'stats'; id: string; title?: string; items: StatItem[] }
  | { type: 'buttons'; id: string; title?: string; buttons: MiniAppButton[] }
  | { type: 'checklist'; id: string; title?: string; items: CheckItem[] }
  | { type: 'log'; id: string; title?: string; entries: LogEntry[]; show?: number; /** Lines the person removed, so a bot cannot bring them back. */ removed?: string[] }
  | { type: 'table'; id: string; title?: string; columns: string[]; rows: string[][]; highlight?: number[] }
  | { type: 'chart'; id: string; title?: string; unit?: string; bars: { label: string; value: number }[] }
  | { type: 'text'; id: string; text: string }

export interface MiniAppSpec {
  /** The bot's own name for it: a short slug, unique among one bot's mini-apps. */
  id: string
  title: string
  icon: string
  /** The one line shown under the name in the list: fixed text, or a stat worked out live. */
  status?: string | StatItem
  blocks: MiniAppBlock[]
}

export type MiniAppAction =
  | { type: 'tap'; block: string; button: string; value?: string }
  | { type: 'check'; block: string; item: string; done: boolean }
  | { type: 'unlog'; block: string; entry: string }

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string }

const SLUG = /^[a-z0-9][a-z0-9_-]{0,39}$/
const TONES: readonly Tone[] = ['normal', 'good', 'warn', 'bad']
const PERIODS: readonly Period[] = ['today', 'week', 'all']

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
/** A deep copy of plain JSON (structuredClone is missing on some React Native engines). */
const copyOf = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** The stored size of a mini-app: its JSON in UTF-8 bytes. */
export function miniAppBytes(spec: MiniAppSpec): number {
  const s = JSON.stringify(spec)
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4
      i++
    } else n += 3
  }
  return n
}

/** Plain one-line text: control characters out, spaces collapsed, capped. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string' && typeof v !== 'number') return ''
  // eslint-disable-next-line no-control-regex
  const s = String(v).replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]+/g, ' ').replace(/\s+/g, ' ').trim()
  return [...s].slice(0, max).join('')
}

/** Multi-line text for a text block: keeps line breaks, nothing else. */
function cleanParagraphs(v: unknown, max: number): string {
  if (typeof v !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  return [...s].slice(0, max).join('')
}

/** A short emoji or symbol: at most 4 code points, no letters (a name is not an icon). */
export function cleanIcon(v: unknown): string {
  const s = cleanText(v, 8).replace(/\s/g, '')
  if (!s || /[A-Za-z0-9]/.test(s)) return ''
  return [...s].slice(0, 4).join('')
}

/** Turn a name into a slug ("Tokyo trip" -> "tokyo-trip"). */
export function slugify(v: unknown, fallback: string): string {
  const s = cleanText(v, 60).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return SLUG.test(s) ? s : fallback
}

function cleanId(v: unknown, fallback: string, taken: Set<string>): string {
  let id = typeof v === 'string' && SLUG.test(v) ? v : fallback
  let n = 2
  while (taken.has(id)) id = `${fallback}-${n++}`
  taken.add(id)
  return id
}

function cleanIso(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = Date.parse(v)
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

function cleanStat(v: unknown, logs: Set<string>): StatItem | null {
  if (!isObj(v)) return null
  const label = cleanText(v.label, 40)
  if (!label) return null
  const item: StatItem = { label }
  const value = cleanText(v.value, 24)
  if (value) item.value = value
  const sub = cleanText(v.sub, 40)
  if (sub) item.sub = sub
  if (typeof v.tone === 'string' && (TONES as readonly string[]).includes(v.tone)) item.tone = v.tone as Tone
  if (isObj(v.count) && typeof v.count.log === 'string' && logs.has(v.count.log)) {
    const period = typeof v.count.period === 'string' && (PERIODS as readonly string[]).includes(v.count.period) ? (v.count.period as Period) : 'today'
    item.count = { log: v.count.log, period }
    const match = cleanText(v.count.match, 40)
    if (match) item.count.match = match
  } else if (isObj(v.since) && typeof v.since.log === 'string' && logs.has(v.since.log)) {
    item.since = { log: v.since.log }
    const match = cleanText(v.since.match, 40)
    if (match) item.since.match = match
  }
  if (!item.value && !item.count && !item.since) return null
  return item
}

function cleanEntry(v: unknown, i: number, taken: Set<string>): LogEntry | null {
  if (!isObj(v)) return null
  const text = cleanText(v.text, 120)
  const at = cleanIso(v.at)
  if (!text || !at) return null
  const e: LogEntry = { id: cleanId(v.id, `e${i + 1}`, taken), at, text }
  const emoji = cleanIcon(v.emoji)
  if (emoji) e.emoji = emoji
  // Whatever a bot claims, what it sends is the bot's (the person's own lines are kept by mergeMiniApp).
  e.by = 'bot'
  return e
}

/** Newest first, capped. */
export function sortEntries(entries: LogEntry[]): LogEntry[] {
  return [...entries].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, MAX_LOG_ENTRIES)
}

/**
 * Newest first, at most MAX_LOG_ENTRIES, with the person's own lines kept before the bot's:
 * when the log is full the bot's oldest lines go first, so a tap is never the line dropped.
 * A log is a rolling record: once all 500 are the person's own, the oldest of theirs goes
 * (refusing taps instead would stop a daily tracker after a few months).
 */
export function capEntries(entries: LogEntry[]): LogEntry[] {
  const sorted = sortEntriesAll(entries)
  if (sorted.length <= MAX_LOG_ENTRIES) return sorted
  const mine = sorted.filter((e) => e.by === 'user').slice(0, MAX_LOG_ENTRIES)
  const room = MAX_LOG_ENTRIES - mine.length
  return sortEntriesAll([...mine, ...sorted.filter((e) => e.by !== 'user').slice(0, room)])
}

function sortEntriesAll(entries: LogEntry[]): LogEntry[] {
  return [...entries].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

/**
 * Check a bot's description of a mini-app and normalise it: trims and caps every string,
 * fills missing ids, drops what it cannot use. Errors only when nothing usable is left.
 */
export function parseMiniAppSpec(raw: unknown): Parsed<MiniAppSpec> {
  if (!isObj(raw)) return { ok: false, error: 'not_an_object' }
  const title = cleanText(raw.title, 40)
  if (!title) return { ok: false, error: 'missing_title' }
  const rawBlocks = Array.isArray(raw.blocks) ? raw.blocks.filter(isObj).slice(0, MAX_BLOCKS) : []
  // Log ids first: buttons and stats point at them.
  const blockIds = new Set<string>()
  const ids = rawBlocks.map((b, i) => cleanId(b.id, `b${i + 1}`, blockIds))
  const logs = new Set(rawBlocks.flatMap((b, i) => (b.type === 'log' ? [ids[i]] : [])))
  const needsLog = rawBlocks.some((b) => b.type === 'buttons') && logs.size === 0
  let autoLog = ''
  if (needsLog) {
    autoLog = cleanId('log', 'log', blockIds)
    logs.add(autoLog)
  }
  const onlyLog = logs.size === 1 ? [...logs][0] : ''

  const blocks: MiniAppBlock[] = []
  rawBlocks.forEach((b, i) => {
    const id = ids[i]
    const title = cleanText(b.title, 40) || undefined
    switch (b.type) {
      case 'stats': {
        const items = (Array.isArray(b.items) ? b.items : []).map((s) => cleanStat(s, logs)).filter((s): s is StatItem => !!s).slice(0, MAX_STATS)
        if (items.length) blocks.push({ type: 'stats', id, title, items })
        break
      }
      case 'buttons': {
        const taken = new Set<string>()
        const buttons: MiniAppButton[] = []
        for (const [j, x] of (Array.isArray(b.buttons) ? b.buttons : []).entries()) {
          if (!isObj(x) || buttons.length >= MAX_BUTTONS) continue
          const label = cleanText(x.label, 24)
          if (!label) continue
          const log = typeof x.log === 'string' && logs.has(x.log) ? x.log : onlyLog || autoLog
          if (!log) continue
          const btn: MiniAppButton = { id: cleanId(x.id, `t${j + 1}`, taken), label, log }
          const emoji = cleanIcon(x.emoji)
          if (emoji) btn.emoji = emoji
          const entry = cleanText(x.entry, 60)
          if (entry) btn.entry = entry
          if (isObj(x.input)) {
            const inputLabel = cleanText(x.input.label, 30)
            if (inputLabel) {
              btn.input = { label: inputLabel }
              const unit = cleanText(x.input.unit, 12)
              if (unit) btn.input.unit = unit
            }
          }
          buttons.push(btn)
        }
        if (buttons.length) blocks.push({ type: 'buttons', id, title, buttons })
        break
      }
      case 'checklist': {
        const taken = new Set<string>()
        const items: CheckItem[] = []
        for (const [j, x] of (Array.isArray(b.items) ? b.items : []).entries()) {
          if (items.length >= MAX_CHECK_ITEMS) break
          const item: Obj = isObj(x) ? x : { text: x }
          const text = cleanText(item.text, 120)
          if (!text) continue
          const c: CheckItem = { id: cleanId(item.id, `i${j + 1}`, taken), text, done: item.done === true }
          const sub = cleanText(item.sub, 60)
          if (sub) c.sub = sub
          const doneAt = cleanIso(item.doneAt)
          if (c.done && doneAt) c.doneAt = doneAt
          items.push(c)
        }
        blocks.push({ type: 'checklist', id, title, items })
        break
      }
      case 'log': {
        const taken = new Set<string>()
        const entries = sortEntries((Array.isArray(b.entries) ? b.entries : []).map((e, j) => cleanEntry(e, j, taken)).filter((e): e is LogEntry => !!e))
        const show = typeof b.show === 'number' && b.show >= 1 ? Math.min(50, Math.floor(b.show)) : undefined
        blocks.push({ type: 'log', id, title, entries, ...(show ? { show } : {}) })
        break
      }
      case 'table': {
        const columns = (Array.isArray(b.columns) ? b.columns : []).map((c) => cleanText(c, 24)).slice(0, MAX_TABLE_COLUMNS)
        if (!columns.length) break
        const rows = (Array.isArray(b.rows) ? b.rows : [])
          .filter(Array.isArray)
          .slice(0, MAX_TABLE_ROWS)
          .map((r) => columns.map((_, k) => cleanText((r as unknown[])[k], 40)))
        const highlight = (Array.isArray(b.highlight) ? b.highlight : []).filter((n): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < rows.length).slice(0, MAX_TABLE_ROWS)
        blocks.push({ type: 'table', id, title, columns, rows, ...(highlight.length ? { highlight } : {}) })
        break
      }
      case 'chart': {
        const bars = (Array.isArray(b.bars) ? b.bars : [])
          .filter(isObj)
          .map((x) => ({ label: cleanText(x.label, 8), value: typeof x.value === 'number' && Number.isFinite(x.value) ? x.value : NaN }))
          .filter((x) => !Number.isNaN(x.value))
          .slice(0, MAX_BARS)
        if (!bars.length) break
        const unit = cleanText(b.unit, 12)
        blocks.push({ type: 'chart', id, title, bars, ...(unit ? { unit } : {}) })
        break
      }
      case 'text': {
        const text = cleanParagraphs(b.text, 2000)
        if (text) blocks.push({ type: 'text', id, text })
        break
      }
    }
  })
  if (autoLog) blocks.push({ type: 'log', id: autoLog, entries: [] })
  if (!blocks.length) return { ok: false, error: 'no_blocks' }

  const spec: MiniAppSpec = {
    // A valid id the bot gave is kept as it is (daily_steps stays daily_steps); only a title is turned into one.
    id: typeof raw.id === 'string' && SLUG.test(raw.id) ? raw.id : slugify(raw.title, 'mini-app'),
    title,
    icon: cleanIcon(raw.icon) || '🧩',
    blocks,
  }
  const status = typeof raw.status === 'string' ? cleanText(raw.status, 60) : cleanStat(raw.status, logs)
  if (status) spec.status = status
  if (miniAppBytes(spec) > MAX_MINI_APP_BYTES) return { ok: false, error: 'too_big' }
  return { ok: true, value: spec }
}

/**
 * Find a mini-app fence in a bot's reply. `partial` means the fence is still being written
 * (a reply that is still streaming), so the chat shows "building" instead of raw JSON.
 * The last complete fence wins.
 */
export function findMiniAppFence(text: string): { json: string; start: number; end: number } | { partial: true; start: number } | null {
  const open = new RegExp('^[ \\t]*(`{3,}|~{3,})[ \\t]*' + MINI_APP_FENCE + '[ \\t]*$', 'gm')
  let found: { json: string; start: number; end: number } | null = null
  let partialAt = -1
  let m: RegExpExecArray | null
  while ((m = open.exec(text))) {
    const marker = m[1]
    const bodyStart = m.index + m[0].length + 1
    const close = new RegExp('^[ \\t]*' + marker[0] + '{' + marker.length + ',}[ \\t]*$', 'gm')
    close.lastIndex = bodyStart
    const c = close.exec(text)
    if (!c) {
      partialAt = m.index
      break
    }
    found = { json: text.slice(bodyStart, c.index), start: m.index, end: c.index + c[0].length }
    open.lastIndex = found.end
  }
  if (partialAt >= 0 && !found) return { partial: true, start: partialAt }
  return found
}

/**
 * Read a mini-app out of a finished bot reply. `lenient` is for a reply to a request for one (a
 * build or a change): a bot that left out the tellsquad-miniapp label (a plain ```json block,
 * or the JSON straight in the text) still gets its mini-app, as long as the JSON is a valid one.
 */
export function miniAppFromReply(text: string, opts: { lenient?: boolean } = {}): Parsed<MiniAppSpec> | null {
  const fence = findMiniAppFence(text)
  if (fence && !('partial' in fence)) {
    let raw: unknown
    try {
      raw = JSON.parse(fence.json)
    } catch {
      return { ok: false, error: 'bad_json' }
    }
    return parseMiniAppSpec(raw)
  }
  if (!opts.lenient || fence) return null
  for (const candidate of jsonObjectsIn(text)) {
    let raw: unknown
    try {
      raw = JSON.parse(candidate)
    } catch {
      continue
    }
    // Only an object shaped like a mini-app: any other JSON a bot quotes is not one.
    if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { blocks?: unknown }).blocks)) continue
    const parsed = parseMiniAppSpec(raw)
    if (parsed.ok) return parsed
  }
  return null
}

/** Each top-level {...} in a text, in order, braces inside JSON strings ignored. At most 20. */
function jsonObjectsIn(text: string): string[] {
  const out: string[] = []
  for (let i = text.indexOf('{'); i >= 0 && out.length < 20; i = text.indexOf('{', i + 1)) {
    let depth = 0
    let inString = false
    for (let j = i; j < text.length; j++) {
      const c = text[j]
      if (inString) {
        if (c === '\\') j++
        else if (c === '"') inString = false
      } else if (c === '"') inString = true
      else if (c === '{') depth++
      else if (c === '}' && --depth === 0) {
        out.push(text.slice(i, j + 1))
        i = j
        break
      }
    }
    if (depth > 0) break
  }
  return out
}

const findBlock = <T extends MiniAppBlock['type']>(spec: MiniAppSpec, id: string, type: T) =>
  spec.blocks.find((b): b is Extract<MiniAppBlock, { type: T }> => b.id === id && b.type === type)

/** Removed line ids remembered per log: more than a log can hold, so none can come back. */
const MAX_REMOVED = 1000
const fits = (spec: MiniAppSpec): Parsed<MiniAppSpec> => (miniAppBytes(spec) > MAX_MINI_APP_BYTES ? { ok: false, error: 'too_big' } : { ok: true, value: spec })

/** Apply a person's tap. Returns the new spec, or an error code when the tap no longer fits. */
export function applyMiniAppAction(spec: MiniAppSpec, action: MiniAppAction, now: Date, newId: () => string): Parsed<MiniAppSpec> {
  const next: MiniAppSpec = copyOf(spec)
  if (action.type === 'tap') {
    const block = findBlock(next, action.block, 'buttons')
    const button = block?.buttons.find((b) => b.id === action.button)
    if (!button) return { ok: false, error: 'not_found' }
    const log = findBlock(next, button.log, 'log')
    if (!log) return { ok: false, error: 'not_found' }
    const value = cleanText(action.value, 24)
    if (button.input && !value) return { ok: false, error: 'value_required' }
    const text = cleanText(`${button.entry ?? button.label}${value ? ` · ${value}${button.input?.unit ? ` ${button.input.unit}` : ''}` : ''}`, 120)
    const entry: LogEntry = { id: newId(), at: now.toISOString(), text, by: 'user' }
    if (button.emoji) entry.emoji = button.emoji
    log.entries = capEntries([entry, ...log.entries])
    return fits(next)
  }
  if (action.type === 'check') {
    const item = findBlock(next, action.block, 'checklist')?.items.find((i) => i.id === action.item)
    if (!item) return { ok: false, error: 'not_found' }
    item.done = action.done
    if (action.done) item.doneAt = now.toISOString()
    else delete item.doneAt
    item.touchedAt = now.toISOString()
    return fits(next)
  }
  if (action.type === 'unlog') {
    const log = findBlock(next, action.block, 'log')
    if (!log || !log.entries.some((e) => e.id === action.entry)) return { ok: false, error: 'not_found' }
    log.entries = log.entries.filter((e) => e.id !== action.entry)
    log.removed = [action.entry, ...(log.removed ?? []).filter((id) => id !== action.entry)].slice(0, MAX_REMOVED)
    return fits(next)
  }
  return { ok: false, error: 'bad_action' }
}

/** A tap from the app, checked. */
export function parseMiniAppAction(raw: unknown): MiniAppAction | null {
  if (!isObj(raw) || typeof raw.block !== 'string') return null
  if (raw.type === 'tap' && typeof raw.button === 'string') {
    return { type: 'tap', block: raw.block, button: raw.button, ...(raw.value !== undefined ? { value: cleanText(raw.value, 24) } : {}) }
  }
  if (raw.type === 'check' && typeof raw.item === 'string' && typeof raw.done === 'boolean') return { type: 'check', block: raw.block, item: raw.item, done: raw.done }
  if (raw.type === 'unlog' && typeof raw.entry === 'string') return { type: 'unlog', block: raw.block, entry: raw.entry }
  return null
}

/**
 * A bot's rewrite (or an undo) over what the person has now. Logs are the person's record:
 * - their own lines are kept as they are: a bot cannot drop, rewrite or crowd them out, and a
 *   log of theirs the new version leaves out is kept at the end;
 * - a line they removed stays removed;
 * - the bot's own earlier lines are kept too (it only adds).
 * A tick or untick the person made after `since` (the bot's last write) beats the bot's version.
 * Returns null when the result would be too big to store, so nothing of theirs is cut to fit.
 */
export function mergeMiniApp(next: MiniAppSpec, current: MiniAppSpec | null, since: Date | null): MiniAppSpec | null {
  if (!current) return miniAppBytes(next) > MAX_MINI_APP_BYTES ? null : next
  const merged: MiniAppSpec = copyOf(next)
  const after = since?.getTime() ?? 0
  // The person's logs keep their ids: a new block of another kind that took one is renamed
  // instead (only logs are pointed at by buttons and stats, so nothing else needs updating).
  const keep = new Set(current.blocks.filter((b) => b.type === 'log' && b.entries.some((e) => e.by === 'user')).map((b) => b.id))
  const used = new Set([...merged.blocks.map((b) => b.id), ...keep])
  for (const block of merged.blocks) {
    if (block.type === 'log' || !keep.has(block.id)) continue
    let id = `${block.id}-2`
    for (let n = 3; used.has(id); n++) id = `${block.id}-${n}`
    used.add(id)
    block.id = id
  }
  for (const block of merged.blocks) {
    const old = current.blocks.find((b) => b.id === block.id && b.type === block.type)
    if (!old) continue
    if (block.type === 'log' && old.type === 'log') {
      const removed = new Set(old.removed ?? [])
      const mine = old.entries.filter((e) => e.by === 'user')
      const taken = new Set(mine.map((e) => e.id))
      // Only lines the person still has count as theirs: an undo never restores one they removed.
      const botLines = [...block.entries.filter((e) => e.by !== 'user'), ...old.entries.filter((e) => e.by !== 'user')]
        .filter((e) => !taken.has(e.id) && !removed.has(e.id) && (taken.add(e.id), true))
      // The person's lines first, then the bot's newest in whatever room is left.
      block.entries = capEntries([...mine, ...botLines])
      if (old.removed?.length) block.removed = old.removed
      else delete block.removed
    } else if (block.type === 'checklist' && old.type === 'checklist') {
      for (const item of block.items) {
        delete item.touchedAt
        const was = old.items.find((i) => i.id === item.id)
        if (was?.touchedAt && Date.parse(was.touchedAt) > after) {
          item.done = was.done
          if (was.doneAt) item.doneAt = was.doneAt
          else delete item.doneAt
          item.touchedAt = was.touchedAt
        }
      }
    }
  }
  // A log holding the person's lines that the new version dropped: kept at the end, same id.
  for (const old of current.blocks) {
    if (old.type !== 'log' || !old.entries.some((e) => e.by === 'user')) continue
    if (merged.blocks.some((b) => b.id === old.id)) continue
    merged.blocks.push(copyOf(old))
  }
  return miniAppBytes(merged) > MAX_MINI_APP_BYTES ? null : merged
}

/** What a bot is shown of a mini-app when asked to change it: logs cut to the newest lines. */
export function specForPrompt(spec: MiniAppSpec): MiniAppSpec {
  const copy: MiniAppSpec = copyOf(spec)
  for (const b of copy.blocks) {
    if (b.type === 'log') {
      b.entries = b.entries.slice(0, PROMPT_LOG_ENTRIES)
      delete b.removed
    } else if (b.type === 'checklist') for (const i of b.items) delete i.touchedAt
  }
  return copy
}

/** Start of the local day / week (Monday) for `now`, in the device's time zone. */
/** When the person's "today" and "this week" began, as their device works them out. */
export interface PeriodStarts { today: number; week: number }

/**
 * Where "today" or "this week" starts. On a device that is its own clock; the server is handed
 * the device's own answers (`starts`), so a list line it works out counts the same day the
 * person sees on the mini-app itself, daylight-saving days included.
 */
export function periodStart(period: Period, now: Date, starts?: PeriodStarts): number {
  if (period === 'all') return -Infinity
  if (starts) return starts[period]
  const d = new Date(now)
  // Back to Monday first, then to its midnight: done the other way round, a day whose midnight
  // does not exist (clocks jump at 00:00) would carry its 01:00 back to the Monday.
  if (period === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function matches(e: LogEntry, match?: string): boolean {
  return !match || e.text.toLowerCase().startsWith(match.toLowerCase())
}

/** "2h 10m", "5m", "3d 4h", "now". */
export function shortDuration(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000))
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`
}

/** A stat's shown value: fixed, or worked out from a log right now. Null when there is nothing to show yet. */
export function statValue(item: StatItem, spec: MiniAppSpec, now: Date, starts?: PeriodStarts): string | null {
  if (item.count) {
    const log = findBlock(spec, item.count.log, 'log')
    if (!log) return item.value ?? null
    const from = periodStart(item.count.period, now, starts)
    return String(log.entries.filter((e) => Date.parse(e.at) >= from && matches(e, item.count?.match)).length)
  }
  if (item.since) {
    const log = findBlock(spec, item.since.log, 'log')
    const last = log?.entries.find((e) => matches(e, item.since?.match))
    return last ? shortDuration(now.getTime() - Date.parse(last.at)) : item.value ?? null
  }
  return item.value ?? null
}

/** The live line under a mini-app's name in the list. */
export function statusLine(spec: MiniAppSpec, now: Date, starts?: PeriodStarts): string {
  const s = spec.status
  if (typeof s === 'string') return s
  if (s) {
    const v = statValue(s, spec, now, starts)
    return v == null ? '' : `${s.label}: ${v}`
  }
  // No status line from the bot: the first live number on it (a count over its log) stands in,
  // so a list row is never blank. Fixed values ("Goal: 8 glasses") say nothing new each day.
  for (const b of spec.blocks) {
    if (b.type !== 'stats') continue
    for (const item of b.items) {
      if (!item.count && !item.since) continue
      const v = statValue(item, spec, now, starts)
      if (v != null) return `${item.label}: ${v}`
    }
  }
  return ''
}

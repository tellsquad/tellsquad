// Small markdown parser for bot replies. Pure (no React Native imports) so it is unit-tested,
// and dependency-free so it can ship as an over-the-air update. Covers what chat bots actually
// send: paragraphs, headings, lists, quotes, fenced code, tables, rules, and inline bold /
// italic / strike / code / links / bare URLs. Anything it does not understand stays plain text.
import { MINI_APP_FENCE } from '../shared/miniApp'

export type Inline =
  | { t: 'text'; s: string }
  | { t: 'b'; c: Inline[] }
  | { t: 'i'; c: Inline[] }
  | { t: 's'; c: Inline[] }
  | { t: 'code'; s: string }
  | { t: 'link'; url: string; c: Inline[] }

export type Block =
  | { t: 'p'; c: Inline[] }
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'ul'; items: Inline[][] }
  | { t: 'ol'; start: number; items: Inline[][]; circled?: boolean }
  | { t: 'quote'; c: Inline[] }
  | { t: 'code'; lang: string; s: string }
  | { t: 'hr' }
  | { t: 'timeline'; rows: { time: string; c: Inline[] }[] }
  | { t: 'table'; header: Inline[][]; rows: Inline[][][] }

// Every block rule below is a linear scan or a regex with no overlapping quantifiers: bot output
// is untrusted, and parsing runs synchronously on the UI thread.
const EVENT_LINE = /^((?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)[ \t]+(\S.*)$/
const BULLET = /^ {0,3}[-*+][ \t]+(.*)$/
const ORDERED = /^ {0,3}(\d{1,9})[.)][ \t]+(.*)$/
const QUOTE = /^ {0,3}>[ \t]?(.*)$/
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*)$/
// Continuation lines indented under a list item belong to that item.
const INDENTED = /^[ \t]{2,}\S/
/**
 * Joins a paragraph's lines. A line break is kept (chat bots use them on purpose, unlike
 * CommonMark) except where the text was plainly wrapped mid-sentence: a long line (a short
 * one may be a list without markers) ends in a lowercase letter, comma, semicolon or ")" and
 * the next starts with a lowercase letter.
 * "snacks),\nand photograph" read as two lines on the phone.
 */
export function joinLines(lines: readonly string[]): string {
  let out = lines[0] ?? ''
  for (let k = 1; k < lines.length; k++) {
    const next = lines[k]
    const prev = lines[k - 1]
    out += prev.trim().length >= SOFT_MIN && SOFT_END.test(prev) && SOFT_START.test(next) ? ` ${next.trimStart()}` : `\n${next}`
  }
  return out
}
const SOFT_MIN = 40
const SOFT_END = /[a-z,;)]$/
const SOFT_START = /^\s*[a-z]/
/** Longer replies render as plain text: markdown would only cost time on output nobody reads as formatted. */
export const MAX_MARKDOWN_CHARS = 20000

/** Opening fence: returns its marker and language, or null. */
function openFence(line: string): { marker: string; lang: string } | null {
  const t = line.trim()
  const marker = t.startsWith('```') ? '```' : t.startsWith('~~~') ? '~~~' : null
  if (!marker) return null
  const lang = t.slice(3).trim()
  return /^[\w+#.-]*$/.test(lang) ? { marker, lang } : null
}

/** Closing fence: only the marker characters (three or more) and whitespace. */
function closesFence(line: string, marker: string): boolean {
  const t = line.trim()
  if (t.length < 3) return false
  for (const ch of t) if (ch !== marker[0]) return false
  return true
}

function isRule(line: string): boolean {
  const t = line.replace(/[ \t]/g, '')
  if (t.length < 3) return false
  const ch = t[0]
  if (ch !== '-' && ch !== '*' && ch !== '_') return false
  for (const c of t) if (c !== ch) return false
  return true
}

function headingText(raw: string): string {
  // Drop an optional closing run of '#', but only when a space separates it ("# C#" keeps its '#').
  let t = raw.trimEnd()
  let j = t.length
  while (j > 0 && t[j - 1] === '#') j--
  if (j < t.length && (j === 0 || t[j - 1] === ' ' || t[j - 1] === '\t')) t = t.slice(0, j).trimEnd()
  return t
}

function isTableSeparator(line: string): boolean {
  const cells = splitRow(line)
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c))
}

function isTableRow(line: string): boolean {
  const s = line.trim()
  return s.startsWith('|') && s.length > 1
}

function splitRow(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|')) s = s.slice(0, -1)
  return s.split('|').map((c) => c.trim())
}

function startsBlock(line: string): boolean {
  return openFence(line) !== null || HEADING.test(line) || BULLET.test(line) || ORDERED.test(line) || QUOTE.test(line) || isRule(line)
}

export function parseMarkdown(src: string): Block[] {
  if (src.length > MAX_MARKDOWN_CHARS) return [{ t: 'p', c: [{ t: 'text', s: src }] }]
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }

    const fence = openFence(line)
    if (fence) {
      const body: string[] = []
      i++
      while (i < lines.length && !closesFence(lines[i], fence.marker)) body.push(lines[i++])
      i++ // closing fence (or end of text: an unclosed fence still renders as code)
      // Blank lines at the end only made the block look half empty.
      blocks.push({ t: 'code', lang: fence.lang, s: body.join('\n').replace(/\s+$/, '') })
      continue
    }

    if (isRule(line)) {
      blocks.push({ t: 'hr' })
      i++
      continue
    }

    const heading = HEADING.exec(line)
    if (heading) {
      blocks.push({ t: 'h', level: heading[1].length, c: parseInline(headingText(heading[2])) })
      i++
      continue
    }

    if (isTableRow(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitRow(line).map(parseInline)
      i += 2
      const rows: Inline[][][] = []
      while (i < lines.length && isTableRow(lines[i])) rows.push(splitRow(lines[i++]).map(parseInline))
      blocks.push({ t: 'table', header, rows })
      continue
    }

    if (QUOTE.test(line)) {
      const body: string[] = []
      while (i < lines.length && QUOTE.test(lines[i])) body.push(QUOTE.exec(lines[i++])![1])
      blocks.push({ t: 'quote', c: parseInline(joinLines(body)) })
      continue
    }

    const bullet = BULLET.exec(line)
    const ordered = ORDERED.exec(line)
    if (bullet || ordered) {
      const re = bullet ? BULLET : ORDERED
      const items: string[] = []
      while (i < lines.length) {
        const m = re.exec(lines[i])
        if (m) {
          items.push(bullet ? m[1] : m[2])
          i++
        } else if (items.length && INDENTED.test(lines[i]) && !startsBlock(lines[i].trim())) {
          items[items.length - 1] = joinLines([items[items.length - 1], lines[i].trim()])
          i++
        } else if (items.length && INDENTED.test(lines[i])) {
          // A nested list: flatten its items into this one (one level is enough on a phone).
          const nested = BULLET.exec(lines[i].trim()) || ORDERED.exec(lines[i].trim())
          if (!nested) break
          items.push(nested.length === 2 ? nested[1] : nested[2])
          i++
        } else break
      }
      const parsed = items.map(parseInline)
      blocks.push(bullet ? { t: 'ul', items: parsed } : { t: 'ol', start: Number(ordered![1]), items: parsed })
      continue
    }

    const body: string[] = []
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i]) && !(isTableRow(lines[i]) && i + 1 < lines.length && isTableSeparator(lines[i + 1]))) {
      body.push(lines[i++])
    }
    if (!body.length) body.push(lines[i++]) // never stall on a line no rule consumed
    let start = 0
    for (let j = 0; j < body.length;) {
      const first = EVENT_LINE.exec(body[j])
      if (!first || !EVENT_LINE.test(body[j + 1] ?? '')) {
        j++
        continue
      }
      if (j > start) blocks.push({ t: 'p', c: parseInline(joinLines(body.slice(start, j))) })
      const rows = [{ time: first[1], c: parseInline(first[2]) }]
      j++
      let next
      while (j < body.length && (next = EVENT_LINE.exec(body[j]))) {
        rows.push({ time: next[1], c: parseInline(next[2]) })
        j++
      }
      blocks.push({ t: 'timeline', rows })
      start = j
    }
    if (start < body.length) blocks.push({ t: 'p', c: parseInline(joinLines(body.slice(start))) })
  }
  return blocks
}

// A display-only pass for older plain-text replies. Keep parseMarkdown (also used
// by previews, selection and copy) independent of these layout conventions.
const SECTION = /^[^。.！？!?\n:：]{2,32}[:：]$/
const CIRCLED = /^([①-⑳])[ \t]*(\S[^\n]{0,39})$/

export function readingBlocks(blocks: Block[]): Block[] {
  const paragraphs: Block[] = []
  for (const block of blocks) {
    // Split only plain text. Never reinterpret a code fence, link, quote or table.
    const node = block.t === 'p' && block.c.length === 1 ? block.c[0] : null
    if (node?.t !== 'text' || !/(?:^|\n)①[^\n]*\n(?:[^\n]*\n)?②/.test(node.s)) {
      paragraphs.push(block)
      continue
    }
    for (const part of node.s.split(/\n(?=[①-⑳])/)) {
      const line = part.indexOf('\n')
      if (line > 0 && CIRCLED.test(part.slice(0, line))) {
        paragraphs.push({ t: 'p', c: [{ t: 'text', s: part.slice(0, line) }] })
        paragraphs.push({ t: 'p', c: [{ t: 'text', s: part.slice(line + 1) }] })
      } else {
        paragraphs.push({ t: 'p', c: [{ t: 'text', s: part }] })
      }
    }
  }

  const plain = (b: Block | undefined) =>
    b?.t === 'p' && b.c.length === 1 && b.c[0].t === 'text' ? b.c[0].s.trim() : ''
  const out: Block[] = []
  for (let i = 0; i < paragraphs.length; i++) {
    const block = paragraphs[i]
    const label = plain(block)
    if (block.t === 'p' && SECTION.test(label) && i + 1 < paragraphs.length) {
      out.push({ t: 'h', level: 3, c: block.c })
      continue
    }
    // Require a series starting at ①. A lone symbol or reference is ordinary text.
    if (label.startsWith('①')) {
      const paired = CIRCLED.exec(plain(paragraphs[i + 2]))?.[1] === '②'
      const items: Inline[][] = []
      let next = i
      while (next < paragraphs.length) {
        const match = CIRCLED.exec(plain(paragraphs[next]))
        if (!match || match[1].charCodeAt(0) !== 0x2460 + items.length) break
        const item: Inline[] = [{ t: 'b', c: [{ t: 'text', s: match[2] }] }]
        next++
        const detail = paragraphs[next]
        const text = plain(detail)
        if (paired && detail?.t === 'p' && !/^[①-⑳]/.test(inlineText(detail.c).trimStart()) && !SECTION.test(text)) {
          item.push({ t: 'text', s: '\n' }, ...detail.c)
          next++
        }
        items.push(item)
      }
      if (items.length >= 2) {
        out.push({ t: 'ol', start: 1, circled: true, items })
        i = next - 1
        continue
      }
    }
    out.push(block)
  }
  return out
}

const WORD = /[A-Za-z0-9]/
// Sticky regexes run at an index, so the parser never slices the rest of the string per character.
// The destination allows one level of balanced parentheses: Wikipedia-style URLs keep their ')'.
const LINK = /\[([^\]\n]{1,500})\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/y
const BARE_URL = /https?:\/\/[^\s<>]+/y
// A link written without https:// ("planetary.org/missions", "www.nasa.gov"). Only common
// endings, and a bare domain only with www. or a two-part ending like .gov.cn or .co.uk,
// so "notes.txt" or "a.b" never turn blue.
const BARE_DOMAIN =
  /(?:www\.[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}(?::\d{1,5})?(?![a-z0-9_-])(?:\/[^\s<>]*)?|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|gov|edu|io|ai|dev|app|co|me|info|uk|cn|de|fr|jp|eu|us|ca|au|in)(?::\d{1,5})?\/[^\s<>]*|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:gov|com|org|edu|net|ac|co)\.(?:cn|uk|au|jp|hk|tw|sg|nz|in|br)(?::\d{1,5})?(?![a-z0-9_-]|\.[a-z0-9])(?:\/[^\s<>]*)?)/iy
/** How far ahead an emphasis marker looks for its closer. */
const EMPHASIS_WINDOW = 200

function trimUrl(url: string): string {
  // Drop trailing punctuation that belongs to the sentence, and any unbalanced ')' (counted once).
  let u = url.replace(/[.,;:!?'"]+$/, '')
  let open = 0
  let close = 0
  for (const ch of u) {
    if (ch === '(') open++
    else if (ch === ')') close++
  }
  let end = u.length
  while (end > 0 && u[end - 1] === ')' && close > open) {
    end--
    close--
  }
  u = u.slice(0, end)
  return u.replace(/[.,;:!?'"]+$/, '')
}

function matchAt(re: RegExp, s: string, i: number): RegExpExecArray | null {
  re.lastIndex = i
  return re.exec(s)
}

export function parseInline(s: string): Inline[] {
  const out: Inline[] = []
  let buf = ''
  const flush = () => {
    if (buf) out.push({ t: 'text', s: buf })
    buf = ''
  }
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    const prev = i > 0 ? s[i - 1] : ''

    if (ch === '\\' && i + 1 < s.length && /[\\`*_~[\]()#|>-]/.test(s[i + 1])) {
      buf += s[i + 1]
      i += 2
      continue
    }

    if (ch === '`') {
      const close = s.indexOf('`', i + 1)
      if (close > i + 1) {
        flush()
        out.push({ t: 'code', s: s.slice(i + 1, close) })
        i = close + 1
        continue
      }
    }

    const two = s.slice(i, i + 2)
    if ((two === '**' || two === '__' || two === '~~') && !(two === '__' && WORD.test(prev))) {
      const rel = s.slice(i + 2, i + 2 + EMPHASIS_WINDOW).indexOf(two)
      const close = rel < 0 ? -1 : i + 2 + rel
      if (close > i + 2 && s[i + 2] !== ' ' && s[close - 1] !== ' ') {
        flush()
        const c = parseInline(s.slice(i + 2, close))
        out.push(two === '~~' ? { t: 's', c } : { t: 'b', c })
        i = close + 2
        continue
      }
    }

    if ((ch === '*' || ch === '_') && s[i + 1] !== ch && s[i + 1] && s[i + 1] !== ' ' && !(ch === '_' && WORD.test(prev))) {
      let close = -1
      for (let j = i + 1; j < Math.min(s.length, i + 1 + EMPHASIS_WINDOW); j++) {
        if (s[j] === '\n' && s[j + 1] === '\n') break
        if (s[j] === ch && s[j - 1] !== ' ' && s[j + 1] !== ch && !(ch === '_' && WORD.test(s[j + 1] ?? ''))) {
          close = j
          break
        }
      }
      if (close > i + 1) {
        flush()
        out.push({ t: 'i', c: parseInline(s.slice(i + 1, close)) })
        i = close + 1
        continue
      }
    }

    if (ch === '[') {
      const m = matchAt(LINK, s, i)
      if (m) {
        flush()
        out.push({ t: 'link', url: m[2], c: parseInline(m[1]) })
        i += m[0].length
        continue
      }
    }

    if (ch === 'h' && !WORD.test(prev)) {
      const m = matchAt(BARE_URL, s, i)
      if (m) {
        const url = trimUrl(m[0])
        if (url.length > 'https://'.length) {
          flush()
          out.push({ t: 'link', url, c: [{ t: 'text', s: url }] })
          i += url.length
          continue
        }
      }
    }

    if (/[a-z0-9]/i.test(ch) && !/[\p{L}\p{N}@./_-]/u.test(prev)) {
      const m = matchAt(BARE_DOMAIN, s, i)
      if (m) {
        const text = trimUrl(m[0])
        flush()
        out.push({ t: 'link', url: `https://${text}`, c: [{ t: 'text', s: text }] })
        i += text.length
        continue
      }
    }

    buf += ch
    i++
  }
  flush()
  return out
}

/** Plain-text form of inline content, for previews and accessibility. */
export function inlineText(c: Inline[]): string {
  return c.map((n) => (n.t === 'text' || n.t === 'code' ? n.s : inlineText(n.c))).join('')
}

/** One plain line for list previews: markdown markers removed, whitespace collapsed. */
export function previewText(src: string): string {
  // A preview shows one line, so only the start of a long message is worth parsing.
  const parts = parseMarkdown(src.slice(0, 600)).map((b) => {
    switch (b.t) {
      case 'h':
        return `${inlineText(b.c)} ·`
      case 'p':
      case 'quote':
        return inlineText(b.c)
      case 'ul':
      case 'ol':
        return b.items.map(inlineText).join(', ')
      case 'code':
        // A bot's mini-app: its name, never its JSON (which a cut-off preview may not even close).
        if (b.lang === MINI_APP_FENCE) return `🧩 ${/"title"\s*:\s*"([^"\\]{1,40})"/.exec(b.s)?.[1] ?? ''}`.trim()
        return b.s
      case 'timeline':
        return b.rows.map((r) => `${r.time} ${inlineText(r.c)}`).join(' ')
      case 'table':
        return [b.header, ...b.rows].map((r) => r.map(inlineText).join(' ')).join(' ')
      case 'hr':
        return ''
    }
  })
  // A table cut off by the server's preview length never parses as a table:
  // drop its leftover pipes and |---| rows rather than show them.
  return parts
    .join(' ')
    .replace(/\|\s*:?-+:?\s*(?=\||$)/gm, '|')
    // Likewise a code fence cut off before it closes.
    .replace(/`{2,}[\w-]*/g, ' ')
    .replace(/\s*\|\s*/g, ' ')
    // Markup the parser could not see because the server's preview is cut short or
    // flattened onto one line: a heading mid-line, an unclosed ** or __, a stray `.
    // A heading mid-line starts a new part: mark the break so the title does not
    // run into the text after it ("Plan · Next - Continue").
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/\s#{1,6}\s+/g, ' · ')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .replace(/(\s·)+$/, '')
    .trim()
}

/**
 * A message as plain text, laid out as it reads (paragraphs, list markers, table rows),
 * for selecting part of it in place: one Text, so a selection can run across paragraphs.
 */
export function plainText(src: string): string {
  return parseMarkdown(src)
    .map((b) => {
      switch (b.t) {
        case 'p':
        case 'h':
        case 'quote':
          return inlineText(b.c)
        case 'ul':
          return b.items.map((it) => `• ${inlineText(it)}`).join('\n')
        case 'ol':
          return b.items.map((it, i) => `${b.start + i}. ${inlineText(it)}`).join('\n')
        case 'code':
          return b.s
        case 'timeline':
          return b.rows.map((r) => `${r.time} ${inlineText(r.c)}`).join('\n')
        case 'table':
          return [b.header, ...b.rows].map((r) => r.map(inlineText).join('  |  ')).join('\n')
        case 'hr':
          return '———'
      }
    })
    .filter((s) => s !== '')
    .join('\n\n')
}

/** "Label: " at the start of a line (a space after the colon, so links and times are left alone). */
const LABEL = /(^|\n)([^\n:：]{1,40}?[:：])(?=[ \t])/g

/** Alert text with each line's "Label:" drawn dim, so the values stand out (as in the mockup). */
export function labelParts(s: string, atLineStart: boolean): { s: string; label: boolean }[] {
  const out: { s: string; label: boolean }[] = []
  let last = 0
  for (const m of s.matchAll(LABEL)) {
    const at = (m.index ?? 0) + m[1].length
    if (at === 0 && !atLineStart) continue
    if (at > last) out.push({ s: s.slice(last, at), label: false })
    out.push({ s: m[2], label: true })
    last = at + m[2].length
  }
  if (last < s.length) out.push({ s: s.slice(last), label: false })
  return out
}

/**
 * Whether a reply ends in a line of text (a paragraph, heading or list item), so the bubble's
 * time can sit at the end of that line as in Telegram. A table, code block, quote or rule
 * ends it otherwise, and the time goes on a line of its own.
 */
export function endsInText(text: string | Block[]): boolean {
  const blocks = typeof text === 'string' ? parseMarkdown(text) : text
  const last = blocks[blocks.length - 1]
  return !!last && (last.t === 'p' || last.t === 'h' || ((last.t === 'ul' || last.t === 'ol') && last.items.length > 0))
}

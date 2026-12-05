import type { GroupMessage } from './types'
import { splitMediaLines } from './mediaLines'

export type ConversationLine = {
  speaker: string
  content: string
  createdAt: string
  attachmentName?: string | null
  bot: boolean
}

const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ').trim()
const markdownLiteral = (text: string) => text.replace(/[\\`*_{}\[\]<>#!&]/g, '\\$&')
const heading = (text: string) => markdownLiteral(oneLine(text))
const chronological = (lines: ConversationLine[]) => [...lines].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
const splitMessage = (line: ConversationLine) => line.bot ? splitMediaLines(line.content) : { files: [], rest: line.content }

export function canExportMessage(message: { id: string; status: string }) {
  return !message.id.startsWith('local-') && !['pending', 'streaming', 'queued'].includes(message.status)
}

export function groupConversationLines(messages: GroupMessage[]): ConversationLine[] {
  return messages.filter((m) => canExportMessage(m) && (m.content.trim() || m.attachmentName)).map((m) => ({
    speaker: m.speakerName,
    bot: m.speakerKind === 'bot',
    content: m.content,
    attachmentName: m.attachmentName,
    createdAt: m.createdAt,
  }))
}

export function conversationTranscript(lines: ConversationLine[], attachmentLabel: string, markdown = false) {
  return chronological(lines).flatMap((line) => {
    const { files, rest } = splitMessage(line)
    const names = new Set([line.attachmentName ?? '', ...files.map((file) => file.name)].map(oneLine).filter(Boolean))
    const parts = [rest, ...[...names].map((name) => `${attachmentLabel} · ${name}`)].filter((part) => part.trim())
    const body = (markdown ? parts.map(markdownLiteral) : parts).join('\n')
    if (!body) return []
    const label = `${line.speaker} · ${line.createdAt}`
    return `${markdown ? '## ' + heading(label) : oneLine(label)}\n\n${body}`
  }).join('\n\n')
}

/** An editable starting point with excerpts spread across the loaded history. */
export function conversationNotes(lines: ConversationLine[], excerptLabel: string) {
  const seen = new Set<string>()
  const entries = chronological(lines).flatMap((line) => {
    const text = splitMessage(line).rest.replace(/\s+/g, ' ').trim()
    if (!text || seen.has(text)) return []
    seen.add(text)
    return [{ speaker: oneLine(line.speaker), text }]
  })
  const count = Math.min(entries.length, 6)
  if (!count) return ''
  const excerpts = Array.from({ length: count }, (_, index) => {
    const { speaker, text } = entries[Math.round(index * (entries.length - 1) / Math.max(1, count - 1))]
    const characters = Array.from(text)
    const excerpt = characters.length > 280 ? characters.slice(0, 280).join('') + '…' : text
    return `- ${markdownLiteral(speaker)} · ${markdownLiteral(excerpt)}`
  })
  return `${excerptLabel}\n\n${excerpts.join('\n\n')}`
}

export function conversationDocument(title: string, text: string, format: 'md' | 'txt') {
  const label = format === 'md' ? '# ' + heading(title) : oneLine(title)
  return `${label}\n\n${text.trimEnd()}\n`
}

export function conversationFilename(title: string, format: 'md' | 'txt') {
  const cleaned = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/[\uD800-\uDFFF]/gu, '').trim()
  // Up to four UTF-8 bytes per code point, leaving space for the extension.
  const stem = Array.from(cleaned).slice(0, 60).join('') || 'Tellsquad'
  return `${stem}.${format}`
}

import { clockTime, dayKey, dayLabel, grokRoutinePrompt, linkParts, pinUrgent } from '../src/format'
import { mentionHandle, mentionMatches, resolveHandle, uniqueMemberNames } from '../src/mentions'

describe('day and time helpers', () => {
  const now = new Date(2026, 10, 1, 15, 0)
  it('labels today, yesterday, weekdays and older dates', () => {
    expect(dayLabel(new Date(2026, 10, 1, 9).toISOString(), now)).toBe('Today')
    expect(dayLabel(new Date(2026, 9, 31, 23).toISOString(), now)).toBe('Yesterday')
    expect(dayLabel(new Date(2026, 9, 28).toISOString(), now)).not.toMatch(/Today|Yesterday/)
    expect(dayLabel('nope', now)).toBe('')
  })
  it('formats a local clock time and day key', () => {
    expect(clockTime(new Date(2026, 10, 1, 9, 5).toISOString())).toBe('09:05')
    expect(clockTime(null)).toBe('')
    expect(dayKey(new Date(2026, 10, 1, 1).toISOString())).toBe(dayKey(new Date(2026, 10, 1, 23).toISOString()))
  })
})

describe('mentions', () => {
  it('strips spaces and punctuation like the server does', () => {
    expect(mentionHandle('Bot 20105')).toBe('Bot20105')
    expect(mentionHandle('Ana & Bo')).toBe('AnaBo')
    expect(mentionHandle('my-bot_2')).toBe('my-bot_2')
    expect(mentionHandle('研究员 小助手')).toBe('研究员小助手')
    expect(mentionHandle('Sales🚀Bot')).toBe('SalesBot')
    expect(mentionHandle('Café·Bot')).toBe('CaféBot')
  })
  it('suggests by handle or any word, and not once fully typed', () => {
    const members = [{ name: 'Hermes' }, { name: 'OpenClaw' }, { name: 'Sales Helper' }]
    expect(mentionMatches('', members).map((m) => m.name)).toEqual(['Hermes', 'OpenClaw', 'Sales Helper'])
    expect(mentionMatches('he', members).map((m) => m.name)).toEqual(['Hermes', 'Sales Helper'])
    expect(mentionMatches('Hermes', members)).toEqual([])
  })
  it('lists name and word prefixes before matches inside a word', () => {
    const members = [{ name: 'Archer' }, { name: 'Hermes' }, { name: 'Sales Helper' }]
    expect(mentionMatches('he', members).map((m) => m.name)).toEqual(['Hermes', 'Sales Helper', 'Archer'])
  })
  it('finds bots by digits or letters anywhere in their handle', () => {
    const hermes = { name: 'Hermes-20105' }
    const other = { name: 'Hermes 20103' }
    const members = [hermes, { name: 'OpenClaw 20104' }, other]
    expect(mentionMatches('105', members)).toEqual([hermes])
    expect(mentionMatches('0105', members)).toEqual([hermes])
    expect(mentionMatches('rMe', members)).toEqual([hermes, other])
    expect(mentionMatches('99', members)).toEqual([])
    expect(resolveHandle('11', members)).toEqual([])
  })
  it('never offers a handle two members share', () => {
    const members = [{ name: 'Ana & Bo' }, { name: 'Ana-Bo' }, { name: 'Ann' }]
    expect(mentionMatches('an', members).map((m) => m.name)).toEqual(['Ann'])
  })
})

describe('uniqueMemberNames', () => {
  it('suffixes names that would make an @mention ambiguous', () => {
    expect(uniqueMemberNames(['Hermes', 'hermes', 'OpenClaw', 'Hermes!'])).toEqual(['Hermes', 'hermes 2', 'OpenClaw', 'Hermes! 3'])
  })
  it('names a blank or symbol-only bot "Bot"', () => {
    expect(uniqueMemberNames(['  ', '***'])).toEqual(['Bot', 'Bot 2'])
  })
  it('every result resolves to exactly one member', () => {
    const names = uniqueMemberNames(['Ana', 'ana', 'Ana'])
    const members = names.map((name) => ({ name }))
    for (const n of names) expect(resolveHandle(mentionHandle(n), members)).toEqual([{ name: n }])
  })
})

describe('pinUrgent', () => {
  it('puts unread urgent alerts first and keeps the rest in order', () => {
    const a = [
      { id: 1, priority: 'normal', read: false },
      { id: 2, priority: 'urgent', read: true },
      { id: 3, priority: 'urgent', read: false },
      { id: 4, priority: 'low', read: false },
    ]
    expect(pinUrgent(a).map((x) => x.id)).toEqual([3, 1, 2, 4])
    // Pinned as loaded: reading one later (or acting on it) does not move it.
    expect(pinUrgent(a.map((x) => ({ ...x, read: true })), new Set([3])).map((x) => x.id)).toEqual([3, 1, 2, 4])
    expect(pinUrgent([])).toEqual([])
  })
})

describe('grokRoutinePrompt', () => {
  const prompt = grokRoutinePrompt('https://openclawlaunch.com', 'ibk_example')

  it('tells the routine how to answer into the chat', () => {
    expect(prompt).toContain('https://openclawlaunch.com/api/v1/reply')
    expect(prompt).toContain('Bearer ibk_example')
    expect(prompt).toContain('"replyTo":"<messageId>"')
    expect(prompt).toContain('named "Phone message"')
  })

  it('names the fields the webhook really sends', () => {
    for (const field of ['"text"', '"messageId"', '"history"']) expect(prompt).toContain(field)
  })
})

describe('sendingWord', () => {
  const { sendingWord } = require('../src/format') as typeof import('../src/format')
  it('names what is uploading', () => {
    expect(sendingWord([])).toBe('Sending…')
    expect(sendingWord([null])).toBe('Sending…')
    expect(sendingWord([null, 'IMG_1.JPG'])).toBe('Sending photo…')
    expect(sendingWord(['report.pdf'])).toBe('Sending file…')
  })
})

describe('linkParts', () => {
  it('splits links out of plain text, leaving trailing punctuation as text', () => {
    expect(linkParts('EPUB: https://openclawlaunch.com/d/abc. Thanks')).toEqual([
      { text: 'EPUB: ' },
      { text: 'https://openclawlaunch.com/d/abc', url: 'https://openclawlaunch.com/d/abc' },
      { text: '. Thanks' },
    ])
    expect(linkParts('PDF：https://x.com/d/2N9L）')).toEqual([{ text: 'PDF：' }, { text: 'https://x.com/d/2N9L', url: 'https://x.com/d/2N9L' }, { text: '）' }])
    expect(linkParts('no links here')).toEqual([{ text: 'no links here' }])
    expect(linkParts('https:// alone')).toEqual([{ text: 'https:// alone' }])
  })
})

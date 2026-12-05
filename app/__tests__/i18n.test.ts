jest.mock('expo-file-system', () => ({ File: class { exists = false }, Paths: { document: '/' } }))
jest.mock('expo-updates', () => ({ isEnabled: false, reloadAsync: jest.fn() }))
import { formatDate, languageFor, pluralCategory } from '../src/i18n'

describe('languageFor', () => {
  it('maps the phone language to one the app has', () => {
    expect(languageFor('zh-Hant-TW')).toBe('zh-Hans')
    expect(languageFor('zh_TW')).toBe('zh-Hans')
    expect(languageFor('zh-HK')).toBe('zh-Hans')
    expect(languageFor('zh-Hans-CN')).toBe('zh-Hans')
    expect(languageFor('zh')).toBe('zh-Hans')
    expect(languageFor('pt-BR')).toBe('pt')
    expect(languageFor('ar-EG')).toBe('ar')
    expect(languageFor('ja-JP')).toBe('en')
    expect(languageFor(null)).toBe('en')
  })
})

describe('pluralCategory', () => {
  it('follows each language', () => {
    expect([1, 2, 5, 21, 22, 25, 11, 12].map((n) => pluralCategory('ru', n))).toEqual(['one', 'few', 'many', 'one', 'few', 'many', 'many', 'many'])
    expect([0, 1, 2, 3, 11, 100, 102].map((n) => pluralCategory('ar', n))).toEqual(['zero', 'one', 'two', 'few', 'many', 'other', 'other'])
    expect([0, 1, 2].map((n) => pluralCategory('fr', n))).toEqual(['one', 'one', 'other'])
    expect([0, 1, 2].map((n) => pluralCategory('en', n))).toEqual(['other', 'one', 'other'])
    expect(pluralCategory('zh-Hans', 1)).toBe('other')
  })
})

describe('formatDate', () => {
  const fri = new Date(2026, 10, 6) // a Friday
  it('writes Chinese dates by hand', () => {
    expect(formatDate(fri, { weekday: 'short' }, 'zh-Hans')).toBe('周五')
    expect(formatDate(fri, { weekday: 'long' }, 'zh-Hans')).toBe('星期五')
    expect(formatDate(fri, { day: 'numeric', month: 'short' }, 'zh-Hans')).toBe('11月6日')
    expect(formatDate(fri, { day: 'numeric', month: 'long', year: 'numeric' }, 'zh-Hans')).toBe('2026年11月6日')
  })
})

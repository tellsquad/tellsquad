import { inlineText, parseInline, parseMarkdown, previewText, plainText, joinLines, readingBlocks } from '../src/markdownParse'

describe('parseInline', () => {
  it('keeps plain text as one node', () => {
    expect(parseInline('hello world')).toEqual([{ t: 'text', s: 'hello world' }])
  })

  it('parses bold, italic, strike and code', () => {
    expect(parseInline('a **b** *c* ~~d~~ `e`')).toEqual([
      { t: 'text', s: 'a ' },
      { t: 'b', c: [{ t: 'text', s: 'b' }] },
      { t: 'text', s: ' ' },
      { t: 'i', c: [{ t: 'text', s: 'c' }] },
      { t: 'text', s: ' ' },
      { t: 's', c: [{ t: 'text', s: 'd' }] },
      { t: 'text', s: ' ' },
      { t: 'code', s: 'e' },
    ])
  })

  it('does not treat snake_case or lone asterisks as emphasis', () => {
    expect(inlineText(parseInline('use my_var_name and 2 * 3 * 4'))).toBe('use my_var_name and 2 * 3 * 4')
    expect(parseInline('use my_var_name')).toEqual([{ t: 'text', s: 'use my_var_name' }])
  })

  it('leaves markers inside code alone', () => {
    expect(parseInline('`**not bold**`')).toEqual([{ t: 'code', s: '**not bold**' }])
  })

  it('parses markdown links and bare URLs, trimming sentence punctuation', () => {
    expect(parseInline('see [docs](https://example.com/a) now')).toEqual([
      { t: 'text', s: 'see ' },
      { t: 'link', url: 'https://example.com/a', c: [{ t: 'text', s: 'docs' }] },
      { t: 'text', s: ' now' },
    ])
    expect(parseInline('go to https://example.com/x.')).toEqual([
      { t: 'text', s: 'go to ' },
      { t: 'link', url: 'https://example.com/x', c: [{ t: 'text', s: 'https://example.com/x' }] },
      { t: 'text', s: '.' },
    ])
    expect(parseInline('(https://example.com/x)')[1]).toEqual({ t: 'link', url: 'https://example.com/x', c: [{ t: 'text', s: 'https://example.com/x' }] })
  })

  it('never links non-http schemes', () => {
    expect(parseInline('[x](javascript:alert(1))').some((n) => n.t === 'link')).toBe(false)
  })

  it('honours backslash escapes', () => {
    expect(parseInline('\\*literal\\*')).toEqual([{ t: 'text', s: '*literal*' }])
  })

  it('leaves an unclosed marker as text', () => {
    expect(inlineText(parseInline('**open and `tick'))).toBe('**open and `tick')
  })
})

describe('readingBlocks', () => {
  it('groups older numbered headings with explanations, keeping links, citations and source blocks intact', () => {
    const detail = '带上[电子票](https://example.org) [1]'
    const src = '出发前的准备：\n\n① 车票\n\n' + detail + '\n\n② 证件\n\n带上护照。\n\n到站之后：\n\n换乘。'
    const parsed = parseMarkdown(src)
    expect(readingBlocks(parsed)).toEqual([
      { t: 'h', level: 3, c: parseInline('出发前的准备：') },
      { t: 'ol', start: 1, circled: true, items: [
        [{ t: 'b', c: parseInline('车票') }, { t: 'text', s: '\n' }, ...parseInline(detail)],
        [{ t: 'b', c: parseInline('证件') }, { t: 'text', s: '\n' }, ...parseInline('带上护照。')],
      ] },
      { t: 'h', level: 3, c: parseInline('到站之后：') },
      { t: 'p', c: parseInline('换乘。') },
    ])
    expect(parsed).toEqual(parseMarkdown(src))
    expect(plainText(src)).toContain('① 车票')
  })

  it('recognizes a list with single newlines without attaching a closing paragraph', () => {
    const blocks = readingBlocks(parseMarkdown('物品清单：\n① 水\n② 地图\n\n记得查看天气。'))
    expect(blocks.map(b => b.t)).toEqual(['h', 'ol', 'p'])
    expect(blocks[1]).toMatchObject({ circled: true, items: [[{ t: 'b' }], [{ t: 'b' }]] })
  })

  it.each(['参见①。\n① 说明\n另起一行', '① 甲\n\n③ 丙', '~~~\n① 甲\n② 乙\n~~~', '> ① 甲\n> ② 乙', '① [链接](https://example.org)\n② 乙', '## Heading\n\n1. one\n2. two'])('keeps other structures intact: %s', src => {
    const parsed = parseMarkdown(src)
    expect(readingBlocks(parsed)).toEqual(parsed)
  })
})

describe('parseMarkdown', () => {
  it('splits paragraphs on blank lines and keeps single line breaks', () => {
    expect(parseMarkdown('one\ntwo\n\nthree')).toEqual([
      { t: 'p', c: [{ t: 'text', s: 'one\ntwo' }] },
      { t: 'p', c: [{ t: 'text', s: 'three' }] },
    ])
  })

  it('parses headings, rules and quotes', () => {
    const b = parseMarkdown('# Title\n---\n> quoted\n> more')
    expect(b[0]).toEqual({ t: 'h', level: 1, c: [{ t: 'text', s: 'Title' }] })
    expect(b[1]).toEqual({ t: 'hr' })
    expect(b[2]).toEqual({ t: 'quote', c: [{ t: 'text', s: 'quoted\nmore' }] })
  })

  it('parses bullet and numbered lists with continuation lines', () => {
    const b = parseMarkdown('- apple\n- **banana**\n  ripe\n\n3. three\n4. four')
    expect(b[0]).toEqual({
      t: 'ul',
      items: [[{ t: 'text', s: 'apple' }], [{ t: 'b', c: [{ t: 'text', s: 'banana' }] }, { t: 'text', s: '\nripe' }]],
    })
    expect(b[1]).toEqual({ t: 'ol', start: 3, items: [[{ t: 'text', s: 'three' }], [{ t: 'text', s: 'four' }]] })
  })

  it('flattens a nested list into its parent', () => {
    const b = parseMarkdown('- a\n  - b\n- c')
    expect(b).toHaveLength(1)
    expect(b[0].t === 'ul' && b[0].items.map(inlineText)).toEqual(['a', 'b', 'c'])
  })

  it('parses fenced code verbatim, including an unclosed fence', () => {
    expect(parseMarkdown('```js\nconst a = **1**\n```\nafter')).toEqual([
      { t: 'code', lang: 'js', s: 'const a = **1**' },
      { t: 'p', c: [{ t: 'text', s: 'after' }] },
    ])
    expect(parseMarkdown('```\nunclosed')).toEqual([{ t: 'code', lang: '', s: 'unclosed' }])
  })

  it('parses a pipe table', () => {
    const b = parseMarkdown('| Fruit | Qty |\n|---|:--:|\n| apple | 2 |\n| pear | 3 |')
    expect(b).toHaveLength(1)
    const t = b[0]
    expect(t.t).toBe('table')
    if (t.t !== 'table') return
    expect(t.header.map(inlineText)).toEqual(['Fruit', 'Qty'])
    expect(t.rows.map((r) => r.map(inlineText))).toEqual([
      ['apple', '2'],
      ['pear', '3'],
    ])
  })

  it('treats a pipe line without a separator as a paragraph', () => {
    expect(parseMarkdown('| not a table')).toEqual([{ t: 'p', c: [{ t: 'text', s: '| not a table' }] }])
  })

  it('handles CRLF and an empty string', () => {
    expect(parseMarkdown('')).toEqual([])
    expect(parseMarkdown('a\r\nb')).toEqual([{ t: 'p', c: [{ t: 'text', s: 'a\nb' }] }])
  })

  it('always terminates on odd input', () => {
    const odd = ['#', '-', '>', '```', '|', '***', '1.', '#hashtag', '- ', '* * *', '|a|\n|-|']
    for (const s of odd) expect(Array.isArray(parseMarkdown(s))).toBe(true)
  })
})

describe('previewText', () => {
  it('flattens markdown to one plain line', () => {
    expect(previewText('# Hi\n\n- **apple**\n- pear\n\n```\ncode\n```')).toBe('Hi · apple, pear code')
    expect(previewText('see [docs](https://x.io)')).toBe('see docs')
    expect(previewText('')).toBe('')
    expect(previewText('## Plan')).toBe('Plan')
    expect(previewText('## Plan\n\n## Next\n\n- Continue')).toBe('Plan · Next · Continue')
    // The server's preview is one flattened line cut at a length: leftovers are dropped.
    expect(previewText('Here is your plan ## The Itinerary **Day 1 in Gion')).toBe('Here is your plan · The Itinerary Day 1 in Gion')
  })

  it('leaves no table pipes behind, even for a table cut off mid-row', () => {
    expect(previewText('| Fruit | Color |\n|---|---|\n| Apple | Red |')).toBe('Fruit Color Apple Red')
    expect(previewText('Bold: Cherry\n\n| Fruit | Color |\n|---|:-')).toBe('Bold: Cherry Fruit Color')
    expect(previewText('Here:\n\n```js\nconst a')).toBe('Here: const a')
  })
})

describe('review fixes', () => {
  const time = (f: () => void) => {
    const t = Date.now()
    f()
    return Date.now() - t
  }
  // Generous limits: these guard against quadratic blowups (13 s before the fix), not micro-timing.
  it('stays fast on hostile input', () => {
    expect(time(() => parseInline('https://x.io/' + ')'.repeat(20000)))).toBeLessThan(3000)
    expect(time(() => parseMarkdown('```' + ' '.repeat(20000) + '!'))).toBeLessThan(3000)
    expect(time(() => parseMarkdown('*a '.repeat(6000)))).toBeLessThan(3000)
    expect(time(() => parseMarkdown('['.repeat(19000)))).toBeLessThan(3000)
    expect(time(() => parseMarkdown('| --- '.repeat(3000)))).toBeLessThan(3000)
  })
  it('keeps balanced parentheses in link destinations', () => {
    const n = parseInline('[Wiki](https://en.wikipedia.org/wiki/Function_(mathematics))')
    expect(n).toEqual([{ t: 'link', url: 'https://en.wikipedia.org/wiki/Function_(mathematics)', c: [{ t: 'text', s: 'Wiki' }] }])
    expect(parseInline('https://en.wikipedia.org/wiki/Function_(mathematics)')[0]).toMatchObject({ url: 'https://en.wikipedia.org/wiki/Function_(mathematics)' })
  })
  it('keeps a trailing # that is part of the heading text', () => {
    expect(parseMarkdown('# C#')).toEqual([{ t: 'h', level: 1, c: [{ t: 'text', s: 'C#' }] }])
    expect(parseMarkdown('## Title ##')).toEqual([{ t: 'h', level: 2, c: [{ t: 'text', s: 'Title' }] }])
  })
  it('only closes a fence on a marker-only line', () => {
    expect(parseMarkdown('```\na\n```not a closer\nb\n```')).toEqual([{ t: 'code', lang: '', s: 'a\n```not a closer\nb' }])
  })
  it('renders very long text as one plain paragraph', () => {
    const long = '**x** '.repeat(5000)
    expect(parseMarkdown(long)).toEqual([{ t: 'p', c: [{ t: 'text', s: long }] }])
  })
})

describe('joinLines', () => {
  it('joins a line wrapped mid-sentence', () => {
    expect(joinLines(['for the first night (toiletries, chargers, bedding, cleaning supplies, snacks),', 'and photograph valuables'])).toBe(
      'for the first night (toiletries, chargers, bedding, cleaning supplies, snacks), and photograph valuables',
    )
  })
  it('keeps deliberate line breaks', () => {
    expect(joinLines(['Name: Ann', 'City: Oslo'])).toBe('Name: Ann\nCity: Oslo')
    expect(joinLines(['Done.', 'next step'])).toBe('Done.\nnext step')
    expect(joinLines(['roses are red', 'Violets are blue'])).toBe('roses are red\nViolets are blue')
    expect(joinLines(['apples', 'bananas', 'pears'])).toBe('apples\nbananas\npears')
  })
})

describe('links without https://', () => {
  const links = (s: string) => parseInline(s).filter((n) => n.t === 'link').map((n) => (n as { url: string }).url)
  it('links a domain with a path, or www.', () => {
    expect(links('see planetary.org/space-missions/apollo, then')).toEqual(['https://planetary.org/space-missions/apollo'])
    expect(links('go to www.nasa.gov.')).toEqual(['https://www.nasa.gov'])
    expect(links('www.example.technology/docs')).toEqual(['https://www.example.technology/docs'])
    expect(links('www.example.com:8080/path and example.org:3000/x')).toEqual(['https://www.example.com:8080/path', 'https://example.org:3000/x'])
    expect(links('www.example.com_user')).toEqual([])
    expect(links('the cnsa.gov.cn English release and bbc.co.uk.')).toEqual(['https://cnsa.gov.cn', 'https://bbc.co.uk'])
    expect(links('files foo.gov.cn.json and bbc.co.uk.evil')).toEqual([])
    expect(links('read example.co.nz/news today')).toEqual(['https://example.co.nz/news'])
  })
  it('leaves file names, emails and bare domains alone', () => {
    expect(links('open notes.txt and src/app.py')).toEqual([])
    expect(links('mail me@example.com/x or example.com')).toEqual([])
  })
})

describe('timestamped event lists', () => {
  it('separates a run from prose and retains inline formatting, previews and selection text', () => {
    const text = 'Complete\n09:41:10 Opened **Billing**\n09:42:00 Read [details](https://example.com)\nDone'
    const blocks = parseMarkdown(text)
    expect(blocks.map((b) => b.t)).toEqual(['p', 'timeline', 'p'])
    expect(plainText(text)).toContain('09:41:10 Opened Billing\n09:42:00 Read details')
    expect(previewText(text)).toContain('09:42:00 Read details')
    expect(JSON.stringify(blocks)).toContain('https://example.com')
  })
  it('leaves isolated times, invalid times and fenced logs alone', () => {
    expect(parseMarkdown('12:30 Meet here\n25:70 Impossible')[0].t).toBe('p')
    expect(parseMarkdown('```text\n12:30 One\n12:31 Two\n```')[0].t).toBe('code')
  })
})

describe('previewText: mini-apps', () => {
  it('names a mini-app instead of showing its JSON', () => {
    expect(previewText('Built it.\n\n```tellsquad-miniapp\n{"id":"baby","title":"Baby","blocks":[]}\n```')).toBe('Built it. 🧩 Baby')
  })
  it('still names one cut off before its fence closes', () => {
    expect(previewText('```tellsquad-miniapp\n{"id":"x","title":"Gym log","blocks":[{"type":')).toBe('🧩 Gym log')
  })
})

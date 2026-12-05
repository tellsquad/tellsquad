/** Pull a bot's `MEDIA:/path` lines out of its text (not those inside a ``` code block). */
export type MediaFile = { value: string; name: string }

export function splitMediaLines(text: string): { files: MediaFile[]; rest: string } {
  if (!text.includes('MEDIA:')) return { files: [], rest: text }
  const files: MediaFile[] = []
  const kept: string[] = []
  let fence: string | null = null
  for (const line of text.split('\n')) {
    const wasFenced = fence !== null
    fence = nextFence(fence, line)
    const m = wasFenced || fence !== null ? null : /^\s*MEDIA:(\S+)\s*$/.exec(line)
    if (m) files.push({ value: m[1], name: fileName(m[1]) })
    else kept.push(line)
  }
  if (!files.length) return { files, rest: text }
  return { files, rest: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim() }
}

/**
 * Code-fence state after `line`: the opening run (e.g. four backticks) while inside a
 * block, else null. As in CommonMark, only the same character, at least as long, closes it.
 */
export function nextFence(open: string | null, line: string): string | null {
  const t = line.trim()
  if (open === null) {
    const m = /^(`{3,}|~{3,})/.exec(t)
    return m ? m[1] : null
  }
  const m = /^(`{3,}|~{3,})$/.exec(t)
  return m && m[1][0] === open[0] && m[1].length >= open.length ? null : open
}

/**
 * The file's name, for a path or an https URL (query string dropped). A
 * `#name` fragment names it outright: the server adds one to pictures the bot's
 * gateway serves from a URL that ends in /full.
 */
function fileName(value: string): string {
  const hash = value.indexOf('#')
  if (hash !== -1 && hash < value.length - 1) {
    try {
      return decodeURIComponent(value.slice(hash + 1))
    } catch {
      return value.slice(hash + 1)
    }
  }
  const path = value.split(/[?#]/)[0]
  let last = path.split('/').pop() || ''
  try {
    last = decodeURIComponent(last)
  } catch {
    // keep it as written
  }
  return last || 'file'
}

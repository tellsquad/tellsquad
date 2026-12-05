// Desktop (Tellsquad for Mac): the shell keeps secrets in a file only that Mac user can read
// (encrypted with a Mac keychain key only in a build signed with a Developer ID; see the
// desktop README) and exposes them as `botInboxDesktop.secret`. Outside the shell (a plain
// browser tab during development) nothing is kept past the page, so a token never
// lands in a browser's storage.
interface DesktopSecrets {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}

const shell = (): DesktopSecrets | null =>
  (globalThis as { botInboxDesktop?: { secret?: DesktopSecrets } }).botInboxDesktop?.secret ?? null

const memory = new Map<string, string>()

export async function getItemAsync(key: string): Promise<string | null> {
  const s = shell()
  return s ? s.get(key) : (memory.get(key) ?? null)
}

export async function setItemAsync(key: string, value: string): Promise<void> {
  const s = shell()
  if (s) await s.set(key, value)
  else memory.set(key, value)
}

export async function deleteItemAsync(key: string): Promise<void> {
  const s = shell()
  if (s) await s.delete(key)
  else memory.delete(key)
}

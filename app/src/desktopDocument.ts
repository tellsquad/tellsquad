import { isOwnUrl } from './api'
import { API_BASE_URL } from './config'

type Bridge = {
  openDocument: (authorization: string, identity: string, name: string, source?: Uint8Array | string) => Promise<'opened' | 'missing' | 'unsupported' | 'browser'>
}

const pending = new Map<string, Promise<boolean>>()
const MAX_BYTES = 64 * 1024 * 1024

const desktopBridge = () => (globalThis as { botInboxDesktop?: Bridge }).botInboxDesktop

export const hasDesktopDocumentOpener = () => typeof desktopBridge()?.openDocument === 'function'

/** The renderer fetches with its normal origin permissions. The Mac shell owns the local copy. */
export function openDesktopDocument(url: string, name: string, message: string | undefined, headers?: Record<string, string>, downloadUrl?: () => Promise<string>): Promise<boolean> | undefined {
  const bridge = desktopBridge()
  if (!bridge?.openDocument || !url.startsWith('https://')) return
  const authorization = headers?.Authorization
  if (!authorization) return
  const stable = new URL(url)
  if (isOwnUrl(API_BASE_URL, url) && /^\/api\/mobile\/(?:alert-files\/|groups\/[^/]+\/attachments\/)/.test(stable.pathname)) {
    stable.searchParams.delete('exp')
    stable.searchParams.delete('sig')
  }
  const identity = JSON.stringify([message ?? '', stable.href])
  const request = JSON.stringify([identity, name, authorization])
  const previous = pending.get(request)
  if (previous) return previous
  const opening = (async () => {
    const status = await bridge.openDocument(authorization, identity, name)
    if (status !== 'missing') return status === 'opened'
    const own = isOwnUrl(API_BASE_URL, url)
    if (own) {
      const source = downloadUrl ? await downloadUrl() : url
      const streamed = await bridge.openDocument(authorization, identity, name, source)
      if (streamed === 'opened') return true
      if (streamed === 'browser') return false
    }
    // Other hosts and attachment routes use the renderer's normal network permissions.
    // When that request fails, the original browser opener can still use its own session.
    let bytes: Uint8Array | null = null
    try {
      const response = await fetch(url, { headers: own ? headers : undefined, credentials: 'omit' })
      if (response.ok && response.body) bytes = await readDocument(response.body)
    } catch { /* Fall back to opening in the browser. */ }
    if (!bytes) {
      // A sign-out during the request must stop both the local open and the browser fallback.
      return await bridge.openDocument(authorization, identity, name) === 'opened'
    }
    return await bridge.openDocument(authorization, identity, name, bytes) === 'opened'
  })().finally(() => pending.delete(request))
  pending.set(request, opening)
  return opening
}

async function readDocument(body: ReadableStream<Uint8Array>): Promise<Uint8Array | null> {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BYTES) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

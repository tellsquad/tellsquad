import { downloadBlobUrl } from './desktopDownload'
import { isOwnUrl } from './api'
import { API_BASE_URL } from './config'
import { t } from './i18n'
import { imageFileName, type ImageSrc } from './imageActions'

async function originalBlob(source: ImageSrc): Promise<Blob> {
  const response = await fetch(source.uri, {
    headers: isOwnUrl(API_BASE_URL, source.uri) ? source.headers : undefined,
    credentials: 'omit',
  })
  if (!response.ok) throw new Error(t('image.fetchFailed'))
  return response.blob()
}

async function clipboardPng(source: ImageSrc): Promise<Blob> {
  const original = await originalBlob(source)
  if (original.type === 'image/png') return original
  const bitmap = await createImageBitmap(original)
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const context = canvas.getContext('2d')
    if (!context) throw new Error(t('image.fetchFailed'))
    context.drawImage(bitmap, 0, 0)
    return await canvas.convertToBlob({ type: 'image/png' })
  } finally {
    bitmap.close()
  }
}

/** Start the clipboard write within the click, even when the full picture is still downloading. */
export function copyDesktopImage(source: ImageSrc): Promise<void> {
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': clipboardPng(source) })])
}

export async function downloadDesktopImage(source: ImageSrc, name: string): Promise<void> {
  const original = await originalBlob(source)
  downloadBlobUrl(URL.createObjectURL(original), imageFileName(name, original.type))
}

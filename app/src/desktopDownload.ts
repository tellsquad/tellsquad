/** Starts a named download and releases its temporary blob URL after Chromium picks it up. */
export function downloadBlobUrl(url: string, name: string): void {
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
  } finally {
    // Chromium starts reading the download after the click returns.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
}

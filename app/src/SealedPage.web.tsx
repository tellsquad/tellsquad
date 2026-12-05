import { createElement } from 'react'

/**
 * The Mac app (react-native-web in Electron): the page runs in an iframe sandboxed to scripts
 * only. Without allow-same-origin its origin is opaque, so it cannot read the app's storage,
 * the token the preload holds, or the window around it; without allow-top-navigation,
 * allow-popups and allow-forms it cannot leave the frame or post anywhere as the app.
 */
export const sealedPageAvailable = true

export function SealedPage({ html }: { html: string }) {
  return createElement('iframe', {
    srcDoc: html,
    sandbox: 'allow-scripts allow-pointer-lock',
    referrerPolicy: 'no-referrer',
    title: 'page',
    style: { flex: 1, width: '100%', height: '100%', border: 'none', backgroundColor: '#ffffff' },
  })
}

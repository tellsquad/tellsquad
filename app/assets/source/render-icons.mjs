// Draws the app icon files from SVG with Chromium. Run from this folder:
//   mkdir -p out && PW=$(npm root -g)/playwright node render-icons.mjs
// then copy out/*.png into ../ (assets/). Needs the global playwright package.
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PW)
import fs from 'fs'

// "Chorus, wide bubble", picked 2026-11-30: two cream voices listen while a lavender bubble
// speaks -- people and bots in one conversation. Earlier logo (2026-11-06) was a bot bubble
// in front of a second bubble on a blue gradient. The three shapes never overlap, so the
// one-colour versions (Android themed icon, notification icon) need no masks or gaps.
const BG = '#1c1235', CREAM = '#fdf6df', LAVENDER = '#9f8efc'
const pills = (c) => `<rect x="13" y="36" width="15" height="34" rx="7.5" fill="${c}"/><rect x="32.5" y="22" width="15" height="48" rx="7.5" fill="${c}"/>`
const bubble = (c) => `<path d="M66 38h6a13 13 0 0 1 13 13v6a13 13 0 0 1-13 13H66.5L57.5 79.5Q55.6 81 56 78.6L57.6 68.2A13 13 0 0 1 53 57v-6a13 13 0 0 1 13-13z" fill="${c}"/>`
const gradient = ''
const bg = `<rect x="-200" y="-200" width="500" height="500" fill="${BG}"/>`
const colourFg = pills(CREAM) + bubble(LAVENDER)
const monoFg = (c) => pills(c) + bubble(c)

// viewBox per asset. Adaptive layers are 108dp with a 66dp safe circle, so the
// 100-unit drawing gets 100/162 of the canvas there; the full icon fills its tile.
const full = '0 0 100 100', adaptive = '-25 -24 148 148', notif = '6 6 88 88'
const assets = [
  ['icon.png', 1024, full, gradient + bg + colourFg],
  ['adaptive-icon.png', 1024, adaptive, colourFg],
  ['adaptive-background.png', 1024, full, gradient + bg],
  ['adaptive-monochrome.png', 1024, adaptive, monoFg('#000')],
  ['notification-icon.png', 96, notif, monoFg('#fff')],
  // Startup screen (layout from 2026-11-14): the icon tile with rounded corners on a clear background;
  // app.config.ts puts it on white, or black in dark mode, to match the first screen.
  ['splash-icon.png', 1024, full, `<defs><clipPath id="r"><rect width="100" height="100" rx="23"/></clipPath></defs><g clip-path="url(#r)">${gradient}${bg}${colourFg}</g>`],
]
const browser = await chromium.launch()
const page = await browser.newPage()
for (const [name, size, vb, body] of assets) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<html><body style="margin:0;background:transparent"><svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${vb}">${body}</svg></body></html>`)
  await page.screenshot({ path: `out/${name}`, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
}
await browser.close()
console.log(fs.readdirSync('out').join(' '))

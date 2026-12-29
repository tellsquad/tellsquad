# Tellsquad desktop (formerly Bot Inbox)

Renamed 2026-11-22: bundle id `com.tellsquad.desktop` (was `com.openclawlaunch.botinbox.desktop`), link scheme `tellsquad://` (was `botinbox://`). The last Bot Inbox release (0.5.28) installs Tellsquad.app in its own place, and Tellsquad copies the old `Bot Inbox` data folder on its first start, so nobody is signed out. Tellsquad releases go to `tellsquad-mac.json`; `mac.json` stays the old app's.

The phone app's screens in a desktop window. Nothing here is a second app: the window shows the
web export of `../app` (same screens, same API), and `main.js` is the shell around it.

## What the shell does

- Serves the exported screens from `app://bot-inbox/`.
- Sign-in: the "Sign in" button opens `<apiOrigin>/mobile/connect` (openclawlaunch.com by
  default; `apiOrigin` in `package.json`) in the person's own
  browser, exactly like the phone app. The page ends on a `tellsquad://auth?...` link, which
  macOS hands to this app (`open-url`), and the app's `/auth` screen finishes the sign-in.
- Keeps the sign-in token in `~/Library/Application Support/Tellsquad/secrets.json`, a file only
  that Mac user can read. A build signed with a Developer ID that also sets
  `"botInboxKeychain": true` (see Signing) encrypts it with a key held in the Mac keychain.
- Adds the cross-site headers the API does not send, for the `apiOrigin` server only.
- Opens every link in the real browser. The window itself never leaves `app://bot-inbox/`.
- Mac notifications and the Dock number: there is no push service on a Mac, so while the app
  is open it checks the chat and group lists every 20 seconds (`../app/src/desktopNotify.ts`).
  It counts unmuted conversations with unread alerts or completed replies, plus unread groups.
  Reading a reply clears its count immediately. A closed app shows nothing.

## Windows updates

Starting with Windows 0.7.72, the official per-user x64 NSIS installation checks
`tellsquadWindows` at startup and every 30 minutes. It stages the installer in the
app data folder, verifies its size and SHA-256, and checks the hash again before
running it on exit. Restart opens the app again. Older copies need a one-time
installer upgrade. Unpacked builds and test profiles never install updates.

For Windows releases keep the one-click per-user target, package name
`bot-inbox-desktop`, and `Tellsquad.exe` executable name. Publish the versioned
installer before switching `tellsquad-windows.json`. Each release needs a higher
three-part desktop version. Run `node --test updater.test.js` in this folder to
exercise the updater with a mock installer.

## Build

```bash
cd app && npm ci
cd ../desktop && npm ci
npm run dist            # exports the screens to ./web, then builds release/Tellsquad-<version>.dmg (Intel)
npm run build:web && BOT_INBOX_USER_DATA=$HOME/.tellsquad-dev npm start   # run from source, own data folder
```

Keep `version` in `package.json` in step with `../app/app.config.ts`.

## Signing

The build is signed ad hoc (`"identity": "-"`) because this Mac holds no Developer ID
certificate. Consequences:

- On another Mac the first open is blocked by Gatekeeper. Open it once from System Settings,
  Privacy & Security, "Open Anyway" (macOS 15 and later), or right-click the app and choose Open
  (macOS 14 and earlier).
- The keychain is not used at all. An ad hoc signature changes with every build, and macOS then
  stops the app on a password prompt before it may read its own keychain entry; the window
  froze behind that prompt in testing on 2026-11-14. So `main.js` stores the token in the
  private file above and starts the browser engine with `use-mock-keychain`.

With a "Developer ID Application" certificate plus notarization both go away: set `identity` to
the certificate name, `hardenedRuntime` to true, add the `notarize` options, and add
`"botInboxKeychain": true` at the top level of `package.json` to turn the keychain on. A person
moving from an ad hoc build to a signed one signs in once more.

## Testing

`BOT_INBOX_USER_DATA=/some/folder` moves the app's data folder, so a test never touches a real
sign-in. After any test, `security find-generic-password -s "Tellsquad Safe Storage"` must find
nothing on an ad hoc build: an entry there means something reached the keychain.

## Not there yet

- The sign-in page calls the device an iPhone: the server knows only `ios` and `android`.
- Updates: an installed official build downloads a new version itself and applies it on quit;
  a build for another server never updates itself.
- Run from source (`BOT_INBOX_USER_DATA=... npm start`), the app does not register the
  `tellsquad://` link, so a browser sign-in finishes only in a packaged build.
- Sharing from other apps, saving a file into a chosen folder and voice input are phone features
  and are untested here.

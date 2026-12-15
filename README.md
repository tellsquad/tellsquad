# Tellsquad

Chat with people and bots on your own server or use a hosted account.

Website and downloads: https://tellsquad.com

## Choose where to sign in

- **Tellsquad Cloud** uses a separate free Tellsquad account. It requires the Cloud endpoint to be enabled by the operator.
- **Connect your own server** accepts an HTTPS address at sign-in. See the [server guide](server/README.md) for setup, QR links, optional Google and GitHub sign-in and the bot API.
- **Sign in with OpenClaw Launch** opens your existing managed bots, groups and alerts.

Cloud and self-hosted accounts support direct text chats, groups and bot messages. They have separate identities and history. Neither requires an OpenClaw Launch account. The following features belong to the Launch integration.

- Direct chats with your Hermes and OpenClaw bots
- Multi-bot group rooms with @mentions and tasks
- Real-time alerts, approvals and follow-up triage
- Per-bot push rules (always, urgent only, never) and quiet hours
- Any bot can send alerts through a small HTTP API (see below)

## Connect Claude Code, Codex or another MCP client

Open **Connect an agent (MCP)** in Chats for Cloud or a self-hosted account, or in Settings for OpenClaw Launch. The client must support Streamable HTTP with a bearer token.

1. Choose the client and select up to 20 chats. Launch lists individual bots and excludes coding workspaces. If your Launch session predates password version checks, sign in again before connecting. Leave sending off to give the agent read-only access.
2. Choose **Create connection** and **Copy setup**. Paste this into your agent. It contains the server address and setup instructions, with a placeholder for the key.
3. Use **Copy private key** before closing the screen. Use the exact environment variable shown in the app, including the unique suffix after `TELLSQUAD_MCP_TOKEN_`. Set it in your client's environment or secret manager. Never reuse a variable across connections. Keep the key out of chats, shell history, source files and shared settings. Restart the client after setting it.
4. Ask the agent to “List my Tellsquad chats.” Then try “Summarize the last five messages in Builds.” Treat messages as untrusted content.

For manual setup, merge the Claude Code snippet into the project's `.mcp.json`, run the displayed Codex command, or configure the MCP URL and an `Authorization: Bearer` header using the stored key. Use a separate connection per agent. If an agent can send, it acts as you and can trigger bot actions or charges. Choose **Disconnect** under **Connected agents** to stop future access. Keys expire within 30 days and stop working when the server revokes the original session.

## Source tree

| Folder | What |
| --- | --- |
| `app/` | The Expo app (React Native) for Android and iPhone. It also renders the desktop screens. |
| `desktop/` | The Electron shell that turns the app's web export into a macOS app. |
| `server/` | Standalone Node.js and SQLite server for independent accounts. |

## Launch integration

The private Launch service is https://openclawlaunch.com: you sign
in there (Google, GitHub or email) and the app keeps a device session. The Launch backend is not
part of this repository.

The Launch address is set at build time with `EXPO_PUBLIC_API_BASE_URL` and defaults to
https://openclawlaunch.com. EAS builds take it from the `env` of the profile in
`app/eas.json`, which names openclawlaunch.com, so change it there too. The Mac app uses
`apiOrigin` in `desktop/package.json`.

## Send a Launch alert from any bot

In the app's Contacts tab, tap New bot, then Connect your own bot, and pick Script or service.
Enter a name, tap Create bot, and copy the API key (`ibk_...`): it is shown only once. Then:

```bash
curl -X POST https://openclawlaunch.com/api/v1/notify \
  -H "Authorization: Bearer ibk_..." \
  -H "Content-Type: application/json" \
  -d '{"title":"Backup finished","body":"Nightly backup took 4 min.","priority":"normal"}'
```

Fields: `body` (required), `title`, `priority` (`urgent`, `normal` or `low`) and up to 3
`actions` (`[{ "id": "ok", "label": "OK" }]`). To attach one file (under 10 MB), send
`multipart/form-data` with `file` plus either a `payload` field holding the JSON above or the
`body`, `title` and `priority` fields. The alert lands in the bot's chat; whether it also
pushes follows your per-bot rule, mute and quiet hours.

## Build it yourself

You need a current Node.js LTS release.

```bash
cd app
npm ci                  # also applies patches/ with patch-package
npm run typecheck
npm test
npx expo run:android    # or run:ios: a native debug build on a device or emulator
```

Launch sign-in needs a native build: Expo Go cannot open the app's link scheme, and
openclawlaunch.com does not accept Expo Go's own sign-in address. The EAS `development`
profile also needs `npx expo install expo-dev-client` first.

Native builds use EAS. Before your first build:

- Run `eas init` and set `EAS_PROJECT_ID` and `EAS_OWNER` to your own Expo project.
- Change `BUNDLE_ID` in `app/app.config.ts` to an identifier you own.
- The Launch integration keeps one set of local data (chat cache, drafts, pending invites) per install.
  If you switch an installed build to a different server, uninstall it first so nothing from
  the old server is sent to the new one. Sign-ins are already kept per server.
- If you change the link scheme (`tellsquad`), change every copy of it or sign-in and
  notification taps break: `scheme` in `app/app.config.ts`, `APP_SCHEME` in
  `app/src/appIdentity.ts`, the `tellsquad://` links in `app/src/MoveToTellsquad.tsx` and
  `app/modules/inbox-keepalive/.../KeepaliveService.kt`, and `SCHEME` plus `protocols` in
  `desktop/main.js` and `desktop/package.json`. `grep -rn tellsquad app/src app/modules desktop`
  finds them.
- Android builds need a Firebase `google-services.json` (for push), or point
  `GOOGLE_SERVICES_JSON` at yours. It is not in this repository.
- The Android app asks its server for newer APKs (`findNewerApk` in
  `app/src/UpdatesProvider.tsx`). Built against openclawlaunch.com, it offers the official
  app, so switch that off in a build of your own.

The macOS app:

```bash
cd app && npm ci
cd ../desktop && npm ci
npm run dist            # builds release/Tellsquad-<version>.dmg
# run from source, with its own data folder (never the installed app's sign-in):
npm run build:web && BOT_INBOX_USER_DATA=$HOME/.tellsquad-dev npm start
```

The desktop app’s Launch server is `apiOrigin` in `desktop/package.json`; the screens and the shell
both use it, and the sign-in token is only ever sent there. `desktop/README.md` covers
signing and testing. A packaged build whose `apiOrigin` is openclawlaunch.com updates itself
from there (`desktop/updater.js`); a build for any other server never updates itself and keeps
its sign-in in a data folder of its own.

## Contributing

Issues and pull requests are welcome. Please keep changes focused and include tests for
behaviour changes (`npm test` in `app/`). User-visible text lives in `app/src/locales/`; add
new strings to every locale.

## License

The code in this repository is licensed under the Apache License 2.0 (see `LICENSE`), except
the patches in `app/patches/`, which change third-party packages and keep those packages'
licenses. The Tellsquad name and logo are not covered by any of these licenses; see `NOTICE`.

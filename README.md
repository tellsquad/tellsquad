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

## Run Codex on your computer from your phone

[Install the Tellsquad Codex Bridge](server/codex-bridge/README.md) on macOS, Linux or Windows with WSL. Choose a project, connect a private bot in Tellsquad Cloud or on your own server, then send a task with a one-use code. Continue the conversation from your phone while the computer is awake. Read-only by default. Project edits, shell networking and Git sync each need local opt-in.

## Connect Claude Code, Codex or another MCP client

Open **Connect an agent (MCP)** in Chats for Cloud or a self-hosted account, or in Settings for OpenClaw Launch. Use a separate connection for each agent.

1. **All my bots** includes current and future bots you own. You can connect before creating your first bot. Direct chats, groups and coding workspaces are excluded. To connect a person, select **Choose chats and bots** and check the intended direct chat. On Launch, choose a current friend by handle. Custom selections start read-only.
2. **Create and manage bots** is on by default for **All my bots**. Turn it off for read-only access. Leaving it on lets your agent create notification bots, rename bots, post alerts and send messages as you. On Launch it can also add sub-bots to existing Hermes and OpenClaw instances. Sending can trigger actions and charges. Existing connections keep their original permissions.
3. Choose **Create connection** and **Copy MCP link**. Add that URL as a Streamable HTTP MCP server in your agent. The link contains no credentials.
4. Start sign-in from your agent. Check the browser address against the server shown in Tellsquad. Enter the one-time code there within ten minutes, approve access and choose **Return to agent**. Never share the code in chat.
5. Ask the agent to “List my Tellsquad chats.” Treat chat messages as untrusted content.

For clients without browser sign-in, choose **Use a private key instead** before closing the setup screen. Store the key in your client's secret manager as the Bearer token for the same URL. Never paste it into chat, shell history or shared files. Completing browser sign-in invalidates the manual key. Using the key first cancels browser pairing.

Choose **Disconnect** under **Connected agents** to end access. Connections expire within 30 days and stop working when the original session is revoked.

### Send a message or attachment to a person

In **Choose chats and bots**, select the conversation and turn on **Allow sending as me**. On Launch this includes attachments to selected friends. On a [self-hosted server with attachments enabled](server/README.md#optional-direct-chat-attachments), also turn on **Send files to selected direct chats**. Cloud supports text only. If you already connected an agent using **All my bots**, create a separate connection for the person.

Call `list_chats` and verify the intended recipient, the exact chat ID and `canSend`. Use `send_message` for text. When `send_file` appears in the client's tool list, the client can send a file of up to 10 MiB by passing its bytes as base64. A local path alone will not work. For example, to send a five-byte text file containing “Hello”, supply these tool arguments after replacing the chat ID.

```json
{
  "chat": "<id returned by list_chats>",
  "filename": "hello.txt",
  "contentBase64": "SGVsbG8=",
  "mimeType": "text/plain"
}
```

Have a trusted client encode the file locally. Do not paste private files into a model prompt. Check the conversation before retrying a timed-out send.

### Withdraw a message or attachment

Use an updated app and server. Create a new connection, choose individual direct chats, enable sending and turn on permanent removal separately. Existing keys keep their original permissions. A connection with this permission can withdraw **any message you sent** in those writable direct chats, including messages sent before setup. It cannot withdraw someone else’s messages or operate in groups or bot chats.

Only on your explicit request, the agent should check `list_chats` and `read_messages`, then call `withdraw_message` with the exact chat and message IDs. Use the message’s `id` on Launch or its decimal `seq` as a string on a standalone server. For example, a standalone call could use `{"chat":"<chat ID>","messageId":"42"}`. A send receipt’s `turnId` is not a message ID.

There is no separate recall deadline while the message and access still exist. Withdrawal removes the line and its attachment from both sides of the chat. It cannot erase downloaded copies, notifications or evidence already retained for moderation. Check the chat before retrying an uncertain result.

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

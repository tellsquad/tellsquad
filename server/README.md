# Tellsquad server

This small, single-host server supports email sign-in, text chats, private groups and bot messages. It needs no OpenClaw Launch credentials or database. Users and rooms belong to one server. There is no federation, end-to-end encryption, background push or hosted agent execution. The operator has access to addresses, messages and any [optional MCP attachments](#optional-direct-chat-attachments).

## Run locally behind an HTTPS proxy

Use Node 22.18 or later with the built-in SQLite module. From this directory run `npm ci` and `npm test`. Tests use a local mail sink and simulated providers.

Run the service as a dedicated unprivileged user. Create a persistent directory outside the source tree with permissions 0700. Set these environment variables in a private service configuration.

| Variable | Example or purpose |
| --- | --- |
| PUBLIC_ORIGIN | `https://chat.example.org` with no trailing slash or path |
| DATABASE | `/var/lib/tellsquad/chat.sqlite` on local disk |
| SMTP_URL | Authenticated SMTP connection URL with TLS, such as `smtps://user:password@mail.example.org:465`. URL-encode credentials. |
| SMTP_FROM | Sender address authorized by the mail provider |
| PORT | Optional loopback port, defaults to 8787 |
| TELLSQUAD_TERMS_URL | Optional public terms page shown in the app |
| TELLSQUAD_MCP_FILES | Set to `1` to allow separately approved direct chat attachments. Off by default. |
| TELLSQUAD_PRIVACY_URL | Optional public privacy page shown in the app |

Start with `npm start`. Forward the API, MCP, discovery and sign-in paths over HTTPS. Preserve query parameters and the Authorization header. Overwrite X-Real-IP with the actual client address. For example, inside an nginx HTTPS server block directly facing clients:

```nginx
location ~ ^/(?:api/tellsquad/v1(?:/mcp)?|api/tellsquad/oauth/v1/(?:authorize|token|register)|\.well-known/oauth-protected-resource/api/tellsquad/v1/mcp|\.well-known/oauth-authorization-server/api/tellsquad/oauth/v1)$ {
    client_max_body_size 16k;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_pass http://127.0.0.1:8787;
    access_log off;
}
```

Anyone with an email address who can reach this endpoint can register. Use a private network for a restricted community. Set edge rate limits, monitor mail and disk usage, and back up the SQLite database using its online backup API. Keep database files, authorization headers, codes and provider callbacks out of logs and version control.

Choose **Connect your own server** in the signed-out app, enter the origin and confirm it. A phone camera can also open a QR code containing `tellsquad://sign-in?server=https%3A%2F%2Fchat.example.org` to prefill the address. Never put a password, session or bot key into the link.

Email codes work once within ten minutes. Sessions last 30 days. Optional Google and GitHub OAuth apps need their own callback pointing to the public origin followed by `/api/tellsquad/v1`. Configure `TELLSQUAD_GOOGLE_ID` and `TELLSQUAD_GOOGLE_SECRET`, or `TELLSQUAD_GITHUB_ID` and `TELLSQUAD_GITHUB_SECRET`, then restart. Use email for Google accounts outside Gmail or Workspace. Providers use a verified email to access the same account on that server.

## Moderation

Signed-in people can block and report from the app. Bot keys and agent connections cannot use these actions.

Blocking someone ends one-to-one contact on this server. A direct chat between them becomes read-only for both, including sends through an agent, and neither can join a chat through the other's invite. In group chats the blocked person's messages stay visible. Leave the group or report them instead. Unblocking restores sending. An account holds up to 1,000 blocks.

A report covers either one message or one person seen in a chat. The server takes the author from the stored message, never from the client. It stores the reason, an optional note up to 500 characters and a copy of that message only. Reasons are `spam`, `harassment`, `sexual`, `child_safety`, `violence`, `illegal` and `other`. Repeating a report within 24 hours adds nothing. Each person can file 10 reports an hour and 30 a day, and the server accepts 500 a day in total. Reports stay in this server's own database. Nothing is sent elsewhere unless you add a hook.

To be alerted, run the server from your own script and pass `reported` in the policy argument of `openInbox`. It receives `{ id, reason, urgent, at }` only, without message text or the reporter. `urgent` is true for `child_safety` and `violence`. The server waits for it in the background and records the delivery time after it resolves. A failure never affects the report.

```js
openInbox(DATABASE, mail, providers(), agentTools, {
  links: { terms: 'https://chat.example.org/terms', privacy: 'https://chat.example.org/privacy' },
  reported: async ({ id, reason, urgent }) => notifyModerators(`Report ${id}: ${reason}${urgent ? ' (urgent)' : ''}`),
})
```

The bundled `server.mjs` sets no hook. Set `TELLSQUAD_TERMS_URL` and `TELLSQUAD_PRIVACY_URL` to HTTP(S) pages to show them in the app's community rules. The app records which version of the rules each person accepted.

Review reports with `moderate.mjs`, using the same `DATABASE` path. Start the server on that database at least once first so the tables exist.

```sh
DATABASE=/var/lib/tellsquad/chat.sqlite node moderate.mjs list         # open reports; --all includes closed ones
DATABASE=/var/lib/tellsquad/chat.sqlite node moderate.mjs show <id>    # full report, with the reported message
DATABASE=/var/lib/tellsquad/chat.sqlite node moderate.mjs close <id> Warned the sender
DATABASE=/var/lib/tellsquad/chat.sqlite node moderate.mjs suspend <personId>
DATABASE=/var/lib/tellsquad/chat.sqlite node moderate.mjs unsuspend <personId>
```

Suspending blocks sign-in, ends the person's sessions and agent connections and disables their bot keys. Open reports are kept until closed. Closed reports are deleted 180 days after closing. Mention this retention in your privacy notice.

## Chat and bot API

Create a chat and share its single-use invite privately with someone on this server. Generating another code invalidates the previous one. Invites last 24 hours. New group members can read prior messages. Up to 100 chats per account and 50 members per group are supported. Leaving transfers ownership to the earliest remaining member if necessary. The last member to leave removes the room and its contents.

Choose **Connect your own bot** and store the key in your bot's secret manager. This key can read and send messages only in that chat. Replace it in the app if lost or exposed.

```sh
curl "$PUBLIC_ORIGIN/api/tellsquad/v1" \
  -H "Authorization: Bearer $BOT_KEY" -H 'Content-Type: application/json' \
  --data '{"action":"send","body":"Backup completed."}'
```

Use `{"action":"read"}` for the latest 50 messages in chronological order. To fetch older messages, supply the oldest sequence number as `before`. Each room retains up to 2,000 messages. The app displays the latest 50 and refreshes in the foreground. Each message can contain up to 3,000 UTF-16 code units. Server limits include 60 sends per minute per sender per room and 2,000 daily per user or bot.

## MCP for agents

From Chats, choose **Connect an agent (MCP)**. Each connection has its own private bearer key and its own permissions. **All my bots** covers current and future bots you own. It excludes direct and group chats. To share individual chats instead, choose **Choose chats and bots**. Use the URL `https://chat.example.org/api/tellsquad/v1/mcp` on your own domain. This endpoint accepts stateless Streamable HTTP POST requests. Clients can sign in through OAuth with dynamic client registration, an authorization code and S256 PKCE. The app shows a one-time code valid for up to ten minutes. Enter it only on your own server’s approval page. Supported callbacks include loopback HTTP on localhost or 127.0.0.1 with a high port and a /callback path. For other clients, configure a private Bearer token instead. Completing either method disables the other for that connection. Persistent SSE streams are unsupported.

| Tool | Behavior |
| --- | --- |
| `list_chats` | Returns the approved chat IDs, names, types and whether the agent can send. |
| `read_messages` | Takes a `chat` ID and an optional `limit` from 1 to 50. Returns the latest text messages in chronological order, 10 by default. |
| `send_message` | Available only with sending enabled. Takes a `chat` ID and `text` of up to 3,000 UTF-16 code units. Sends as the user. Read the chat later for a bot reply. |
| `send_file` | Requires [file access](#optional-direct-chat-attachments). Takes a direct `chat` ID, `filename`, standard padded `contentBase64` and optional `caption` and `mimeType`. The server ignores the supplied MIME type. |
| `withdraw_message` | Requires separate [withdrawal permission](../README.md#withdraw-a-message-or-attachment) on a new writable direct connection. Use the exact `chat` and decimal `messageId` string from the message’s `seq`. Permanently removes your own message and its attachment for both members. |
| `create_bot` | Creates a notification bot with a `name` and returns its ID. Rotate its key in the app if you need a separate credential. |
| `rename_bot` | Renames an owned bot using its `chat` ID and a new `name`. |
| `post_alert` | Posts `text` as the bot identified by `chat`. |

The last three tools require **All my bots** with **Create and manage bots** enabled. Management also enables sending messages as you. New **All my bots** connections start with management on. Turn it off for read-only access. Custom chat selections start read-only. A user can have up to 25 connections. The server stores a hash of each key.

Older connections retain their original permissions. For individual chat connections, select 1 to 100 chats. **Select all** applies to current search results. Sending only covers eligible chats selected at setup. Leaving a chat removes it from all that user's connections. Rejoining requires fresh permission. Access expires with the issuing session or after 30 days, whichever comes first. If a key is lost or exposed, disconnect the agent and create a new connection. Disconnect explicitly before signing out offline.

### Optional direct chat attachments

1. Set `TELLSQUAD_MCP_FILES=1` and restart the standalone server. Allow a 14 MiB request body on `/api/tellsquad/v1/mcp` at the reverse proxy to accommodate base64. For nginx, give that path its own exact-match location with the same headers, upstream and logging rules as above, using `client_max_body_size 14m;`. Keep the 16 KiB limit on other paths. Disable request body logging and protect temporary proxy files.
2. Use an app built from this version. Start a direct chat and have the other person join. Choose **Connect an agent (MCP)**, then **Choose chats and bots**. Select the conversation, enable sending and explicitly allow files. Create a new connection. Earlier connections keep text-only access.
3. Check the target with `list_chats` before calling [`send_file`](../README.md#send-a-message-or-attachment-to-a-person). Only approved direct chats with both members present can receive files. Blocking prevents new sends. Each recipient can use **Download** in the app. Only signed-in members can retrieve bytes with the regular chat API (`action` = `download`, `room` and message `seq`). Agents cannot download attachments through MCP.

The server accepts 1 byte to 10 MiB per file. It stores up to 50 MiB per sender and 512 MiB or 10,000 attachments in total in the local SQLite database. Attachments expire after seven days or when the message is removed, whichever comes first. Expired bytes are cleaned up during server activity with file support enabled. Database files and backups can retain old bytes and consume additional space. Disabling the setting hides downloads and stops new uploads. It does not erase stored data or revoke permissions. Disconnect unwanted connections before turning it back on.

Treat downloads as untrusted. No malware scanning or end-to-end encryption is provided. Clients save unfamiliar file types with a `.bin` suffix. Keep agent keys, file contents and bearer tokens out of logs.

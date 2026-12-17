# Tellsquad server

This small, single-host server supports email sign-in, text chats, private groups and bot messages. It needs no OpenClaw Launch credentials or database. Users and rooms belong to one server. There is no federation, end-to-end encryption, file transfer, background push or hosted agent execution. The operator has access to addresses and messages.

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

From Chats, choose **Connect an agent (MCP)**. Each connection has its own private bearer key and can access only the selected chats. Use the URL `https://chat.example.org/api/tellsquad/v1/mcp` on your own domain. This endpoint accepts stateless Streamable HTTP POST requests. Clients can sign in through OAuth with dynamic client registration, an authorization code and S256 PKCE. The app shows a one-time code valid for up to ten minutes. Enter it only on your own server’s approval page. Supported callbacks include loopback HTTP on localhost or 127.0.0.1 with a high port and a /callback path. For other clients, configure a private Bearer token instead. Completing either method disables the other for that connection. Persistent SSE streams are unsupported.

| Tool | Behavior |
| --- | --- |
| `list_chats` | Returns the approved chat IDs, names, types and whether the agent can send. |
| `read_messages` | Takes a `chat` ID and an optional `limit` from 1 to 50. Returns the latest text messages in chronological order, 10 by default. |
| `send_message` | Available only with sending enabled. Takes a `chat` ID and `text` of up to 3,000 UTF-16 code units. Sends as the user. Read the chat later for a bot reply. |

The server stores a hash of each key. A user can have up to 25 connections, each with 1 to 100 chats. **Select all** applies to the current search results. New chats are never included automatically. Sending is off by default. Turning it on only covers selected chats that can receive messages at setup time. Leaving a chat removes it from all that user's connections. Rejoining requires fresh permission. Access expires with the issuing session or after 30 days, whichever comes first. If a key is lost or exposed, disconnect the agent and create a new connection. Disconnect explicitly before signing out offline.

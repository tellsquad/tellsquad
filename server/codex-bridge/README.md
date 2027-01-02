# Tellsquad Codex Bridge

Send a task from your phone to Codex CLI on a computer you control. The bridge checks one private bot chat every three seconds over outbound HTTPS. No public port, SSH setup or server plugin is needed. This is a foreground tool for Tellsquad Cloud and current self-hosted Tellsquad servers. Launch bots, groups and MCP connections use different credentials.

## Install and connect

1. On macOS, Linux or Windows **inside WSL**, install Node.js 22.18+ and the current [Codex CLI](https://developers.openai.com/codex/cli/). Run `codex login` and try Codex locally first. Runs use that account and may consume quota or incur charges. Use a dedicated OS account and a separate, trusted project checkout without secrets.
2. [Download the source ZIP](https://github.com/tellsquad/tellsquad/archive/refs/heads/main.zip), extract it and open `server/codex-bridge`. On Mac, double-click **Install.command**. From a terminal in that folder run `sh Install.command`. Inspect the scripts before running. You can also skip installation and run `node bridge.mjs` directly. No npm install is required.
3. In Tellsquad, sign in to **Tellsquad Cloud** or your own server. From Chats choose **Connect your own bot**. Create a new bot just for this computer and keep the private key handy. Do not give MCP agents or other integrations access to this chat.
4. On the computer, press Enter for Cloud or enter your trusted server origin such as `https://chat.example.org`. Enter the full project folder path without quotes. Press Enter for read-only use, type `WRITE` for project edits, or type `FULL` if Codex should also install apps on the computer and open them (see [What you authorize](#what-you-authorize)). Check the destination before entering the bot key at the hidden prompt. The key stays in memory and is never passed to Codex.
5. Store the 16 one-use codes shown on the computer privately on your phone, e.g. in a password manager. Keep the computer awake and the terminal open. Never share the list or type unused codes into an AI assistant. The first authorized request pairs this session with the bot chat.

## From your phone

Send the following in your private bot chat, replacing each example code with a different code from the computer.

```text
/codex 123456abcdef Where is the sign-in button defined?
/codex abcdef654321 Which tests cover that component?
/codex 0123456789ab /new
```

Each task resumes this bridge session's Codex thread. The last command starts fresh on the next turn. Only the final answer returns, shortened to fit one message. Older chat history, bot messages, incorrect codes and reused codes are ignored. A request waiting over five minutes expires. A failed request still consumes its code. Check the local project before retrying, especially after a network error. A turn can run for 30 minutes. New tasks are accepted for eight hours or until the codes run out.

**Disconnect** with Ctrl+C on the computer. To revoke the key, rotate it in the app. Revocation blocks future polls but cannot undo work or immediately interrupt a running task. Restart with `Start.command` in your home folder's **Tellsquad Codex Bridge** directory for new codes and a fresh thread. Remove that installed directory to uninstall. Existing chats and local Codex history remain.

## What you authorize

- **WRITE** allows sandboxed workspace edits without interactive approval. Read-only and workspace-write can both read outside the project. Use an isolated account, never an administrator or a folder containing private credentials.
- **FULL** removes the Codex sandbox. Codex can then run any program, install and open apps, use the network, and change or delete any file your computer account can. Choose it only on a computer and account where you accept that. It can only be turned on at the computer, never from a chat message, and lasts until you disconnect.
- **NETWORK** enables outbound shell access in write mode. This can expose files or act on remote services. The bridge and Codex service themselves require internet access regardless of shell mode.
- **SYNC** runs local Git outside the Codex sandbox before each task, even if shell networking is off. Only enable it for an exclusively used checkout with trusted configuration, remote and credentials. It fetches origin/main and fast-forwards clean main. A dirty, ahead, divergent or unavailable checkout stops the task. Resolve it locally. The bridge never resets, stashes, commits or pushes automatically.
- Proxy and certificate settings from your terminal (`HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY`, `NO_PROXY`, `SSL_CERT_FILE`, `CODEX_CA_CERTIFICATE`) are passed to Codex in every mode. The bridge hands the proxy address, including any password in it, on to shell commands only with `NETWORK` or `FULL`, and to Git when `SYNC` is on. Your own shell startup files can still set it, and Codex can read those files in every mode.
- The server and authorized chat readers can see requests and answers. Use a server you trust. Codes prevent ordinary chat messages and other connected agents from automatically launching tasks. They cannot protect against a compromised computer or a malicious server. Keep your computer clock synchronized. This bridge does not grant access to arbitrary existing Codex sessions.

## Codex says something is blocked

| What you see | Cause | Fix |
| --- | --- | --- |
| On WSL, `UtilBindVsockAnyPort: socket failed`, or any `.exe` fails to start | The sandbox blocks WSL from starting Windows programs | Restart the bridge and choose `FULL` |
| Codex builds an installer but cannot run it, or cannot open an app | The sandbox blocks changes outside the project and can block opening apps | Restart the bridge and choose `FULL` |
| `Operation not permitted` on a Mac, even with `FULL` | macOS privacy settings for your terminal app | Allow the terminal under System Settings > Privacy & Security |
| A Windows administrator prompt appears | Windows wants a person to approve | Approve it at the computer. The bridge cannot do it for you |
| `sudo` needs a password | The bridge has no way to type one | Run that step yourself in a separate terminal, then ask Codex to continue |
| `.exe` files fail in your own WSL terminal too | WSL interop is off | Set `enabled=true` under `[interop]` in `/etc/wsl.conf`, then run `wsl --shutdown` in Windows |

These limits come from the Codex sandbox and your operating system, not from Tellsquad. If you connect another agent with your own code or MCP, check that agent's own sandbox and approval settings.

# Gmail OAuth MCP server

AIME's Gmail inbox, for people with a personal Gmail and a work Gmail and no wish
to juggle app passwords. It is a small Cloudflare Worker that signs accounts in
with Google OAuth once, keeps the refresh tokens in a Durable Object, and exposes
Gmail over MCP. AIME talks MCP to it; AIME never sees a Google token.

```
/connect   -> /start -> accounts.google.com -> /callback -> token saved
AIME --MCP--> /mcp --tools--> Gmail REST API (as the signed-in account)
```

## Tools

| tool | what it does |
| --- | --- |
| `listMessages` | recent messages in one account (`account`, optional `query`, `limit` 1-50) |
| `readMessage` | headers and plain-text body of one message (`account`, `id`) |
| `sendMessage` | send plain text from one account (`account`, `to`, `subject`, `body`, optional `threadId`) |
| `scanSenders` | a stretch of the inbox gathered by sender, with each one's way to unsubscribe |
| `trashMessages` / `restoreMessages` | up to 1000 messages to Gmail's Trash (30 days), and back |
| `listAccounts` | the connected Gmail addresses |

`account` is the email address, the same name AIME's Inboxes registry uses, so
AIME's inbox `tony@gmail.com` is this server's `tony@gmail.com`. Personal and work
accounts are two rows in the same deployment.

## One-time setup

1. **Google Cloud project** (console.cloud.google.com), then *APIs & Services*:
   - Enable **Gmail API**.
   - *OAuth consent screen*: External, app name AIME, your email. Add the scopes
     `gmail.modify`, `gmail.send`, `userinfo.email`. Add each Gmail address you
     will connect under **Test users** (or publish the app).
   - *Credentials > Create credentials > OAuth client ID > Web application*.
     Authorized redirect URI: the deployed `/callback`, e.g.
     `https://aime-gmail.<account>.workers.dev/callback`.
2. **Secrets** (from `gmail-mcp/`):
   ```
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put TOKEN_KEY       # any long random string; encrypts stored refresh tokens
   npx wrangler secret put MCP_BEARER      # the token AIME sends; put the same value in AIME as MCP_AUTH_GMAIL
   ```
3. Set `GOOGLE_REDIRECT_URI` in `wrangler.jsonc` to the deployed `/callback` URL,
   then `npx wrangler deploy`.
4. Open `https://…/connect` once per Gmail account (personal, then work).
5. In AIME's console, add an MCP server named `gmail` with the URL
   `https://…/mcp` and the `Authorization` header, and an inbox named after the
   Gmail address.

## Local development

```
npx wrangler dev --local --port 8831 --var MCP_BEARER:dev --var GOOGLE_CLIENT_ID:cid --var GOOGLE_REDIRECT_URI:http://127.0.0.1:8831/callback
```

The OAuth round trip needs the real client id and secret; everything else
(routes, MCP tools, token storage) works locally with a fake id. Tests:
`node --test gmail-mcp/test/` from the repo root.

## What is not built yet

- **Attachments** (read or send). Gmail's API supports them; the tools do not.
- **Threads as conversations.** `threadId` is passed through on send only.
- **HTML bodies.** Reads return the `text/plain` part; sends are plain text.
- **Proton Mail.** Its Bridge/IMAP/SMTP needs a paid Proton plan, so this is a
  future-update offer, not part of this server. A Proton-connected inbox here
  would be a separate IMAP connector in AIME.

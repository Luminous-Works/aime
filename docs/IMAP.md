# IMAP inboxes: any mail account, through one server

**In AIME Desktop you do not need this page.** Accounts -> Add your mail takes an
address and a password (`scripts/mail-hub.mjs`). What follows is the older way,
for running a connector by hand.

`scripts/imap-mcp.mjs` is AIME's generic mail connector. Gmail has its own
server, but Proton (through Proton Bridge), Fastmail, Zoho, Outlook (with an
app password) and self-hosted servers all speak plain IMAP/SMTP, and AIME's
inbox registry only needs an MCP server with list/read/send/find tools.
This is that server.

```
AIME --MCP over HTTP--> scripts/imap-mcp.mjs --IMAP/SMTP--> the mail server
```

## Run it

```
node scripts/imap-mcp.mjs --port 7932 --account me@example.com \
  --imap imap.example.com --smtp smtp.example.com
```

The password comes from `IMAP_PASSWORD` or the file named by
`--password-file` (keep it out of the command line, where every process can
read it). TLS is on by default; `--insecure` accepts a self-signed
certificate (Proton Bridge on 127.0.0.1 needs it); `--plain` turns TLS off
entirely, for a local test server only.

## Proton, in particular

Proton has no plain IMAP. It is offered through **Proton Mail Bridge**, which
needs a paid Proton plan and runs on the machine that holds the mail:

1. Install and sign in to Bridge; it listens on `127.0.0.1:1143` (IMAP) and
   `127.0.0.1:1025` (SMTP) with a self-signed certificate, and shows a
   Bridge-specific password.
2. Run:
   ```
   node scripts/imap-mcp.mjs --port 7932 --account you@proton.me \
     --imap 127.0.0.1 --imap-port 1143 --smtp 127.0.0.1 --smtp-port 1025 \
     --insecure --password-file C:\path\to\bridge-password.txt
   ```
3. In AIME's console, add an MCP server `imap` at `http://127.0.0.1:7932/mcp`
   (no auth header), then an inbox named after the address whose server is
   `imap` with tools `listMessages` / `readMessage` / `sendMessage` /
   `findMessage`.

## The tools

Every tool takes `account` (the address), the same as Gmail's connector, so
AIME addresses both kinds of inbox the same way.

| tool | what it does |
| --- | --- |
| `listMessages` | the newest messages in INBOX (`limit`, 1-50) |
| `readMessage` | one message by the numeric id from the list: headers and text body |
| `findMessage` | IMAP `SEARCH TEXT` for a word or phrase |
| `sendMessage` | a plain-text message over SMTP |
| `listFolders` | the mailboxes on the server |

## Limits

- One account per process; run a second instance on another port for a second.
- Plain text only: HTML mail is reduced to its text, attachments are not read.
- Message ids are the sequence numbers of the current session, so they are
  for "read this one next", not a permanent link.
- Tests: `npm test` runs `test/imap-mcp.test.mjs` against a fake IMAP server.

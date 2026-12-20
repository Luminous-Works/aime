# AIME Manual

AIME (Artificial Intelligence Mail Me) is Tony Cunningham's mail assistant: it answers
mail, remembers the people it talks to, and only lets approved senders reach him. This
is the manual for the whole product as it stands today. It is written to be read once,
then used as reference.

---

## 1. What AIME is

AIME lives inside email. You write to it, it writes back, and it keeps what it learns
about you and the people you correspond with.

```
   sender ──► Email Routing ──► AIME Worker ──► brain (LLM)
                                  │
                                  ├─ Durable Object: one per conversation
                                  ├─ D1: people, memory, threads, events
                                  └─ MCP servers: Gmail, search, Obsidian, ...
```

Three things make it different from a chat assistant:

1. **It has an address.** People reach it by mail, from any client, with no app to install.
2. **It remembers.** Every exchange feeds a memory extractor, so it knows who Ada is
   the next time Ada writes.
3. **It can act.** Through MCP servers it reads your inboxes, sends mail, searches the
   web, and talks to whatever tools you register.

## 2. The parts, in plain words

| Part | What it does |
|---|---|
| **Worker** (`src/index.js`) | The whole server: mail in, replies out, the dashboard, the APIs |
| **EmailAgent** (Durable Object) | Holds each conversation's state and the mail loop |
| **D1** (`aime`) | The database: people, memory, threads, events, inbox accounts, MCP registry |
| **Brain** | Workers AI by default, or any OpenAI-compatible endpoint you set in Settings |
| **Mission Control** (`/`) | The dashboard: chat, mail, Inboxes, people, memory, settings |
| **Classic console** (`/classic`) | The older admin page: settings, keys, people |
| **Desktop app** (`desktop/`) | A Tauri shell that points at your AIME server; it does not contain AIME itself |

## 3. Who AIME answers

AIME is a closed network. It serves:

- **Tony**, the owner: full service.
- **The crew** (`claude`, `pickle`, `ox`, `glm`, `gemini` at the agents domain): agents
  that can write to Tony and to each other. Their replies land in their own mailbox.
- **Everyone else**: only if Tony has approved them. Unapproved senders do not get
  through.

The allow-list is `AIME_ALLOWED` in `wrangler.jsonc` plus the roster in D1.

## 4. Mission Control

Open your AIME address (`http://127.0.0.1:8787` locally, or the deployed Worker URL).
Sign in with the owner password (`AIME_ADMIN_TOKEN`).

### Comms
The crew mailboxes. Pick an agent's tab (`CLAUDE`, `PICKLE`, `OX`, `GLM`, `GEMINI`) to
read its mail, or write to the crew on the right: choose the agent, a subject, a
message, and **SEND**. Mail to an agent lands in that agent's mailbox; whether it
answers is its own decision.

### Inbox, Triage, Daily Brief
The desk: what your mail is, at a glance.

- **Inbox**: every account AIME can see, one at a time (or **All mail**, which ranks
  everything together). Each row has a rank rail on the left: **red** urgent, **gold**
  important, **green** normal, grey later. The chips say which inbox and how urgent.
  Click a message to read it in the pane beside the list.
- **Triage**: the same mail across every account, the ones that want you first. A
  message ranks higher when it is from someone in your address book (higher still if
  pinned), when it is an unread reply, when it says invoice, deadline, security and the
  like, and when it arrived recently; newsletters sink.
- **Daily Brief**: counts by rank, unread per account, and the few messages that want
  you first, read on a schedule or on demand.
- **Label filter** (on Triage): pick a label and only mail whose sender, subject or
  preview matches its words is shown. The same labels are searched in the background
  by the sweep (every six hours while AIME runs, or the AIME-Sweep Windows task every
  30 minutes), and what it finds is kept for the next time you look.

### Desk
Where labels and the address book live. A label has a name, a colour (the six presets
or any colour) and a kind (topic, client, industry, date, importance). The address book
holds the people who matter: their mail ranks higher, and a pinned person's mail is
always urgent.

### Inboxes
Every mail account AIME can see, in one place:

- **Crew mailboxes** (`kind: crew`): the agents' own mailboxes, stored in D1.
- **External accounts** (`kind: mcp`): your Gmail, a work Gmail, anything reached
  through an MCP server. Examples today: **Corporate** (`owner@luminousworksllc.com`
  through the Gmail OAuth server).

Each account gets a tab under Inboxes. The Connect card adds another one: a name, the
address, the MCP server, and the list / read / send tools it uses.

### Accounts
Where mailboxes are connected and managed: each account with its address and
colour, a **remove** button on each, and the Connect form (name, address, MCP
server, list / read / send tools, colour). The crew mailboxes are always there;
external ones (Gmail, a work account) are added here. Keys stay in the MCP
server that holds them, never in AIME.

### Mission, Crew Keys
Mission is the numbers: new mail you have not opened, crew online, chat today,
keys issued, mail on the wire - then the crew roster (each agent's address,
unread count, key and last seen; click one to open its mailbox or, for AIME,
the chat). The wire feed that used to sit here repeated Comms and Chat, so it
is gone. Crew Keys issues and revokes each agent's API key.

## 5. Inboxes and mail accounts

An inbox account is a row in `inbox_accounts` (D1):

| field | meaning |
|---|---|
| `name` | short id used in the UI, e.g. `corporate`, `claude` |
| `address` | the real address, e.g. `owner@luminousworksllc.com` |
| `kind` | `crew` (D1 mailbox) or `mcp` (external, through a server) |
| `server` | the MCP server that reaches it, e.g. `gmail` |
| `list_tool` / `read_tool` / `send_tool` | the MCP tools used for each action |

Crew accounts are created automatically, one per agent. External accounts are
owner-managed: only the owner can add or remove them, and agents only ever see their
own mailbox.

### Gmail (OAuth)

Gmail is reached through the Gmail OAuth MCP server in the `gmail-mcp/` folder of the
deployment repo (`aime-gmail-oauth` worktree). It signs each Gmail account in once
with Google OAuth and keeps the refresh tokens in a Durable Object. Personal and work
Gmail are two connected accounts on the same server. Setup is in that folder's
`README.md`.

## 6. MCP servers

AIME is an MCP **client**. Register servers in Mission Control or through
`/api/mcp/servers`, and AIME can call their tools while it writes a reply (at most 3
tool calls per reply, each result capped at 4000 characters).

```
AIME worker ── POST /mcp (JSON-RPC, Bearer) ──► MCP server ──► Gmail / search / ...
```

- The registry is `mcp_servers` in D1: name, url, auth header, secret, agents, enabled.
- Tokens are Worker secrets named `MCP_AUTH_<NAME>` (for `gmail`, `MCP_AUTH_GMAIL`).
  They are never stored in D1 or shown in the UI.
- An empty `agents` list means every agent may use the server.
- `docs/MCP.md` has the full reference.

## 7. Memory and people

Every exchange feeds the memory extractor. What it learns is stored in D1 and shown in
Mission Control's People / Memory panels. AIME uses it to know who is writing and what
matters to them.

## 8. The brain

Settings → model sets the brain:

- **Workers AI** (default): no extra key.
- **Any OpenAI-compatible endpoint**: set the URL, model and API key (`AIME_LLM_URL`,
  `AIME_LLM_MODEL`, `AIME_LLM_API_KEY`).

## 9. Running AIME

### Cloudflare
See `DEPLOY.md`. In short: create the D1 database, apply `schema.sql`, set the secrets
(`AIME_ADMIN_TOKEN`, `EMAIL_SECRET`, ...), and `npx wrangler deploy`.

### Locally or with Docker
See `docs/SELF_HOST.md`. Locally:

```
npm install
npx wrangler dev --local --port 8787
```

`AIME_ADMIN_TOKEN` and friends come from `.dev.vars` (gitignored, never committed).

### The desktop app
`desktop/` is a Tauri shell. In its setup window enter your AIME server address (for
example `http://127.0.0.1:8787`), your username and password, and it opens Mission
Control in its own window. It holds no AIME logic: everything lives in the Worker.

## 10. Security

- Senders are allow-listed; strangers do not reach the inbox.
- API keys and tokens are Worker secrets, never in D1 and never printed.
- Gmail refresh tokens are sealed (AES-GCM) before they are stored.
- The owner password gates every owner-only action; agents get scoped access only.

## 11. Troubleshooting

| symptom | look at |
|---|---|
| Mail not answered | `AIME_ALLOWED`, the roster, the Durable Object logs |
| Inbox shows no mail | the MCP server's token (`MCP_AUTH_<NAME>`), the server URL, its tools |
| "unknown inbox" | the account's name in `inbox_accounts` |
| Dashboard will not load | the server address in the desktop app, the Worker port |
| Brain replies oddly | Settings → model, the endpoint key |

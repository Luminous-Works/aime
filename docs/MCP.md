# MCP servers in AIME

AIME is an MCP **client**. It connects to MCP servers (tools such as Gmail, Brave
Search, Wikipedia, Obsidian, Grafana), and while it writes a reply it can call the
tools those servers expose: at most 3 tool calls per reply, each result capped at
4000 characters.

## The moving parts

```
AIME worker (src/mcp.js)
   │  POST /mcp  (JSON-RPC, Bearer token)
   ▼
Docker MCP gateway  ──► one container per enabled server
   http://127.0.0.1:8822/mcp        (gmail-mcp, brave, wikipedia-mcp, ...)
```

- **Registry** (`mcp_servers` in D1): one row per server: `name`, `url`,
  `auth_header`, `secret`, `agents`, `enabled`, `tools`, `synced_at`.
- **Agent scoping**: a server with an empty `agents` list is available to every
  agent. Add agent names (e.g. `["claude"]`) to limit it.
- **Tokens** live in Worker secrets named `MCP_AUTH_<NAME>` (dashes become
  underscores: server `docker` → `MCP_AUTH_DOCKER`), never in D1.

## API (owner only)

| Route | What it does |
|---|---|
| `GET /api/mcp/servers` | List registered servers |
| `POST /api/mcp/servers` | Register or update `{name, url, auth_header?, agents?, enabled?}` |
| `DELETE /api/mcp/servers/<name>` | Remove a server |
| `POST /api/mcp/sync` | `{"name":"docker"}`: fetch `tools/list` and store the tool list |
| `POST /api/mcp/call` | `{"server":"docker","tool":"...","args":{...}}`: call one tool |
| `GET /api/mcp/calls` | Recent tool calls (who, tool, ok/error) |

All are Basic-auth owner routes. The reply path uses the same registry, scoped to
the sender (`owner` can use every server).

## The Docker gateway

Docker Desktop's MCP Toolkit holds the catalog and runs each server in its own
container. The gateway is one long-running process that multiplexes them over
HTTP.

```powershell
# start (token must match MCP_AUTH_DOCKER in .dev.vars / Worker secret)
$env:MCP_GATEWAY_AUTH_TOKEN = "<gateway token>"
docker mcp gateway run --servers brave,youtube_transcript,obsidian,wikipedia-mcp,grafana,dockerhub,atlassian,mcp-reddit,arxiv-mcp-server,gmail-mcp --transport streaming --host 127.0.0.1 --port 8822 --secrets "$env:USERPROFILE\.docker\mcp\aime.env"
```

Notes:
- `--servers` and `--profile` cannot be combined, and `--secrets` also excludes
  `--profile`, hence the explicit server list.
- `--secrets <file>` reads keys from a plain `.env` file. This is the workaround
  for this machine: Docker Desktop's secrets engine is unavailable
  (`engine.sock ... An invalid argument was supplied`).
- Without `MCP_GATEWAY_AUTH_TOKEN` the gateway refuses requests (401); do not use
  `--allow-unauthenticated`.
- Changing the `.env` or the server list needs a gateway restart.

## Keys

`C:\Users\<you>\.docker\mcp\aime.env` (never commit it):

| Key | Server | Where it comes from |
|---|---|---|
| `BRAVE_API_KEY` | brave | brave.com/search/api → free plan API key |
| `OBSIDIAN_API_KEY` | obsidian | Obsidian → Settings → Community plugins → Local REST API → API key (plugin must be enabled and running) |
| `GRAFANA_API_KEY` | grafana | Grafana → Administration → Service accounts → token |
| `GRAFANA_URL` | grafana | e.g. `https://luminousworks.grafana.net` (Cloud Portal shows the stack slug) |
| `EMAIL_ADDRESS` | gmail-mcp | your Gmail address |
| `EMAIL_PASSWORD` | gmail-mcp | Google app password (myaccount.google.com → Security → App passwords; needs 2-step verification) |
| `REDDIT_CLIENT_ID` / `REDDIT_CLIENT_SECRET` / `REDDIT_PASSWORD` | mcp-reddit | reddit.com/prefs/apps → create a "script" app |
| `CONFLUENCE_*` / `JIRA_*` | atlassian | id.atlassian.com → Security → API tokens |

Gmail uses IMAP/SMTP with an app password, not OAuth.

## Checking it works

```bash
npm test          # includes test/mcp.test.mjs (JSON-RPC, SSE, sessions, scoping)
```

Then, against a running worker:

```bash
curl -u owner:<admin token> -X POST http://127.0.0.1:8787/api/mcp/sync -d '{"name":"docker"}' -H "content-type: application/json"
curl -u owner:<admin token> -X POST http://127.0.0.1:8787/api/mcp/call -d '{"server":"docker","tool":"search_wikipedia","args":{"query":"MCP"}}' -H "content-type: application/json"
```

A gateway response looks like SSE (`event: message` / `data: {...}`). `src/mcp.js`
detects that by content type or by the leading `data:` lines, and echoes the
`Mcp-Session-Id` from `initialize` on every later request.

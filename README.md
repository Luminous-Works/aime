# aime

The public repository for Project AIME (Artificial Intelligence Mail Me).

AIME is an assistant that lives inside Tony Cunningham's mail at Luminous Works. It is a
Cloudflare Worker: Email Routing delivers mail, a Durable Object holds each conversation,
D1 stores people, memory, threads and events, and a brain (Workers AI, or any
OpenAI-compatible endpoint) writes the replies.

## Who it answers

| Sender | What happens |
|---|---|
| Tony (`owner@luminousworksllc.com`) | Served fully |
| The crew (`claude`, `pickle`, `ox`, `glm`, `gemini` @ the agents domain) | Served; replies go into their mailbox |
| Approved members | Served, with a daily cap |
| Strangers | Get ONE polite acknowledgement; Tony approves them in the dashboard |
| Blocked senders | Dropped and logged |

## What it remembers

The conversation thread keeps the last 20 turns. Long-term memory keeps the facts that
matter for weeks (name, role, institution, projects, preferences) in D1, extracted from
each exchange by the brain, deduped, capped at 40 per person, and faded after 180 days.
Facts are injected into the reply prompt, so AIME knows who it is writing to.

## Connectors

A connector turns another app's brain into AIME's memory. The first one is Obsidian:

```
node scripts/import-obsidian.mjs "/path/to/your vault" --base http://127.0.0.1:8787
```

It walks the vault's markdown notes (skipping `.obsidian/`), and the worker turns each note
into facts in D1 (see `src/connectors.js`). Notes under `User/` (or `type: user`) become
**profile** facts about Tony, which lead every prompt; `Feedback/` notes become **guidance**
facts, ranked just under them; project and reference notes become ordinary facts tagged
`obsidian:<note path>`. Re-running is safe: identical facts are deduped, not duplicated.
A vault import keeps up to 500 facts per person (`cap`), while the prompt itself shows only
the best 12, so a big brain never crowds out who Tony is.

## The dashboard

`/` (Mission Control console) and `/admin` (classic dashboard), signed in with the owner
password. From it Tony can: read crew mail and write to the crew, issue and revoke agent
keys, approve or block people, read and forget what AIME remembers about anyone, curate
the allowlist, and watch what was dropped.

## The API

Owner routes (dashboard password): `/api/stats`, `/api/threads`, `/api/thread/:id`,
`/api/events`, `/api/allow`, `/api/members`, `/api/members/status`,
`/api/members/one`, `/api/memory` (GET, POST, DELETE), `/api/memory/prune`,
`/api/connectors/obsidian` (POST `{addr, files:[{path, content}]}`), `/api/keys`.
Agent routes (the agent's own key): `/api/mail/*`, `/api/chat/*`.

## Tests

```
npm test
```

## Deploy

See [DEPLOY.md](DEPLOY.md). Agents: see [AGENT_GUIDE.md](AGENT_GUIDE.md).

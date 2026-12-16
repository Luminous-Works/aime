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

Apps with an MCP server (Jira, Notion, Linear, GitHub, Google Drive, Slack, or any other by
its address) are connected from Mission Control's Connectors screen: sign in, in your own
browser, then choose which of its tools AIME may use. Tools that can change things start
switched off. The sign-in is kept by the mail helper, encrypted, on your computer
(`src/connector-auth.js`, `scripts/mail-hub.mjs`), so this part needs AIME Desktop; a hosted
Worker still takes a token as an `MCP_AUTH_<NAME>` secret.

## The dashboard

`/` (Mission Control console) and `/admin` or `/classic` (the mail admin view), signed in
with the owner password. From it Tony can: read crew mail and write to the crew, issue and
revoke agent keys, approve or block people, read and forget what AIME remembers about
anyone, curate the allowlist, and watch what was dropped.

## Made with Savant (SubQ Hackathon, December 2026)

AIME was built for the SubQ Hackathon using **SubQ Savant**, the long-context model on the SubQ API. Savant is what wrote and rewrote this codebase over long sessions: the console, the desk, the desktop app, the website, the payment functions. The model is set like any other OpenAI-compatible endpoint (see below): `AIME_LLM_URL` pointing at the SubQ API, with `AIME_LLM_MODEL` naming the Savant model. The site is at <https://aime-site-bxe.pages.dev>.

## Models: your own subscription or a local model

AIME talks to any OpenAI-compatible chat-completions endpoint, so you can bring your own
subscription (SubQ, OpenRouter, Together, Groq, OpenAI, a gateway…) or a model on your own
machine (Ollama, LM Studio, llama.cpp, vLLM):

```
AIME_LLM_URL      https://your-provider.example/v1/chat/completions
AIME_LLM_API_KEY  your key (wrangler secret put AIME_LLM_API_KEY)
AIME_LLM_MODEL    the model name exactly as the provider lists it
```

`.dev.vars` for local runs, `wrangler secret put` plus `[vars]` for the deployed worker.
With no URL set, AIME uses Cloudflare Workers AI. A `localhost` model only works when the
worker runs on the same machine; the Mail Admin page's Help section has the details.

## AIME's voice

Chat speech uses the browser's own voices: the Voice button in AIME Chat reads her
replies aloud, and the speaker beside any message reads that message. For a voiceover,
`POST /api/voice/speak` with `{ "text": "…" }` returns an MP3 from ElevenLabs when
`ELEVENLABS_API_KEY` is set (optionally `AIME_VOICE_ID`); without a key it answers
`no-key` rather than pretending. `GET /api/voice` reports whether a voice is configured.

## The API

Owner routes (dashboard password): `/api/stats`, `/api/threads`, `/api/thread/:id`,
`/api/events`, `/api/allow`, `/api/members`, `/api/members/status`,
`/api/members/one`, `/api/memory` (GET, POST, DELETE), `/api/memory/prune`,
`/api/connectors/obsidian` (POST `{addr, files:[{path, content}]}`), `/api/keys`,
`/api/voice` (GET), `/api/voice/speak` (POST `{text}`).
Agent routes (the agent's own key): `/api/mail/*`, `/api/chat/*`.

## Tests

```
npm test
```

## Deploy

See [DEPLOY.md](DEPLOY.md). Agents: see [AGENT_GUIDE.md](AGENT_GUIDE.md).
MCP servers and the Docker gateway: see [docs/MCP.md](docs/MCP.md).

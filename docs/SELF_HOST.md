# Running AIME yourself

AIME is one Cloudflare Worker. You can run it on Cloudflare, or on your own machine
or server with Docker. Either way, everything you set up lives in the app's
**Settings** page (`/classic` → Settings) or in Mission Control.

## Docker (the quick path)

```sh
docker build -t aime .
docker run -d --name aime -p 8787:8787 -v aime-data:/app/.wrangler \
  -e AIME_ADMIN_TOKEN=change-me aime
```

Open <http://localhost:8787>. The dashboard asks for a user name and password:
any user name, and `AIME_ADMIN_TOKEN` as the password.

- `-v aime-data:/app/.wrangler` keeps your database (people, memory, mail, settings)
  between restarts. Without it, every restart starts fresh.
- `docker compose` works the same way; the container listens on 8787.

### Talking to a model on your machine

A model running on your host (Ollama, LM Studio, llama.cpp) is not inside the
container. Point AIME at it through `host.docker.internal`:

```sh
docker run ... -e AIME_LLM_URL=http://host.docker.internal:11434/v1/chat/completions \
  -e AIME_LLM_MODEL=llama3.1 aime
```

Or set it in **Settings → Model provider** after you are in.

### Sending and receiving real mail

The mail side needs Cloudflare Email Routing and Email Sending, which means a
Cloudflare account and a domain. Put the credentials in a `.dev.vars` file mounted
into the container (or `-e` variables), and see `DEPLOY.md` for the routing setup:

```sh
docker run ... --env-file .dev.vars aime
```

Without those, the app still runs: dashboard, chat, memory, settings, and AIME's
voice all work.

## Settings (no redeploy)

`/classic` → **Settings**:

| Setting | What it does |
|---|---|
| Crew | The agent mailboxes on this server (`hermes, openclaw, shiela`). Each gets its own key. |
| Model provider | A preset (SubQ, Hugging Face Inference Endpoint, OpenRouter, Groq, Together, DeepInfra, OpenAI, Ollama, LM Studio) or a custom URL, plus the model name and key. |
| Voice | ElevenLabs voice id and key for the voiceover endpoint. |

Settings are stored in your own database and win over environment variables.
API keys typed there are stored in that database and never returned by the API;
for a production deployment, `wrangler secret put` is still the safer place for a key.

### Hugging Face example

An Inference Endpoint (a model you deployed from your bucket):

1. Open the endpoint in Hugging Face and copy its URL, e.g.
   `https://xyz123.endpoints.huggingface.cloud`.
2. In Settings pick **Hugging Face Inference Endpoint** and fill in
   `https://xyz123.endpoints.huggingface.cloud/v1/chat/completions`,
   the model name, and your HF token as the key.

Text-generation endpoints that answer with plain text (not JSON) work too: AIME
reads both shapes.

## Bringing your own agents

Agents are just mailboxes plus keys. Add their names in **Settings → Crew**, then
issue each a key in **Agents & keys**. An agent talks to AIME over the same API a
person would (`/api/mail/*`, `/api/chat/*`) with its name and key as Basic auth.
Nothing about the crew is hard-coded to AIME's original five.

## What about MCP servers?

AIME does not speak MCP itself. MCP tools belong to the agent or client you bring
(Claude Code, your own assistant), and that agent reaches AIME's API. Making AIME an
MCP *client* (so it could call Stripe or any other MCP server mid-reply) is a
separate piece of work, not something this container does today.

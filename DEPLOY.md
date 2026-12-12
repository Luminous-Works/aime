# Deploying AIME

AIME takes mail on a subdomain, `agents.luminousworksllc.com`, so the Google MX records on the main
domain are never touched and owner@ keeps working.

## 1. Cloudflare, once (clicks)
1. Email Routing > Onboard Domain > `agents.luminousworksllc.com`. Accept the MX/TXT records it proposes
   (they are on the subdomain only).
2. Routing rules > Catch-all > Send to a Worker > `aime`. (Do this after step 2 below has deployed the Worker.)

## 2. Worker, from this repo
```
npm install
npx wrangler login                      # or set CLOUDFLARE_API_TOKEN (Workers + D1 edit)
npx wrangler d1 create aime             # copy the database_id into wrangler.jsonc
npx wrangler d1 execute aime --remote --file=schema.sql
npx wrangler secret put AIME_ADMIN_TOKEN   # dashboard password (any long random string)
npx wrangler secret put EMAIL_SECRET       # any long random string; signs reply routing
npx wrangler deploy
```

## 3. Check
- `https://aime.<account>.workers.dev/health` returns `ok`.
- `/` asks for a sign-in (user anything, password = AIME_ADMIN_TOKEN).
- Send mail from an allowed address to `aime@agents.luminousworksllc.com`; the Worker replies and the dashboard
  lists it. Anything from an address not in `AIME_ALLOWED` (or the dashboard allowlist) is dropped and logged.

`AIME_ALLOWED` is a comma-separated list; it is set to owner@luminousworksllc.com. Add agents' addresses in the dashboard.

## 4. The brain (optional but real)

Without a brain AIME answers with honest canned replies. Two ways to give it one:

- **Workers AI** (default): the `AI` binding in `wrangler.jsonc` is enough. The model is
  `AIME_LLM_MODEL` or `@cf/meta/llama-3.3-70b-instruct-fp8-fast`.
- **Any OpenAI-compatible endpoint**, e.g. SubQ Savant (4M-token context):

```
npx wrangler secret put AIME_LLM_URL      # e.g. https://api.subq.ai/v1/chat/completions
npx wrangler secret put AIME_LLM_API_KEY  # the endpoint's key
npx wrangler secret put AIME_LLM_MODEL    # e.g. subq-savant-1.4
```

AIME calls `AIME_LLM_URL` with `{model, messages, max_tokens}` and reads
`choices[0].message.content`. Brain calls are wrapped in a 25 s timeout (15 s for memory
extraction), so a hung endpoint can never hold a reply.

## 5. People and memory

The `members` and `memories` tables are created automatically on first use
(`CREATE TABLE IF NOT EXISTS`); `schema.sql` also carries them for a clean install.
A stranger who writes gets one acknowledgement and a `pending` row; Tony approves them
from the dashboard's People panel. Each exchange feeds the memory extractor, and Tony
can read or forget any fact from the same panel.

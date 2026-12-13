# AIME: market analysis and positioning

Written 2026-12-13. Prices and product details below were read from vendor pages on that
day and are linked at the end. Market-size estimates I could not source live are marked
**(estimate)** and should be re-checked before any investor or partner document uses
them.

## 1. What AIME is, in market terms

AIME is not another AI writing assistant bolted onto an inbox. It is an **address that
answers mail on your behalf**:

- It has its own email address, so anyone can reach it from any client, with nothing to
  install.
- It is a **gatekeeper**: strangers get one acknowledgement; only people you approve
  reach you.
- It **remembers people** (facts about each correspondent, faded over time), so replies
  know who they are writing to.
- It **can act** through MCP connectors: read and send from your real inboxes (Gmail
  today), search, talk to other tools.
- It is a **crew manager** too: agent mailboxes, per-agent API keys, and a dashboard for
  all of it.

That combination - address, gate, memory, action - puts AIME at the intersection of two
markets that are usually sold separately: **AI email assistants** and **AI agents /
agent infrastructure**.

## 2. The email-assistant market

### Who is in it, and at what price (read 2026-12-13)

| Product | What it does | Price | Source |
|---|---|---|---|
| **Shortwave** | AI inbox for Gmail: assistant with intelligence levels, AI search, AI filters, summaries, memory, saved prompts, MCP connectors | $30 / $45 / $120 per seat per month (Business / Premier / Max) | shortwave.com/pricing |
| **Fyxer** | Drafts replies in your tone, sorts the inbox, learns from corrections. Drafts only: it does not send | Free (400 credits); Pro $37/mo annual or $49 monthly; Team $64/mo annual or $99 monthly; Enterprise custom | fyxer.com/pricing |
| **Cora** | Gmail/Workspace assistant: screens mail, drafts in your voice, twice-daily Brief. Cannot send | $20/mo annual (2 accounts) or $39/mo annual (unlimited); 7-day trial | cora.computer |
| **Superhuman** | Fast premium mail client with AI; enterprise focus | Not read (page did not return plan details) | superhuman.com/pricing |
| **Google Workspace + Gemini** | Gemini inside Gmail and the rest of Workspace | Workspace $7 / $14 / $22 per user per month; Gemini included to varying degrees | workspace.google.com/pricing |
| **Microsoft 365 Copilot** | Copilot in Outlook | Not read (page timed out); M365 Copilot is a per-user add-on | microsoft.com/microsoft-365/copilot |

### What that tells us

- **The floor is well above AIME's planned price.** The paid AI inboxes cluster at
  $20-$45 a month, and the power tiers at $99-$120. AIME Personal at $10 and Executive
  at $20 undercut every dedicated competitor; the $10 tier is cheaper than Workspace
  Standard, the $20 Executive is cheaper than Cora's cheapest plan.
- **Price is not the moat.** Cora and Fyxer both start near $20, and Google bundles Gemini
  into Workspace. AIME's edge has to be what it does, not what it costs.
- **Most competitors stop at drafting.** Fyxer and Cora explicitly do not send mail for
  you. AIME answers, sends, and gates - it acts. Shortwave is the closest on features and
  charges 3 to 6 times AIME's price.
- **The gate is rare.** None of the products read here is built around "only approved
  senders reach you". That is AIME's sharpest, most ownable claim, and it is the one a
  busy person with a public address feels immediately.

## 3. The agent-infrastructure market

AIME also sells to people who run AI agents: each agent gets a mailbox and a scoped key,
and mail is how agents and humans coordinate. Competitors here are agent frameworks and
mailbox providers rather than email clients, typically priced per seat or per usage.
AIME's angle is that it is the only one where the agent's mailbox is a real email
address with a real gate and memory, on infrastructure you can self-host.

## 4. Who to sell to, in order

1. **Solo founders, independent researchers and consultants with a public address.**
   High inbound volume, no assistant, and a real fear of missing an opportunity buried
   in spam. They feel the gate immediately. AIME Personal.
2. **Small teams and studios running agents** (like Luminous Works itself): several
   people, several agents, one inbox to manage. AIME Executive.
3. **Privacy- and control-minded professionals** - legal, medical-adjacent,
   researchers - who will not paste client mail into a cloud assistant but will run
   something they can self-host, bring their own model to, and audit.
4. **Developers building with agents**, who need a mailbox-per-agent with scoped keys.
5. **Small businesses** drowning in customer mail: the gate doubles as a triage and
   approval workflow.

Industries that fit first, by the shape of their mail: professional services
(consulting, agencies, freelancers), software and AI tooling, research and academia,
creative studios. Regulated industries (health, finance, legal) are later: they want
the self-hosted story but need compliance evidence before they buy.

## 5. Platforms and channels

- **Desktop first**: the Tauri app is the product surface; Windows today, macOS and
  Linux from the same shell.
- **Bring your own inbox**: Gmail/Workspace first (done today), then Outlook/Microsoft
  365 - it is where the enterprise and small-business mail is.
- **Bring your own model**: any OpenAI-compatible endpoint or a local model. This is a
  selling point to privacy buyers, not a detail.
- **Where to launch**: AI Lounge (the founders network already named in PITCH.md) first,
  then Product Hunt, Hacker News "Show HN", and developer channels for the agent angle.
  For the gatekeeper story, the strongest demo is a public address taking a stranger's
  mail and showing the one acknowledgement.

## 6. Positioning

The crowded claim is "AI that writes your emails faster". AIME should not fight there.
Its claim is control:

> **AIME: an assistant with an address. It answers for you, remembers who wrote, and
> only people you approve ever reach you.**

Supporting lines:
- *Your inbox, staffed.* (for volume)
- *The gatekeeper for your address.* (for privacy/attention)
- *A mailbox for every agent.* (for the crew/agent angle)

Against each competitor, one sentence:

- vs. Google/Microsoft bundled AI: *theirs assists inside their client; AIME is your
  own address, model and data, gated.*
- vs. Shortwave/Fyxer/Cora: *they draft; AIME answers, sends and decides who gets in -
  at a third of the price.*
- vs. generic agent frameworks: *your agents get real mailboxes with keys, memory and
  an approval gate.*

## 7. Risks

- **Google and Microsoft bundling** squeezes the "AI in your inbox" category. The answer
  is the angle they cannot easily copy: a separate gated address, self-hosted, model-
  agnostic.
- **AIME's gate can feel like a wall** to people who want everything. Make the
  approval flow one click.
- **Deliverability** (spam filters treating AIME's replies as automated mail) is an
  operational risk, not a market one, but it decides whether the product feels like it
  works.
- **The agent story is early**; don't let it blur the gatekeeper story that a normal
  buyer understands.

## 8. Open questions to answer next

- What is the actual size of the AI email assistant market? (Needs a live source; my
  figure would be an estimate.)
- Will Superhuman / Microsoft 365 Copilot pricing change the $20-$45 cluster?
- Is Outlook support a prerequisite for the first paying users, or does Gmail cover them?

## Sources (read 2026-12-13)

- Shortwave pricing: https://www.shortwave.com/pricing/
- Fyxer pricing: https://www.fyxer.com/pricing
- Cora: https://www.cora.computer/
- Google Workspace pricing: https://workspace.google.com/pricing.html
- Superhuman pricing: https://superhuman.com/pricing
- Microsoft 365 Copilot: https://www.microsoft.com/en-us/microsoft-365/copilot

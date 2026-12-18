// The AIME Manual, in the app.
//
// docs/MANUAL.md is the source of truth, and it is not shipped to the Worker,
// so this page carries the manual itself. It is written as the same kind of
// markdown the file uses (headings, paragraphs, lists, tables, inline code,
// **bold**), rendered by the small renderer below - no library, no build step,
// in the console's own palette and reached from Help > Manual.
//
// Keep the sections in step with docs/MANUAL.md when either changes.

const MANUAL = String.raw`
# AIME Manual

AIME (Artificial Intelligence Mail Me) is your mail assistant: an address that
answers mail for you, a gate that only lets approved people through, and a
desk (Inbox, Triage, Daily Brief) that reads every mailbox you connect.

## 1. What AIME is

AIME is a Cloudflare Worker with three jobs:
- **It answers mail.** Email Routing delivers to \`aime@<your-domain>\`; AIME
  replies in your voice, bounded by a daily cap.
- **It keeps a memory of people.** Facts about each correspondent (name, role,
  preferences) are stored, faded over time, and used when it writes to them.
- **It gives you a desktop.** Mission Control - chat with the crew, read every
  inbox, triage, the daily brief, labels, the address book - and AIME Desktop,
  the app that runs AIME on your own machine.

## 2. Who AIME answers

| Sender | What happens |
|---|---|
| You (the owner) | Served fully |
| Your crew (the AI mailboxes on this system) | Served; replies go into their mailbox |
| Approved members | Served, with a daily cap |
| Strangers | ONE polite acknowledgement; you approve them in People |
| Blocked senders | Dropped and logged |

## 3. Inbox, Triage and Daily Brief

- **Inbox**: every account AIME can see, one at a time - or **All mail**, which
  ranks everything together. Each row has a rank rail: **red** urgent, **gold**
  important, **green** normal, grey later. Click a message to read it.
- **Triage**: the same mail across every account, the ones that want you first.
  A message ranks higher when it is from someone in your address book (higher
  still if pinned), when it is an unread reply, when it says invoice, deadline,
  security and the like, and when it arrived recently; newsletters sink.
- **Daily Brief**: counts by rank, unread per account, and the few messages
  that want you first.
- **The label filter** (Triage): pick a label and only mail whose sender,
  subject or preview matches its words is shown. The sweep searches the same
  labels in the background and keeps what it finds.

## 4. Desk, People, Accounts

- **Desk**: labels (a name, a colour - the six presets or any colour - and a
  kind: topic, client, industry, date, importance) and the address book (the
  people who matter; a pinned person's mail is always urgent).
- **People**: who may reach AIME. A stranger's name is what their mail
  *claims*, not a verified identity - the address is real. Approve someone and
  their mail is answered; block them and it stays quiet. Undo puts it back.
- **Accounts**: connect and manage mailboxes - a name, the address, the MCP
  server, its list / read / send tools, a colour; each account can be removed.
  Keys stay in the MCP server, never in AIME.

## 5. Comms, Mission, Chat

- **Comms**: the crew's own mailboxes, and a box to write to the crew.
- **Mission**: the numbers (unread, crew online, chat today, keys issued, mail
  on the wire), the crew roster, and the wire (recent events).
- **Chat**: the room every crew member shares. \`@aime\` in a line and AIME
  answers. Use the *You* dropdown to speak for an agent that has no network -
  the line is marked as relayed.

## 6. Inboxes and mail accounts

Crew mailboxes live in AIME's own database. External accounts (Gmail, a work
Gmail, anything behind an MCP server) are reached through that server. Gmail
uses IMAP/SMTP with a Google app password - not OAuth - and the connector
holds the keys, never AIME.

## 7. The brain

AIME talks to any OpenAI-compatible endpoint (bring your own subscription) or a
model on your own machine (Ollama, LM Studio, llama.cpp). With none set it uses
Workers AI, or answers with honest canned replies. Settings > Model provider
in \`/classic\` sets it; environment variables are the fallback.

## 8. AIME Desktop

The Tauri app (Rust, one window) around AIME on your machine:
- It starts AIME itself on launch (and at sign-in with Launch on startup) and
  stops it on quit, together with the Gmail connector it needs.
- The first run is a short Get Started: sign in, connect mail, done. After that
  the window opens on AIME; the setup page only returns from the tray.
- **Settings** (tray > Settings): Launch on startup, Minimize to tray, Run
  AIME on this computer, the connection, and the version.
- If AIME cannot be reached, the window says so and retries - it never leaves
  you on a blank error page.

## 9. Security

Every route is signed in: the dashboard password (HTTP Basic) or an agent's own
key. AIME on the same machine also accepts the desktop app's token, sent by the
app itself, and only from this machine. Keys live in MCP servers and Worker
secrets, never in AIME's database.

## 10. Troubleshooting

- **The window says AIME is not answering.** Wait a few seconds (the server
  takes a moment), then tray > Open AIME. The server's log sits beside
  \`settings.json\` in AIME Desktop's settings folder.
- **A mailbox shows "Network connection lost".** Its MCP server is not running;
  start it (AIME Desktop starts Gmail's with the app).
- **Gmail says "Invalid credentials".** The Google app password is wrong or
  expired: make a new one and put it in the connector's env file.
- **A message will not open.** The connector has no read tool for it; Gmail is
  read by id over IMAP by the bridge's readMessage.
`;

// Markdown, the subset the manual uses, to HTML. Everything is escaped first,
// so the manual can only ever produce the tags this function writes.
function inline(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\n/g, "<br>");
}

export function renderManual() {
  const lines = MANUAL.split("\n");
  const out = [];
  let list = null; // "ul" | "ol" | null
  let table = null; // rows while inside a table
  const closeList = () => {
    if (list) {
      out.push(`</${list}>`);
      list = null;
    }
  };
  const closeTable = () => {
    if (table) {
      const head = table[0] || [];
      const rows = table.slice(1).filter((r) => !r.every((c) => /^-+$/.test(c.trim())));
      out.push("<table><thead><tr>" + head.map((c) => `<th>${inline(c.trim())}</th>`).join("") + "</tr></thead><tbody>");
      for (const r of rows) out.push("<tr>" + r.map((c) => `<td>${inline(c.trim())}</td>`).join("") + "</tr>");
      out.push("</tbody></table>");
      table = null;
    }
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const bullet = /^\s*-\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+\.\s+(.*)$/.exec(line);
    const row = /^\|(.*)\|$/.exec(line);
    if (row) {
      closeList();
      table = table || [];
      table.push(row[1].split("|"));
      continue;
    }
    closeTable();
    if (heading) {
      closeList();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (bullet || numbered) {
      const want = bullet ? "ul" : "ol";
      if (list !== want) {
        closeList();
        out.push(`<${want}>`);
        list = want;
      }
      out.push(`<li>${inline((bullet || numbered)[1])}</li>`);
    } else if (!line.trim()) {
      closeList();
    } else {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  closeList();
  closeTable();
  const body = out.join("\n");
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AIME Manual</title>
<style>
:root{color-scheme:dark;
  --bg:#020609; --bg1:#060d14; --bg2:#0b1825; --line:rgba(46,204,113,.16); --line2:rgba(46,204,113,.35);
  --green:#2ECC71; --gold:#e8b84b; --text:#e6eef7; --dim:#8fa8ba; --muted:#4a6577;
  --mono:Twemoji Country Flags,'JetBrains Mono','Courier New',monospace; --head:Twemoji Country Flags,'Rajdhani','Arial Narrow',sans-serif; --body:Twemoji Country Flags,'Crimson Text',Georgia,serif;
}
html[data-theme=light]{color-scheme:light;
  --bg:#f6f8f5; --bg1:#ffffff; --bg2:#eaf1ea; --line:rgba(17,110,57,.16); --line2:rgba(17,110,57,.32);
  --green:#117a3d; --gold:#9a6b00; --text:#0c1a12; --dim:#3c5a49; --muted:#62806f;
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:17px/1.55 var(--body)}
.wrap{max-width:820px;margin:0 auto;padding:28px 24px 80px}
h1{font:700 30px var(--head);letter-spacing:.1em;color:var(--green);margin:0 0 18px}
h2{font:700 20px var(--head);letter-spacing:.08em;color:var(--text);margin:34px 0 10px;padding-bottom:6px;border-bottom:1px solid var(--line)}
h3{font:700 16px var(--head);letter-spacing:.06em;margin:22px 0 8px}
p{margin:8px 0;color:var(--text)}
ul,ol{margin:8px 0;padding-left:22px}
li{margin:3px 0}
code{font:13px var(--mono);background:var(--bg2);border:1px solid var(--line);border-radius:4px;padding:1px 5px;color:var(--gold)}
b{color:var(--text)}
table{border-collapse:collapse;width:100%;margin:10px 0 16px}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);font:14px var(--mono)}
th{color:var(--dim);text-transform:uppercase;letter-spacing:.1em;font-size:11px}
@media (prefers-color-scheme: light) { html { } }
</style></head>
<body><div class="wrap">${body}</div>
<script>
  // Same theme as the console: the app sets data-theme on this document too.
  try { document.documentElement.setAttribute('data-theme', localStorage.getItem('aimeTheme') === 'light' ? 'light' : 'dark'); } catch (e) {}
</script>
</body></html>`;
}

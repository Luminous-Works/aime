// AIME - connectors. Turns another app's brain into AIME's long-term memory.
// The first connector is Obsidian: a vault is a folder of markdown notes, each note
// becomes facts tagged with the address they are about. Notes under Feedback/ and
// User/ become "profile" facts (they lead the prompt, see memory.renderFacts); the rest
// are ordinary facts. Facts keep their note path as source, so a re-import is deduped.
const MAX_NOTE_BYTES = 256 * 1024;
const MAX_FACTS_PER_NOTE = 6;

function fmType(md) {
  const fm = (String(md || "").match(/^---\n[\s\S]*?\n---/) || [""])[0];
  const m = fm.match(/^type:\s*(\w+)/m);
  return m ? m[1] : "";
}

// Drop what no reader wants: frontmatter, code fences, headings-only noise, wiki links.
// Markdown emphasis is stripped too, so a note's bold label does not become the "fact".
export function noteText(md) {
  let s = String(md || "").replace(/\r\n?/g, "\n");
  s = s.replace(/^---\n[\s\S]*?\n---\n?/, "");
  s = s.replace(/```[\s\S]*?```/g, " ");
  s = s.replace(/`[^`\n]*`/g, " ");
  s = s.replace(/!\[\[[^\]]*\]\]/g, " ");
  s = s.replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_, a, b) => (b || a));
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = s.replace(/^#{1,6}\s*/gm, "");
  s = s.replace(/^\s*>\s?/gm, "");
  s = s.replace(/^\s*[-*+]\s+/gm, "");
  s = s.replace(/^\s*\d+[.)]\s+/gm, "");
  s = s.replace(/\*{1,3}([^*\n]+)\*{1,3}/g, "$1");
  s = s.replace(/_{1,2}([^_\n]+)_{1,2}/g, "$1");
  s = s.replace(/[ \t]+/g, " ");
  s = s.replace(/\n\s*\n+/g, "\n");
  return s.trim();
}

// Frontmatter `type:` (user/feedback/project/reference) and the vault folder both say
// what a note is about. Profile facts are about the person and lead every prompt;
// feedback is how he wants work done, ranked just under them (see memory.factTier).
export function classifyNote(notePath, fmType = "", who = "The owner") {
  const p = String(notePath || "").toLowerCase();
  const t = String(fmType || "").toLowerCase();
  const isFeedback = t === "feedback" || /(^|\/)feedback\//.test(p);
  const isProfile = t === "user" || /(^|\/)user\//.test(p);
  if (isProfile) return { kind: "profile", topic: who };
  if (isFeedback) return { kind: "guidance", topic: who };
  if (t === "project" || /(^|\/)projects?\//.test(p)) return { kind: "note", topic: who + "'s project" };
  if (t === "reference" || /(^|\/)references?\//.test(p)) return { kind: "note", topic: who + "'s reference" };
  return { kind: "note", topic: who + "'s notes" };
}

const title = (notePath) => String(notePath || "").split("/").pop().replace(/\.md$/i, "").replace(/[_-]+/g, " ").trim();

// A sentence worth keeping: a fragment ("Prefers short replies") gets a subject, but a
// bare label ("How to apply:") is not a fact and is dropped.
function sentence(part, topic) {
  const t = part.replace(/\s+/g, " ").trim().replace(/^["'“”]+|["'“”]+$/g, "");
  if (!t || t.length < 15 || /^[\w\s-]{0,30}:$/.test(t)) return "";
  return /^(he|she|they|it|his|her|their|i|my)\b/i.test(t) ? t : topic + ": " + t;
}

/**
 * One markdown note -> candidate facts (not yet trimmed to the storage limit).
 * The first paragraph is the note's claim, so its first few sentences come first;
 * later lines are kept only when they are prose, not tables or stray fragments.
 */
export function noteToFacts(notePath, md, who) {
  const { kind, topic } = classifyNote(notePath, fmType(md), who);
  const t = title(notePath);
  const label = t ? t.charAt(0).toUpperCase() + t.slice(1) : topic;
  const body = noteText(md).slice(0, MAX_NOTE_BYTES);
  if (!body) return [];
  const out = [];
  const seen = new Set();
  const push = (s) => {
    const v = s.slice(0, 160).trim();
    const k = v.toLowerCase();
    if (v.length < 15 || seen.has(k)) return;
    seen.add(k);
    out.push(v);
  };
  for (const para of body.split(/\n+/)) {
    const sents = para.split(/(?<=[.!?])\s+/);
    for (const raw of sents) {
      // Tables, bars and links-only lines are not sentences.
      if (/[|]/.test(raw) || /^https?:\/\//i.test(raw)) continue;
      const s = sentence(raw, topic);
      if (!s) continue;
      push(label + " (" + kind + "): " + s);
      if (out.length >= MAX_FACTS_PER_NOTE) return out;
    }
  }
  return out;
}

// A vault is walked in the worker (no filesystem there): the client sends [{path, content}].
export function vaultToFacts(files, who) {
  const out = [];
  (Array.isArray(files) ? files : []).forEach((f) => {
    if (!f || !/\.md$/i.test(f.path || "")) return;
    noteToFacts(f.path, f.content, who).forEach((fact) => {
      const { kind } = classifyNote(f.path, fmType(f.content));
      out.push({ fact, source: kind === "note" ? "obsidian:" + f.path : kind });
    });
  });
  return out;
}

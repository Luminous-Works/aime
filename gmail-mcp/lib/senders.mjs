// Who fills an inbox, and how to make them stop. A copy of src/senders.js in AIME; change both.

/** The ways out a List-Unsubscribe header offers, best first (RFC 2369, RFC 8058). */
export function waysOut(list, post) {
  const out = {};
  for (const m of String(list || "").matchAll(/<\s*([^<>\s]+)\s*>/g)) {
    const u = m[1];
    if (/^https:\/\//i.test(u)) { if (!out.web) out.web = u; } else if (/^mailto:/i.test(u) && !out.mail) out.mail = u;
  }
  // "One-Click" means the sender has promised that a plain POST is enough.
  if (out.web && /List-Unsubscribe\s*=\s*One-Click/i.test(String(post || ""))) out.post = out.web;
  return out;
}

/** Messages (newest first) gathered by who wrote them. */
export function scanRows(messages) {
  const by = new Map();
  for (const m of messages) {
    const addr = String(m.addr || "").trim().toLowerCase();
    if (!addr) continue;
    let r = by.get(addr);
    if (!r) by.set(addr, (r = { addr, name: String(m.name || "").slice(0, 120), count: 0, ids: [], latest: m.at || "", subjects: [], out: {} }));
    r.count++;
    r.ids.push(String(m.id));
    if (r.subjects.length < 2 && m.subject) r.subjects.push(String(m.subject).slice(0, 120));
    // The newest letter's way out is the one that still works.
    if (!r.out.web && !r.out.mail) r.out = waysOut(m.list, m.post);
  }
  return [...by.values()];
}

/** A mailto: way out, as a letter to send. Only its address, subject and body count. */
export function mailtoLetter(link) {
  let u;
  try { u = new URL(link); } catch { return null; }
  if (u.protocol !== "mailto:") return null;
  const to = decodeURIComponent(u.pathname).trim();
  if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(to)) return null;
  const one = (k) => (u.searchParams.get(k) || "").replace(/[\r\n]+/g, " ").slice(0, 300);
  return { to, subject: one("subject") || "unsubscribe", body: one("body") || "unsubscribe" };
}

/** Is this an address on the open web, and not something on this network? */
export function publicHttps(link) {
  let u;
  try { u = new URL(link); } catch { return false; }
  const h = u.hostname.toLowerCase();
  return u.protocol === "https:" && !u.username && !u.password && (!u.port || u.port === "443") && h.includes(".") && !/^[\d.]+$/.test(h) && !h.startsWith("[") && !/\.(local|localhost|internal|lan|home|arpa)$/.test(h);
}

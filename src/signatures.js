// A signature for each mailbox. It is put into a letter while it is being
// written, where the owner can see and change it, never added at send time:
// what is shown is what goes. Kept in D1, so an update does not wipe it.

const MAX = 2000;

async function ensure(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS signatures (account TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
}

export async function allSignatures(db) {
  await ensure(db);
  const { results } = await db.prepare("SELECT account, body FROM signatures").all();
  return Object.fromEntries((results || []).map((r) => [r.account, r.body]));
}

export async function setSignature(db, account, body) {
  await ensure(db);
  const name = String(account || "").trim().toLowerCase();
  const text = String(body || "").replace(/\r\n/g, "\n").trim().slice(0, MAX);
  if (!name) return { ok: false, error: "which mailbox?" };
  if (!text) await db.prepare("DELETE FROM signatures WHERE account = ?").bind(name).run();
  else await db.prepare("INSERT OR REPLACE INTO signatures (account, body, updated_at) VALUES (?, ?, ?)").bind(name, text, new Date().toISOString()).run();
  return { ok: true, account: name, signature: text };
}

/** The letter with the mailbox's signature under it, once. */
export const signed = (body, sig) => {
  const text = String(body || "").trim();
  return !sig || text.endsWith(sig) ? text : text + "\n\n" + sig;
};

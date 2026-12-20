// AIME - whose AIME this is. Every install belongs to one owner; nothing in the
// code names anybody. The name and address saved in Settings win, then the
// deployment's own variables:
//   AIME_OWNER_NAME   "Ada Lovelace"
//   AIME_OWNER        ada@example.com   (else the first address in AIME_ALLOWED)
//   AIME_COMPANY      "Analytical Engines"   (optional)
//   AIME_DOMAIN       agents.example.com     (else agents.<the owner's domain>)
//   AIME_ADDRESS      the address AIME answers at   (else aime@<the domain>)
//   AIME_OWNER_HANDLE the owner's name in the chat room (else "owner")
import { rawSettings } from "./settings.js";

const clean = (v, max) => String(v == null ? "" : v).replace(/[\x00-\x1f<>]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const address = (v) => {
  const a = String(v || "").trim().toLowerCase();
  return /^[^\s@,;<>]+@[^\s@,;<>]+$/.test(a) ? a : "";
};

// Before an install has any address of its own. Never a real domain: mail to it goes nowhere.
export const NO_DOMAIN = "aime.invalid";

/** The owner as the environment and the saved settings describe them. Pure. */
export function ownerOf(env = {}, saved = {}) {
  const e = env || {}, s = saved || {};
  const fixed = address(e.AIME_OWNER) || address(String(e.AIME_ALLOWED || "").split(",")[0]);
  const email = address(s.owner_email) || fixed;
  const name = clean(s.owner_name || e.AIME_OWNER_NAME, 80);
  const company = clean(s.owner_company || e.AIME_COMPANY, 80);
  // The domain is where this install's mail lands: the deployment's business, so
  // an address typed in Settings never moves it.
  const domain = String(e.AIME_DOMAIN || "").trim().toLowerCase() || (fixed ? "agents." + fixed.split("@")[1] : NO_DOMAIN);
  const handle = /^[a-z][a-z0-9_-]{0,23}$/.test(String(e.AIME_OWNER_HANDLE || "")) ? e.AIME_OWNER_HANDLE : "owner";
  const mailbox = address(e.AIME_ADDRESS) || (domain === NO_DOMAIN ? "" : "aime@" + domain);
  return { name, first: name.split(" ")[0] || "", company, email, domain, handle, mailbox };
}

/** The same, with the saved settings read from this install's database. */
export async function getOwner(db, env = {}) {
  let saved = {};
  try { saved = await rawSettings(db); } catch (e) {}
  return ownerOf(env, saved);
}

/** Where long-term memory about the owner is kept when they have given no address. */
export const ownerMemoryAddress = (o) => o.email || o.handle + "@" + o.domain;

const SPELL = { glm: "GLM", chatgpt: "ChatGPT", openclaw: "OpenClaw" };
const list = (names) => names.map((n) => SPELL[n] || n.charAt(0).toUpperCase() + n.slice(1)).join(", ");
export const crewWords = (agents) => (Array.isArray(agents) && agents.length ? list(agents) : "");

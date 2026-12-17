// AIME - is this letter really from the address it names?
//
// Anyone can type any name on an envelope. Cloudflare checks SPF, DKIM and DMARC
// before our Worker runs and puts its findings on top of the letter:
//   Authentication-Results: mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass
// Only the FIRST such header counts, and only when it is Cloudflare's: a sender
// can write as many of their own as they like, but not above that one.
import { canonicalAddress } from "./core.js";

const domain = (a) => { const s = canonicalAddress(a); return s.includes("@") ? s.slice(s.lastIndexOf("@") + 1) : ""; };
const within = (d, of) => Boolean(d && of) && (d === of || of.endsWith("." + d) || d.endsWith("." + of));

function findings(headers) {
  const list = (Array.isArray(headers) ? headers : []).filter((h) => String(h.key || "").toLowerCase() === "authentication-results");
  if (!list.length) return null;
  const v = String(list[0].value || "").replace(/\([^)]*\)/g, " ").toLowerCase().trim();
  if (!/^mx\.cloudflare\.net\s*;/.test(v)) return null;
  const out = { spf: "", dkim: [], dmarc: "" };
  for (const part of v.split(";").slice(1)) {
    const m = /^\s*(spf|dkim|dmarc)=([a-z]+)/.exec(part);
    if (!m) continue;
    if (m[1] === "dkim") out.dkim.push({ result: m[2], d: (/header\.(?:d|i)=@?([a-z0-9.-]+)/.exec(part) || [])[1] || "" });
    else if (!out[m[1]]) out[m[1]] = m[2];
  }
  return out;
}

/**
 * "verified": the address is proven.
 * "failed":   checked, and not proven. Treat it as nobody.
 * "unchecked": no findings came with it (a local test, never a sender's doing).
 * `ours` is the bounce address our own sending uses, where only the From counts.
 */
export function senderVerdict({ headers, envelope, from, ours = "" }) {
  const f = findings(headers);
  if (!f) return "unchecked";
  const name = canonicalAddress(from), env = canonicalAddress(envelope);
  // Two names on one letter: whichever we believed, the other could be the lie.
  if (!name || (env !== name && env !== ours)) return "failed";
  if (f.dmarc === "pass") return "verified";
  // A domain that publishes no DMARC rule: its own SPF or signature must vouch.
  if (f.dmarc && f.dmarc !== "none") return "failed";
  if (f.spf === "pass" && env === name) return "verified";
  return f.dkim.some((k) => k.result === "pass" && within(k.d, domain(name))) ? "verified" : "failed";
}

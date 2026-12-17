// LazyLeads Partner links. A link to a HindSited report can carry a signed "?lp=" code that tells HindSited
// who to alert (once) when the prospect opens the report. Only this server can make the code (it needs the shared
// secret); HindSited checks it, and only accepts it for the one website it was made for.
// Same format as HindSited's netlify/lib/report-view-webhook.mjs: "v1." + base64url(JSON {to,biz,h,t}) + "." + HMAC.
import crypto from "node:crypto";

const EMAIL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,190}\.[a-z]{2,}$/i;
const clean = (s, n) => String(s || "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
export const isEmail = (v) => EMAIL.test(String(v || ""));
const mac = (body, secret) => crypto.createHmac("sha256", secret).update("hs-partner-v1." + body).digest("base64url");

export function signPartner({ to, biz, host, now = Date.now(), free = false }, secret) {
  if (!secret || secret.length < 24 || !isEmail(to) || !host) return "";
  const body = Buffer.from(JSON.stringify({ to: String(to).toLowerCase(), biz: clean(biz, 80), h: String(host).toLowerCase(), t: now, ...(free ? { f: 1 } : {}) })).toString("base64url");
  return `v1.${body}.${mac(body, secret)}`;
}

// Adds ?lp= to a HindSited "?scan=" link. Returns the link unchanged when there is nothing valid to add.
export function withPartner(fullScanUrl, { to, biz, secret, now = Date.now(), free = false } = {}) {
  let u; try { u = new URL(fullScanUrl); } catch { return fullScanUrl; }
  const target = u.searchParams.get("scan"); let host = "";
  try { host = new URL(target).hostname.replace(/^www\./i, ""); } catch { return fullScanUrl; }
  const lp = signPartner({ to, biz, host: host.toLowerCase().replace(/^www\./, ""), now, free }, secret);
  if (!lp) return fullScanUrl;
  u.searchParams.set("lp", lp);
  return u.toString();
}

// LazyLeads -> HindSited proof: asks HindSited's mini-audit what is costing a business customers.
// POST /api/ll-audit {url}  (owner key or invite code, same as every LazyLeads call)
// The shared secret never leaves the server: the browser talks to this function, this function talks to HindSited.
// Cost to the user: free for a site they already scanned in the last 30 days (that scan paid for the proof,
// and re-asks for the speed score are free); otherwise it uses one scan.
import { authorize, quotaLeft, recordUse, scannedRecently, J } from "../lib/access.mjs";
import { normalizeUrl } from "../lib/guard.mjs";
import { withPartner, isEmail } from "../lib/partner.mjs";
import { recordMarket } from "../lib/market.mjs";

const env = (k) => (typeof Netlify !== "undefined" && Netlify.env ? Netlify.env.get(k) : process.env[k]) || "";
export const hindsitedBase = () => (env("HINDSITED_BASE") || "https://hindsited.com").replace(/\/+$/, "");

// Only these fields are passed on to the browser, trimmed to sane sizes.
const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
const SEVERITIES = ["high", "medium", "low"];
// The phone picture HindSited took of their homepage: only a well-formed address on hindsited.com gets through.
const SHOT_URL = /^https:\/\/(?:www\.)?hindsited\.com\/shot\/[a-f0-9]{24}\.jpg$/i;
const cleanShot = (s) => {
  if (!s || typeof s !== "object") return { state: "none" };
  const u = str(s.url, 120);
  if (s.state === "done" && SHOT_URL.test(u)) return { state: "done", url: u, at: str(s.at, 40) };
  return { state: s.state === "pending" ? "pending" : s.state === "done" || s.state === "error" ? "error" : "none" };
};
export function cleanAudit(d) {
  if (!d || typeof d !== "object") return null;
  const num = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : null);
  const tri = (v) => (v === true ? true : v === false ? false : null);
  const full = str(d.fullScanUrl, 600);
  return {
    url: str(d.url, 400), finalUrl: str(d.finalUrl, 400), reachable: d.reachable !== false,
    mobileSpeedScore: num(d.mobileSpeedScore), speedPending: d.speedPending === true, hasDmarc: tri(d.hasDmarc),
    emailAuth: d.emailAuth && typeof d.emailAuth === "object" ? {
      domain: str(d.emailAuth.domain, 120), provider: str(d.emailAuth.provider, 20) || null, receivesEmail: tri(d.emailAuth.receivesEmail),
      hasSpf: tri(d.emailAuth.hasSpf), hasDmarc: tri(d.emailAuth.hasDmarc), dmarcPolicy: str(d.emailAuth.dmarcPolicy, 20) || null,
    } : null,
    platform: str(d.platform, 30) || null, thinHtml: d.thinHtml === true,
    topIssues: (Array.isArray(d.topIssues) ? d.topIssues : []).slice(0, 5).map((i) => ({
      rule: str(i && i.rule, 40), category: str(i && i.category, 30), severity: SEVERITIES.includes(i && i.severity) ? i.severity : "low",
      plainEnglish: str(i && i.plainEnglish, 160), evidence: str(i && i.evidence, 160), emailHook: str(i && i.emailHook, 400),
    })).filter((i) => i.rule && i.plainEnglish),
    looks: d.looks && Number.isFinite(d.looks.score) ? { score: num(d.looks.score), label: str(d.looks.label, 30), issues: (Array.isArray(d.looks.issues) ? d.looks.issues : []).slice(0, 3).map((x) => str(x, 100)).filter(Boolean) } : null,
    issueCount: Number.isFinite(d.issueCount) ? d.issueCount : 0,
    fullScanUrl: /^https:\/\/(?:www\.)?hindsited\.com\//i.test(full) ? full : "",
    quickUrl: /^https:\/\/(?:www\.)?hindsited\.com\/q\/[a-f0-9]{24}$/i.test(str(d.quickUrl, 80)) ? str(d.quickUrl, 80) : "",
    shot: cleanShot(d.shot),
    checkedAt: str(d.checkedAt, 40), cached: d.cached === true,
  };
}

export async function askHindsited(url, { fetcher = fetch, timeoutMs = 9500 } = {}) {
  const secret = env("LAZYLEADS_SHARED_SECRET");
  if (!secret || secret.length < 24) return { ok: false, status: 503, error: "The HindSited link isn't set up on the server yet." };
  let r;
  try {
    r = await fetcher(hindsitedBase() + "/api/mini-audit", { method: "POST", headers: { "content-type": "application/json", "x-lazyleads-secret": secret }, body: JSON.stringify({ url }), signal: AbortSignal.timeout(timeoutMs) });
  } catch { return { ok: false, status: 504, error: "HindSited took too long to answer. Try again in a minute." }; }
  const j = await r.json().catch(() => null);
  if (r.status === 404) return { ok: false, status: 503, error: "HindSited doesn't recognise this server yet (the shared secret doesn't match)." };
  if (r.status === 400) return { ok: false, status: 400, error: (j && typeof j.error === "string" && j.error.slice(0, 160)) || "HindSited couldn't check that address." };
  if (!r.ok || !j) return { ok: false, status: 502, error: "HindSited couldn't check that site right now." };
  const audit = cleanAudit(j);
  return audit ? { ok: true, audit } : { ok: false, status: 502, error: "HindSited sent back something unreadable." };
}

export default async (req) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  const auth = await authorize(req);
  if (!auth.ok) return J({ error: auth.error }, auth.status);
  let body; try { body = await req.json(); } catch { return J({ error: "Bad request." }, 400); }
  let u; try { u = normalizeUrl(body && body.url); } catch { return J({ error: "That isn't a website address LazyLeads can check." }, 400); }
  const free = scannedRecently(auth, u.hostname);
  if (!free && quotaLeft(auth) <= 0) return J({ error: "You've used all your scans for this month.", quota: auth.quota }, 429);
  const res = await askHindsited(u.href);
  if (!res.ok) return J({ error: res.error }, res.status);
  const out = { ...res.audit, charged: !free };
  // anonymous market totals (city + type of business, counts only; see lib/market.mjs). Only when the app says which market this lead is in.
  if (body && body.market && typeof body.market === "object" && (auth.role === "user" || auth.role === "owner")) await recordMarket({ city: body.market.city, region: body.market.region, cat: body.market.cat }, u.hostname, res.audit);
  // Hot Lead alert: if the user asked to be told when the prospect opens the report, sign the link for this one website.
  const notify = body && typeof body.notify === "string" ? body.notify.trim() : "";
  if (notify && isEmail(notify) && out.fullScanUrl) { const signed = withPartner(out.fullScanUrl, { to: notify, biz: body.biz, secret: env("LAZYLEADS_SHARED_SECRET"), free: auth.role === "user" && auth.tier === "free" }); out.partnerLink = signed !== out.fullScanUrl; out.fullScanUrl = signed; }
  if (auth.role === "user") out.quota = free ? auth.quota : await recordUse(auth, 1, new Date(), u.hostname).catch(() => auth.quota);
  return J(out);
};

export const config = { path: "/api/ll-audit", method: "POST" };

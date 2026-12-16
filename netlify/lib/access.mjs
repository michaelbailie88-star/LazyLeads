// LazyLeads access control: one owner key (Michael) plus invite codes with a monthly scan quota.
// Codes live in Netlify Blobs. Everything fails closed: no key configured = no owner access,
// no store available = codes are refused (the owner key keeps working).
import crypto from "node:crypto";

const env = (k) => (typeof Netlify !== "undefined" && Netlify.env ? Netlify.env.get(k) : process.env[k]) || "";
export const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

let override = null;
export const __setStore = (s) => { override = s; }; // tests only
async function store() {
  if (override) return override;
  const { getStore } = await import("@netlify/blobs");
  return getStore({ name: "ll-codes", consistency: "strong" });
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
export const CODE_RE = /^LL-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
export const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);
export const normCode = (s) => String(s || "").trim().toUpperCase();
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();

export function isOwner(key) {
  const want = env("LAZYLEADS_KEY");
  if (!want || want.length < 12) return false;
  return crypto.timingSafeEqual(sha(key || ""), sha(want));
}
export const ownerConfigured = () => env("LAZYLEADS_KEY").length >= 12;

// Plans. tier "free" = the trial (1 search ever, the city only); "starter"/"growth"/"pro" = paid: a monthly pool of searches for each
// distance (city, 10, 25 and 50 km; a province or country search draws from the 50 km pool) plus a monthly scan cap.
// Codes with no tier field are grandfathered ("legacy"): their own scan limit, unlimited searches.
export const SCOPES = ["city", "10", "25", "50"];
export const PLANS = {
  starter: { label: "Starter", scans: 50, pools: { city: 20, "10": 15, "25": 10, "50": 5 }, priceCents: 1900, price: "$19/month" },
  growth: { label: "Growth", scans: 127, pools: { city: 34, "10": 26, "25": 17, "50": 8 }, priceCents: 3600, price: "$36/month" },
  pro: { label: "Pro", scans: 150, pools: { city: 40, "10": 30, "25": 20, "50": 10 }, priceCents: 3900, price: "$39/month" },
};
export const poolTotal = (plan) => SCOPES.reduce((n, k) => n + (plan.pools[k] || 0), 0);
// Which pool a search draws from. A radius is rounded up to the next distance; a province or country search uses the widest pool.
export const bucketOf = (sc, wide) => (wide ? "50" : !sc || sc === "city" ? "city" : +sc <= 10 ? "10" : +sc <= 25 ? "25" : "50");
export const FREE_SEARCHES = 1, SEARCH_REPEAT_MS = 10 * 60 * 1000;
export const tierOf = (r) => (r && PLANS[r.tier] ? r.tier : r && r.tier === "free" ? "free" : "legacy");
const limitOf = (r) => (PLANS[tierOf(r)] ? PLANS[tierOf(r)].scans : r.limit);
// Free: 1 search ever. Paid: this month's use against each distance's pool (resets with the month, like scans). Legacy: unlimited.
export function searchInfo(r, now = new Date()) {
  const t = tierOf(r);
  if (PLANS[t]) {
    const live = r.sMonth === monthKey(now) && r.sUsed ? r.sUsed : {}, by = {};
    for (const k of SCOPES) by[k] = { used: Math.min(live[k] || 0, PLANS[t].pools[k]), limit: PLANS[t].pools[k] };
    return { used: SCOPES.reduce((n, k) => n + by[k].used, 0), limit: poolTotal(PLANS[t]), monthly: true, by };
  }
  return { used: r.searches || 0, limit: t === "free" ? FREE_SEARCHES : null };
}

const view = (code, r, now = new Date()) => ({
  code, label: r.label || "", tier: tierOf(r), searches: r.searches || 0, limit: limitOf(r), used: r.month === monthKey(now) ? r.used : 0, month: monthKey(now),
  owner: r.owner === true, revoked: !!r.revoked, expiresAt: r.expiresAt || null, createdAt: r.createdAt, lastUsed: r.lastUsed || null, firstSeenAt: r.firstSeenAt || null, lastSeenAt: r.lastSeenAt || null,
  totalUsed: (r.totalUsed || 0), note: r.note || "", currency: r.currency || null,
});

async function readCode(code) {
  const s = await store();
  const r = await s.get(code, { type: "json" });
  return { s, r };
}

// Who is calling? Returns {ok, role, code?, rec?, status?, error?}. Does not consume quota.
export async function authorize(req, now = new Date()) {
  const key = req.headers.get("x-ll-key") || "";
  if (key) {
    if (!ownerConfigured()) return { ok: false, status: 503, error: "LAZYLEADS_KEY is not set on the server." };
    return isOwner(key) ? { ok: true, role: "owner" } : { ok: false, status: 401, error: "Wrong key." };
  }
  const code = normCode(req.headers.get("x-ll-code"));
  if (!code) return { ok: false, status: 401, error: "Enter your access code." };
  if (!CODE_RE.test(code)) return { ok: false, status: 401, error: "That access code isn't valid." };
  let got;
  try { got = await readCode(code); } catch { return { ok: false, status: 503, error: "Access service unavailable. Try again shortly." }; }
  const r = got.r;
  if (!r) return { ok: false, status: 401, error: "That access code isn't valid." };
  if (r.revoked) return { ok: false, status: 403, error: "This access code has been paused." };
  if (r.expiresAt && new Date(r.expiresAt) < now) return { ok: false, status: 403, error: "This access code has expired." };
  // A code the owner marked as his own (admin page) gets the owner role: no scan or search limits, no plan locks. The flag can only be set with the owner key.
  if (r.owner === true) return { ok: true, role: "owner", code, label: r.label || "Owner" };
  const v = view(code, r, now);
  return { ok: true, role: "user", code, rec: r, quota: { used: v.used, limit: v.limit, month: v.month }, label: r.label || "", tier: tierOf(r), search: searchInfo(r, now) };
}
export const quotaLeft = (a) => (a.role === "owner" ? Infinity : Math.max(0, a.quota.limit - a.quota.used));

// host (optional): the site that was scanned. It's remembered so the HindSited proof for that same site
// (/api/ll-audit, and its follow-up checks for the speed score) doesn't cost a second scan.
export async function recordUse(auth, n = 1, now = new Date(), host = "") {
  if (auth.role !== "user") return null;
  const { s, r } = await readCode(auth.code);
  if (!r) return null;
  const mk = monthKey(now);
  if (r.month !== mk) { r.month = mk; r.used = 0; }
  r.used += n; r.totalUsed = (r.totalUsed || 0) + n; r.lastUsed = now.toISOString();
  const hk = hostKey(host);
  if (hk) r.scanned = [{ h: hk, at: now.toISOString() }, ...(Array.isArray(r.scanned) ? r.scanned : []).filter((x) => x && x.h !== hk)].slice(0, SCANNED_KEEP);
  await s.setJSON(auth.code, r);
  return { used: r.used, limit: limitOf(r), month: mk };
}
export const SCANNED_KEEP = 200, SCANNED_DAYS = 30;
export const hostKey = (h) => String(h || "").trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "").slice(0, 120);
// Was this site scanned (and paid for) by this code in the last 30 days?
export function scannedRecently(auth, host, now = new Date()) {
  if (auth.role === "owner") return true;
  const hk = hostKey(host), list = auth.rec && Array.isArray(auth.rec.scanned) ? auth.rec.scanned : [];
  return !!hk && list.some((x) => x && x.h === hk && now - new Date(x.at) < SCANNED_DAYS * 864e5);
}

// ---------- who has actually opened the app (feeds the owner's stats). Only dates are kept, written at most once an hour per code.
export const SEEN_EVERY_MS = 60 * 60 * 1000;
export async function recordSeen(auth, now = new Date()) {
  if (!auth || auth.role !== "user") return false;
  const { s, r } = await readCode(auth.code);
  if (!r) return false;
  if (r.firstSeenAt && r.lastSeenAt && now - new Date(r.lastSeenAt) < SEEN_EVERY_MS) return false;
  if (!r.firstSeenAt) r.firstSeenAt = now.toISOString();
  r.lastSeenAt = now.toISOString();
  await s.setJSON(auth.code, r);
  return true;
}

// ---------- searches (the free trial allows FREE_SEARCHES; paid plans have a monthly pool per distance; legacy codes are unlimited)
// bucket = the distance pool this search draws from (see bucketOf). Without one, a paid code is checked against its monthly total.
export function searchAllowed(auth, bucket) {
  if (auth.role !== "user") return true;
  const q = auth.search;
  if (q.by && SCOPES.includes(bucket)) return q.by[bucket].used < q.by[bucket].limit;
  return q.limit == null || q.used < q.limit;
}
// Counts one search, unless it repeats the same search at the same distance within 10 minutes (switching place, retrying).
export async function recordSearch(auth, fp, now = new Date(), bucket = "city") {
  if (auth.role !== "user") return null;
  const { s, r } = await readCode(auth.code);
  if (!r) return null;
  const b = SCOPES.includes(bucket) ? bucket : "city";
  const same = fp && r.lastSearchFp === fp && (r.lastSearchBucket || b) === b && r.lastSearchAt && now - new Date(r.lastSearchAt) < SEARCH_REPEAT_MS;
  if (!same) {
    r.searches = (r.searches || 0) + 1;
    if (PLANS[tierOf(r)]) {
      const mk = monthKey(now);
      if (r.sMonth !== mk) { r.sMonth = mk; r.sUsed = {}; }
      r.sUsed[b] = (r.sUsed[b] || 0) + 1;
    }
  }
  r.lastSearchFp = String(fp || "").slice(0, 120); r.lastSearchBucket = b; r.lastSearchAt = now.toISOString();
  await s.setJSON(auth.code, r);
  return { ...searchInfo(r, now), counted: !same, bucket: b };
}

// ---------- billing (called by the Stripe webhook only)
export async function setTier(code, { tier, currency, stripeCustomer, stripeSub }) {
  code = normCode(code);
  if (!CODE_RE.test(code) || !(tier === "free" || PLANS[tier])) return null;
  const { s, r } = await readCode(code);
  if (!r) return null;
  r.tier = tier;
  if (currency === "cad" || currency === "usd") r.currency = currency;
  if (stripeCustomer) r.stripeCustomer = String(stripeCustomer).slice(0, 80);
  if (stripeSub) r.stripeSub = String(stripeSub).slice(0, 80);
  r.tierChangedAt = new Date().toISOString();
  await s.setJSON(code, r);
  return view(code, r);
}
export async function findCodeBySub(sub) {
  if (!sub) return null;
  const s = await store();
  const { blobs } = await s.list();
  for (const b of blobs || []) { const r = await s.get(b.key, { type: "json" }); if (r && r.stripeSub === sub) return b.key; }
  return null;
}

// ---------- admin operations (caller must already be verified as owner)
const clampLimit = (n) => Math.max(0, Math.min(5000, Math.round(Number(n) || 0)));
export async function createCode({ label = "", limit = 100, expiresAt = null, note = "", tier = "" } = {}, now = new Date()) {
  const s = await store();
  for (let i = 0; i < 8; i++) {
    const pick = () => Array.from({ length: 4 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("");
    const code = `LL-${pick()}-${pick()}`;
    if (await s.get(code, { type: "json" })) continue;
    const rec = { label: String(label).slice(0, 60), limit: clampLimit(limit), used: 0, month: monthKey(now), totalUsed: 0, revoked: false, expiresAt: expiresAt || null, createdAt: now.toISOString(), note: String(note).slice(0, 200) };
    if (tier === "free") rec.tier = "free";
    await s.setJSON(code, rec);
    return view(code, rec, now);
  }
  throw new Error("Could not generate a unique code.");
}
export async function peekCode(code) { // read-only: does this code exist and is it usable? (used by the request-access flow)
  code = normCode(code);
  if (!CODE_RE.test(code)) return null;
  const { r } = await readCode(code);
  return r ? { revoked: !!r.revoked, expired: !!(r.expiresAt && new Date(r.expiresAt) < new Date()) } : null;
}
// Is this code still usable, and on which plan? (read-only; used by the weekly email job)
export async function accountStatus(code) {
  code = normCode(code);
  if (!CODE_RE.test(code)) return null;
  const { r } = await readCode(code);
  return r ? { tier: tierOf(r), revoked: !!r.revoked, expired: !!(r.expiresAt && new Date(r.expiresAt) < new Date()) } : null;
}
export async function listCodes(now = new Date()) {
  const s = await store();
  const { blobs } = await s.list();
  const out = [];
  for (const b of blobs || []) { const r = await s.get(b.key, { type: "json" }); if (r) out.push(view(b.key, r, now)); }
  return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
export async function updateCode(code, patch, now = new Date()) {
  code = normCode(code);
  const { s, r } = await readCode(code);
  if (!r) return null;
  if ("label" in patch) r.label = String(patch.label).slice(0, 60);
  if ("limit" in patch) r.limit = clampLimit(patch.limit);
  if ("revoked" in patch) r.revoked = !!patch.revoked;
  if ("owner" in patch) r.owner = !!patch.owner; // only the admin page (owner key) can send this; see authorize()
  if ("expiresAt" in patch) r.expiresAt = patch.expiresAt || null;
  if ("note" in patch) r.note = String(patch.note).slice(0, 200);
  if (patch.resetUsage) { r.used = 0; r.month = monthKey(now); }
  await s.setJSON(code, r);
  return view(code, r, now);
}
export async function deleteCode(code) {
  code = normCode(code);
  if (!CODE_RE.test(code)) return false;
  const s = await store(); await s.delete(code); return true;
}

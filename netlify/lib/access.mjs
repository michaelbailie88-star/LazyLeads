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

// Plans. tier "free" = the trial (1 search ever); "starter"/"pro" = paid (unlimited searches, monthly scan cap).
// Codes with no tier field are grandfathered ("legacy"): their own scan limit, unlimited searches.
export const PLANS = { starter: { label: "Starter", scans: 50, priceCents: 1900, price: "$19/month" }, pro: { label: "Pro", scans: 300, priceCents: 4900, price: "$49/month" } };
export const FREE_SEARCHES = 1, SEARCH_REPEAT_MS = 10 * 60 * 1000;
export const tierOf = (r) => (r && PLANS[r.tier] ? r.tier : r && r.tier === "free" ? "free" : "legacy");
const limitOf = (r) => (PLANS[tierOf(r)] ? PLANS[tierOf(r)].scans : r.limit);
export const searchInfo = (r) => ({ used: r.searches || 0, limit: tierOf(r) === "free" ? FREE_SEARCHES : null });

const view = (code, r, now = new Date()) => ({
  code, label: r.label || "", tier: tierOf(r), searches: r.searches || 0, limit: limitOf(r), used: r.month === monthKey(now) ? r.used : 0, month: monthKey(now),
  revoked: !!r.revoked, parent: r.parent || null, expiresAt: r.expiresAt || null, createdAt: r.createdAt, lastUsed: r.lastUsed || null, firstSeenAt: r.firstSeenAt || null, lastSeenAt: r.lastSeenAt || null,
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
  let eff = r;
  if (r.parent) { // a team seat: it works only while its owner's code is live and on Pro, and it draws on the owner's monthly scans
    const pr = await got.s.get(r.parent, { type: "json" }).catch(() => null);
    if (!pr || pr.revoked || (pr.expiresAt && new Date(pr.expiresAt) < now) || tierOf(pr) !== "pro") return { ok: false, status: 403, error: "This team seat is paused. It needs its owner's Pro plan." };
    eff = { ...r, tier: pr.tier, limit: pr.limit, used: pr.used, month: pr.month, currency: pr.currency };
  }
  const v = view(code, eff, now);
  return { ok: true, role: "user", code, rec: eff, seat: !!r.parent, quota: { used: v.used, limit: v.limit, month: v.month }, label: r.label || "", tier: tierOf(eff), search: searchInfo(eff) };
}
export const quotaLeft = (a) => (a.role === "owner" ? Infinity : Math.max(0, a.quota.limit - a.quota.used));

// host (optional): the site that was scanned. It's remembered so the HindSited proof for that same site
// (/api/ll-audit, and its follow-up checks for the speed score) doesn't cost a second scan.
export async function recordUse(auth, n = 1, now = new Date(), host = "") {
  if (auth.role !== "user") return null;
  const { s, r } = await readCode(auth.code);
  if (!r) return null;
  const mk = monthKey(now);
  const pool = r.parent ? await s.get(r.parent, { type: "json" }).catch(() => null) : null; // a team seat's scans count against its owner's month
  const q = pool || r;
  if (q.month !== mk) { q.month = mk; q.used = 0; }
  q.used += n; q.totalUsed = (q.totalUsed || 0) + n; q.lastUsed = now.toISOString();
  if (q !== r) { r.totalUsed = (r.totalUsed || 0) + n; r.lastUsed = now.toISOString(); }
  const hk = hostKey(host);
  if (hk) r.scanned = [{ h: hk, at: now.toISOString() }, ...(Array.isArray(r.scanned) ? r.scanned : []).filter((x) => x && x.h !== hk)].slice(0, SCANNED_KEEP);
  await s.setJSON(auth.code, r);
  if (q !== r) await s.setJSON(r.parent, q);
  return { used: q.used, limit: limitOf(q), month: mk };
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

// ---------- searches (the free trial allows FREE_SEARCHES; paid and legacy codes are unlimited)
export const searchAllowed = (auth) => auth.role !== "user" || auth.search.limit == null || auth.search.used < auth.search.limit;
// Counts one search, unless it repeats the same search within 10 minutes (switching place, retrying).
export async function recordSearch(auth, fp, now = new Date()) {
  if (auth.role !== "user") return null;
  const { s, r } = await readCode(auth.code);
  if (!r) return null;
  const same = fp && r.lastSearchFp === fp && r.lastSearchAt && now - new Date(r.lastSearchAt) < SEARCH_REPEAT_MS;
  if (!same) r.searches = (r.searches || 0) + 1;
  r.lastSearchFp = String(fp || "").slice(0, 120); r.lastSearchAt = now.toISOString();
  await s.setJSON(auth.code, r);
  return { ...searchInfo(r), counted: !same };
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
// ---------- team seats (Pro): the owner of a Pro code can give up to SEATS_MAX teammates their own code. Seats share the owner's scan pool.
export const SEATS_MAX = 3;
export async function listSeats(parentCode) {
  const { s, r } = await readCode(parentCode); if (!r) return [];
  const out = [];
  for (const c of Array.isArray(r.seats) ? r.seats : []) { const x = await s.get(c, { type: "json" }); if (x && x.parent === parentCode) out.push({ code: c, label: x.label || "", createdAt: x.createdAt, lastSeenAt: x.lastSeenAt || null, revoked: !!x.revoked }); }
  return out;
}
export async function addSeat(parentCode, label, now = new Date()) {
  const { s, r } = await readCode(parentCode);
  if (!r || r.parent || tierOf(r) !== "pro") return { error: "Team seats come with the Pro plan.", status: 403 };
  const seats = (Array.isArray(r.seats) ? r.seats : []);
  if (seats.length >= SEATS_MAX) return { error: `A Pro plan has up to ${SEATS_MAX} team seats.`, status: 400 };
  const name = String(label || "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 40);
  if (!name) return { error: "Give the seat a name, like the teammate's first name.", status: 400 };
  const c = await createCode({ label: name, limit: 0, expiresAt: r.expiresAt || null, note: "Team seat of " + parentCode }, now);
  const seat = await s.get(c.code, { type: "json" }); seat.parent = parentCode; await s.setJSON(c.code, seat);
  r.seats = [...seats, c.code]; await s.setJSON(parentCode, r);
  return { seat: { code: c.code, label: name, createdAt: seat.createdAt, lastSeenAt: null, revoked: false } };
}
export async function removeSeat(parentCode, code) {
  code = normCode(code);
  const { s, r } = await readCode(parentCode); if (!r || !(r.seats || []).includes(code)) return false;
  const x = await s.get(code, { type: "json" });
  if (x && x.parent === parentCode) await s.delete(code);
  r.seats = r.seats.filter((c) => c !== code); await s.setJSON(parentCode, r);
  return true;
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

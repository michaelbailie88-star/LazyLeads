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

const view = (code, r, now = new Date()) => ({
  code, label: r.label || "", limit: r.limit, used: r.month === monthKey(now) ? r.used : 0, month: monthKey(now),
  revoked: !!r.revoked, expiresAt: r.expiresAt || null, createdAt: r.createdAt, lastUsed: r.lastUsed || null,
  totalUsed: (r.totalUsed || 0), note: r.note || "",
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
  const v = view(code, r, now);
  return { ok: true, role: "user", code, rec: r, quota: { used: v.used, limit: v.limit, month: v.month }, label: r.label || "" };
}
export const quotaLeft = (a) => (a.role === "owner" ? Infinity : Math.max(0, a.quota.limit - a.quota.used));

export async function recordUse(auth, n = 1, now = new Date()) {
  if (auth.role !== "user") return null;
  const { s, r } = await readCode(auth.code);
  if (!r) return null;
  const mk = monthKey(now);
  if (r.month !== mk) { r.month = mk; r.used = 0; }
  r.used += n; r.totalUsed = (r.totalUsed || 0) + n; r.lastUsed = now.toISOString();
  await s.setJSON(auth.code, r);
  return { used: r.used, limit: r.limit, month: mk };
}

// ---------- admin operations (caller must already be verified as owner)
const clampLimit = (n) => Math.max(0, Math.min(5000, Math.round(Number(n) || 0)));
export async function createCode({ label = "", limit = 100, expiresAt = null, note = "" } = {}, now = new Date()) {
  const s = await store();
  for (let i = 0; i < 8; i++) {
    const pick = () => Array.from({ length: 4 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("");
    const code = `LL-${pick()}-${pick()}`;
    if (await s.get(code, { type: "json" })) continue;
    const rec = { label: String(label).slice(0, 60), limit: clampLimit(limit), used: 0, month: monthKey(now), totalUsed: 0, revoked: false, expiresAt: expiresAt || null, createdAt: now.toISOString(), note: String(note).slice(0, 200) };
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

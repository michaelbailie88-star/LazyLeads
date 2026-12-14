// Weekly fresh-leads email. A paying (or owner) account turns it on in Settings: we email a confirmation link to the address they
// typed, and only after they click it does the Monday job re-run their saved search and email the businesses not seen before.
// Every email carries a one-click stop link. Nothing is sent to anyone but the confirmed address, and nothing is sent to the businesses.
import crypto from "node:crypto";
import { cleanRequest, runSearch } from "./searchjob.mjs";
import { scoreLead } from "../../public/js/score.js";
import { accountStatus } from "./access.mjs";
import { sendBrevo, configured, EMAIL_RE, esc, oneLine } from "./requests.mjs";

const env = (k) => (typeof Netlify !== "undefined" && Netlify.env ? Netlify.env.get(k) : process.env[k]) || "";
let override = null;
export const __setDigestStore = (s) => { override = s; }; // tests only
export async function digestStore() {
  if (override) return override;
  const { getStore } = await import("@netlify/blobs");
  return getStore({ name: "ll-digests", consistency: "strong" });
}
export const APP_URL = () => (env("LAZYLEADS_URL") || "https://lazyleads.net").replace(/\/+$/, "");
export const SEEN_KEEP = 3000, TOP_N = 10, MIN_GAP_MS = 6 * 864e5, CONFIRM_GAP_MS = 60 * 60 * 1000;
const PAID = new Set(["starter", "growth", "pro", "legacy"]);

// ---- who: "owner" or "code:LL-XXXX-XXXX". Only the owner key or a code on a paid plan may use this.
export const idFor = (auth) => (auth.role === "owner" ? "owner" : "code:" + auth.code);
export const eligible = (auth) => auth.role === "owner" || (auth.role === "user" && PAID.has(auth.tier));

// ---- signed links (confirm / stop) and the internal call from the Monday job to the worker
const secret = () => { const k = env("LAZYLEADS_KEY"); return k && k.length >= 12 ? k : ""; };
const mac = (msg) => crypto.createHmac("sha256", secret()).update(msg).digest("hex").slice(0, 40);
export const linkToken = (action, id, nonce) => (secret() ? mac(`${action}|${id}|${nonce}`) : "");
export const cronToken = (id) => (secret() ? mac("cron|" + id) : "");
export function tokenOk(given, want) {
  const a = Buffer.from(String(given || "")), b = Buffer.from(String(want || ""));
  return !!want && a.length === b.length && crypto.timingSafeEqual(a, b);
}
export const linkUrl = (action, id, rec) => `${APP_URL()}/api/ll-digest-link?a=${action}&id=${encodeURIComponent(id)}&t=${linkToken(action, id, rec.nonce)}`;

export const keyOf = (id) => "d:" + id;
export async function getRec(id) { const s = await digestStore(); return s.get(keyOf(id), { type: "json" }).catch(() => null); }
export async function putRec(id, rec) { const s = await digestStore(); await s.setJSON(keyOf(id), rec); return rec; }

// ---- emails
const foot = (stopUrl) => ({
  text: ["", "You're getting this because you turned on the weekly email in LazyLeads Settings. Stop it any time: " + stopUrl, "The Lazy Creator Company, Guelph, Ontario"].join("\n"),
  html: `<p style="font-size:12px;color:#4E5A47;margin-top:22px">You're getting this because you turned on the weekly email in LazyLeads Settings. <a href="${esc(stopUrl)}" style="color:#0A3D22">Stop it with one click</a>.<br>The Lazy Creator Company, Guelph, Ontario</p>`,
});
export function confirmEmail({ confirmUrl, stopUrl, label }) {
  const subject = "Confirm your weekly LazyLeads email";
  const f = foot(stopUrl);
  const text = ["Someone (you, we hope) asked LazyLeads to email this address new local businesses every Monday" + (label ? ` from the search "${label}"` : "") + ".", "", "To start it, confirm here:", confirmUrl, "", "If this wasn't you, ignore this email and nothing will be sent."].join("\n") + f.text;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#0E1A0C;line-height:1.55"><p style="font-size:16px">Someone (you, we hope) asked LazyLeads to email this address new local businesses every Monday${label ? ` from the search <b>${esc(label)}</b>` : ""}.</p><p style="margin:18px 0"><a href="${esc(confirmUrl)}" style="display:inline-block;background:#ACFC04;color:#0E1A0C;text-decoration:none;font-weight:800;font-size:18px;padding:14px 22px;border-radius:12px">Yes, send it to me</a></p><p style="font-size:14px">If this wasn't you, ignore this email and nothing will be sent.</p>${f.html}</div>`;
  return { subject, text, html };
}
export function digestEmail({ rows, label, total, stopUrl, appUrl = APP_URL() }) {
  const n = rows.length, subject = `${n} new ${n === 1 ? "lead" : "leads"} for ${oneLine(label, 60) || "your search"}`;
  const f = foot(stopUrl);
  const line = (r) => `${r.name} (${r.cat}${r.city ? ", " + r.city : ""}): ${r.tier}, score ${r.score}. ${r.why}`;
  const text = [`${total} businesses turned up that you haven't been shown before. Here are the best ${n}:`, "", ...rows.map(line), "", "Open them in LazyLeads: " + appUrl + "/app/", "Reach out only to businesses that are allowed to be emailed; LazyLeads checks that when you open each one."].join("\n") + f.text;
  const li = (r) => `<li style="margin:0 0 12px"><b>${esc(r.name)}</b> <span style="color:#4E5A47">${esc(r.cat)}${r.city ? ", " + esc(r.city) : ""}</span><br><span style="font-size:13px">${esc(r.tier)}, score ${r.score}. ${esc(r.why)}</span></li>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#0E1A0C;line-height:1.5"><p style="font-size:16px">${total} businesses turned up that you haven't been shown before. Here are the best ${n}:</p><ol style="padding-left:20px">${rows.map(li).join("")}</ol><p style="margin:18px 0"><a href="${esc(appUrl + "/app/")}" style="display:inline-block;background:#ACFC04;color:#0E1A0C;text-decoration:none;font-weight:800;padding:12px 20px;border-radius:12px">Open LazyLeads</a></p><p style="font-size:12px;color:#4E5A47">LazyLeads checks each business against the email rules when you open it.</p>${f.html}</div>`;
  return { subject, text, html };
}

// ---- picking what is new
export function pickNew(leads, seen, n = TOP_N, now = new Date()) {
  const have = new Set(seen || []);
  const fresh = (leads || []).filter((l) => l && l.id && !have.has(l.id));
  const scored = fresh.map((l) => ({ l, s: scoreLead(l, null, { now, meta: {}, dnc: new Set(), general: false }) }))
    .filter((x) => !(x.s.flags || []).some((f) => /do not pitch/i.test(f)) && !x.s.chain)
    .sort((a, b) => b.s.total - a.s.total);
  return { total: fresh.length, rows: scored.slice(0, n).map(({ l, s }) => ({ id: l.id, name: oneLine(l.name, 80), cat: oneLine(l.catLabel || "Business", 40), city: oneLine(l.city || "", 40), tier: s.tier, score: s.total, why: oneLine((s.reasons[0] && s.reasons[0].text) || s.trackLabel || "", 140) })) };
}

// ---- settings changes (called by /api/ll-digest)
export async function enable(auth, { email, request }, { now = new Date() } = {}) {
  if (!eligible(auth)) return { status: 403, body: { error: "The weekly email is part of Starter, Growth and Pro." } };
  if (!configured()) return { status: 503, body: { error: "Email isn't set up on the server yet." } };
  if (!secret()) return { status: 503, body: { error: "The weekly email isn't set up on the server yet." } };
  email = String(email || "").trim().toLowerCase();
  if (email.length > 120 || !EMAIL_RE.test(email)) return { status: 400, body: { error: "Enter a valid email address." } };
  const id = idFor(auth), old = await getRec(id);
  const req = request ? cleanRequest(request) : old && old.req;
  if (!req) return { status: 400, body: { error: "Run a search first, then turn this on for it." } };
  const same = old && old.email === email;
  const rec = { ...(old || {}), email, req, enabled: true, nonce: same && old.nonce ? old.nonce : crypto.randomBytes(12).toString("hex"), // a new address gets new links, so an old confirm link can never switch it on createdAt: (old && old.createdAt) || now.toISOString(),
    confirmed: same && !!old.confirmed, seen: same ? (old.seen || []) : [], updatedAt: now.toISOString() };
  if (!rec.confirmed) {
    if (old && old.lastConfirmAt && same && now - new Date(old.lastConfirmAt) < CONFIRM_GAP_MS) return { status: 429, body: { error: "We just sent a confirmation email. Check your inbox, or try again in an hour." } };
    try { await sendBrevo({ to: email, name: "", ...confirmEmail({ confirmUrl: linkUrl("confirm", id, rec), stopUrl: linkUrl("stop", id, rec), label: req.plan.label }) }); }
    catch { return { status: 502, body: { error: "Couldn't send the confirmation email just now. Try again in a few minutes." } }; }
    rec.lastConfirmAt = now.toISOString();
  }
  await putRec(id, rec);
  return { status: 200, body: view(rec) };
}
export async function disable(auth) {
  const id = idFor(auth), old = await getRec(id);
  if (old) await putRec(id, { ...old, enabled: false });
  return { status: 200, body: view(old ? { ...old, enabled: false } : null) };
}
export const view = (r) => (r ? { enabled: !!r.enabled, confirmed: !!r.confirmed, email: r.email || "", label: (r.req && r.req.plan && r.req.plan.label) || "", place: (r.req && r.req.place && r.req.place.label) || "", lastSentAt: r.lastSentAt || null } : { enabled: false, confirmed: false, email: "", label: "", place: "", lastSentAt: null });

// ---- the one-click links in the emails
export async function applyLink({ a, id, t }) {
  const rec = await getRec(id);
  if (!rec || !tokenOk(t, linkToken(a, id, rec.nonce))) return { ok: false, text: "This link isn't valid any more." };
  if (a === "confirm") { if (!rec.enabled) return { ok: false, text: "This weekly email was switched off. Turn it on again in Settings." }; await putRec(id, { ...rec, confirmed: true, confirmedAt: new Date().toISOString() }); return { ok: true, text: "Confirmed. Your first email comes on Monday, and only when there are new businesses to show." }; }
  if (a === "stop") { await putRec(id, { ...rec, enabled: false }); return { ok: true, text: "Done. The weekly email is stopped and nothing more will be sent." }; }
  return { ok: false, text: "This link isn't valid any more." };
}

// ---- the weekly worker for one account
export async function runOne(id, { now = new Date(), search = runSearch, send = sendBrevo } = {}) {
  const rec = await getRec(id);
  if (!rec || !rec.enabled || !rec.confirmed || !rec.req) return { sent: false, why: "off" };
  if (rec.lastSentAt && now - new Date(rec.lastSentAt) < MIN_GAP_MS) return { sent: false, why: "recent" };
  if (id !== "owner") { // a code that was paused, expired, deleted or dropped to the free plan stops receiving it
    const st = await accountStatus(id.replace(/^code:/, ""));
    if (!st || st.revoked || st.expired || !PAID.has(st.tier)) { await putRec(id, { ...rec, enabled: false }); return { sent: false, why: "ineligible" }; }
  }
  let out; try { out = await search(rec.req); } catch { return { sent: false, why: "search_failed" }; }
  if (!out || !out.leads || !out.leads.length) return { sent: false, why: "empty" }; // a failed or empty search never marks anything as seen
  const { rows, total } = pickNew(out.leads, rec.seen, TOP_N, now);
  const seen = [...new Set([...(rec.seen || []), ...out.leads.map((l) => l.id)])].slice(-SEEN_KEEP);
  if (!rows.length) { await putRec(id, { ...rec, seen, lastRunAt: now.toISOString() }); return { sent: false, why: "nothing_new" }; }
  await send({ to: rec.email, name: "", ...digestEmail({ rows, label: rec.req.plan.label + (rec.req.place.label ? " near " + rec.req.place.label.split(",")[0] : ""), total, stopUrl: linkUrl("stop", id, rec) }) });
  await putRec(id, { ...rec, seen, lastRunAt: now.toISOString(), lastSentAt: now.toISOString() });
  return { sent: true, count: rows.length };
}
export async function listActive() {
  const s = await digestStore(); const { blobs } = await s.list({ prefix: "d:" });
  const ids = [];
  for (const b of blobs || []) { const r = await s.get(b.key, { type: "json" }).catch(() => null); if (r && r.enabled && r.confirmed) ids.push(b.key.slice(2)); }
  return ids;
}

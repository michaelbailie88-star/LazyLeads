// Automatic invite codes: someone asks for access, we make one code per email address and email it to them.
// Fails closed: no email service configured = no code is created. Abuse limits: honeypot, one code per
// address (re-sent at most MAX_SENDS times), 5 requests per IP per hour, and a daily cap on new codes.
import crypto from "node:crypto";
import { createCode, deleteCode, peekCode } from "./access.mjs";

const env = (k) => (typeof Netlify !== "undefined" && Netlify.env ? Netlify.env.get(k) : process.env[k]) || "";
let override = null;
export const __setRequestStore = (s) => { override = s; }; // tests only
async function store() {
  if (override) return override;
  const { getStore } = await import("@netlify/blobs");
  return getStore({ name: "ll-requests", consistency: "strong" });
}
const hash = (s) => crypto.createHash("sha256").update(String(s)).digest("hex").slice(0, 40);
export const EMAIL_RE = /^[^\s@<>"',;:()\[\]\\]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
export const MAX_SENDS = 3, IP_PER_HOUR = 5;
let CLAIM_WAIT_MS = 250; export const __setClaimWait = (n) => { CLAIM_WAIT_MS = n; }; // tests only
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const oneLine = (s, n) => String(s || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

export const configured = () => !!(env("BREVO_API_KEY") && env("BREVO_SENDER_EMAIL"));

export function codeEmail({ name, code, appUrl }) {
  const openUrl = appUrl + (appUrl.includes("?") ? "&" : "?") + "code=" + encodeURIComponent(code); // the app fills the code in and signs them straight in
  const first = oneLine(name, 40).split(" ")[0] || "there";
  const subject = "Your LazyLeads access code";
  const text = [`Hi ${first},`, "", "Thanks for asking for access to LazyLeads. Here is your invite code:", "", code, "",
    `Open LazyLeads (your code fills in by itself): ${openUrl}`, "Or open it at " + appUrl + " and paste the code when it asks. Then set up your sender details (about a minute).", "",
    "Your code includes one free search so you can try it out. It covers your whole city: hundreds of local businesses. A plan opens up 10, 25 and 50 km around, which reach thousands.", "",
    "You're getting this one email because you asked for a code on the LazyLeads site. We won't add you to a mailing list.", "",
    "The Lazy Creator Company, Guelph, Ontario"].join("\n");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#0E1A0C;line-height:1.55">
<p style="font-size:16px">Hi ${esc(first)},</p>
<p style="font-size:16px">Thanks for asking for access to LazyLeads. Here is your invite code:</p>
<p style="margin:18px 0 22px"><span style="display:inline-block;background:#0E1A0C;color:#ACFC04;font-size:24px;font-weight:700;letter-spacing:.08em;padding:12px 20px;border-radius:10px;font-family:Consolas,Menlo,monospace">${esc(code)}</span></p>
<p style="margin:0 0 8px;text-align:center"><a href="${esc(openUrl)}" style="display:block;background:#ACFC04;color:#0E1A0C;text-decoration:none;font-weight:800;font-size:20px;padding:18px 24px;border-radius:14px;border:2px solid #0E1A0C">Open LazyLeads &rarr;</a></p>
<p style="margin:0 0 20px;text-align:center;font-size:13px;color:#4E5A47">One tap. Your code fills in by itself.</p>
<p style="font-size:14px">If the button does not fill it in, open <a href="${esc(appUrl)}" style="color:#0A3D22">${esc(appUrl)}</a> and paste the code. Then set up your sender details (about a minute). Your code includes one free search so you can try it out. It covers your whole city: hundreds of local businesses. A plan opens up 10, 25 and 50 km around, which reach thousands.</p>
<p style="font-size:12px;color:#4E5A47">You're getting this one email because you asked for a code on the LazyLeads site. We won't add you to a mailing list.<br>The Lazy Creator Company, Guelph, Ontario</p></div>`;
  return { subject, text, html };
}

export async function sendBrevo({ to, name, subject, html, text }) {
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", headers: { "api-key": env("BREVO_API_KEY"), "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ sender: { email: env("BREVO_SENDER_EMAIL"), name: env("BREVO_SENDER_NAME") || "LazyLeads" }, to: [{ email: to, name: oneLine(name, 60) || to }], replyTo: { email: env("BREVO_SENDER_EMAIL") }, subject, htmlContent: html, textContent: text }),
  });
  if (!r.ok) throw new Error("mail " + r.status);
}

// Returns { status, body }. Never reveals whether an address already had a code.
export async function requestCode({ name, email, offer, bot }, { ip = "", appUrl = "", now = new Date() } = {}) {
  const OK = { status: 200, body: { ok: true } };
  if (bot) return OK; // honeypot: look successful, do nothing
  name = oneLine(name, 80); offer = oneLine(offer, 200); email = String(email || "").trim().toLowerCase();
  if (!name || !offer || email.length > 120 || !EMAIL_RE.test(email)) return { status: 400, body: { error: "Please fill in your name, a valid email and what you sell." } };
  if (!configured()) return { status: 503, body: { error: "Automatic codes aren't switched on yet. Your request was received and we'll email you." } };
  const s = await store();
  const day = now.toISOString().slice(0, 10), hour = now.toISOString().slice(0, 13);
  if (ip) {
    const k = "ip:" + hash(ip) + ":" + hour, n = ((await s.get(k, { type: "json" })) || { n: 0 }).n;
    if (n >= IP_PER_HOUR) return { status: 429, body: { error: "Too many requests from here. Try again in an hour." } };
    await s.setJSON(k, { n: n + 1 });
  }
  const ek = "email:" + hash(email), prior = await s.get(ek, { type: "json" });
  const subjectFor = (code) => codeEmail({ name, code, appUrl: appUrl || "/app/" });
  if (prior) {
    const st = await peekCode(prior.code);
    if (!st || st.revoked || st.expired || prior.sends >= MAX_SENDS) return OK; // quietly do nothing
    try { await sendBrevo({ to: email, name, ...subjectFor(prior.code) }); } catch { return { status: 502, body: { error: "Couldn't send the email just now. Please try again in a few minutes." } }; }
    await s.setJSON(ek, { ...prior, sends: prior.sends + 1, lastAt: now.toISOString() });
    return OK;
  }
  // Two requests for the same new address at the same moment (a double tap, a retry) must make ONE code. The store has no compare-and-set,
  // so: look for a fresh claim, write ours, wait a beat, and only go on if ours is still the one that is there.
  const ck = "claim:" + hash(email), oldClaim = await s.get(ck, { type: "json" });
  if (oldClaim && now - new Date(oldClaim.at) < 60000 && !oldClaim.done) return OK;
  const token = crypto.randomBytes(8).toString("hex"); await s.setJSON(ck, { token, at: now.toISOString() });
  await new Promise((r) => setTimeout(r, CLAIM_WAIT_MS));
  const mine = await s.get(ck, { type: "json" }); if (!mine || mine.token !== token) return OK;
  const cap = Math.max(0, Number(env("AUTO_CODES_PER_DAY")) || 40);
  const dk = "day:" + day, made = ((await s.get(dk, { type: "json" })) || { n: 0 }).n;
  if (made >= cap) { await s.delete(ck); return { status: 503, body: { error: "We're getting a lot of requests today. Yours was received and we'll email you." } }; }
  const limit = Math.max(1, Math.min(100, Math.round(Number(env("AUTO_CODE_LIMIT")) || 5)));
  const c = await createCode({ label: oneLine(`${name} · ${email}`, 60), limit, tier: "free", note: "Auto-issued. Sells: " + offer }, now);
  try { await sendBrevo({ to: email, name, ...subjectFor(c.code) }); }
  catch { try { await deleteCode(c.code); } catch {} await s.delete(ck).catch(() => {}); return { status: 502, body: { error: "Couldn't send the email just now. Please try again in a few minutes." } }; }
  await s.setJSON(ek, { code: c.code, sends: 1, firstAt: now.toISOString(), lastAt: now.toISOString() }); await s.setJSON(ck, { token, at: now.toISOString(), done: true });
  await s.setJSON(dk, { n: made + 1 });
  return OK;
}

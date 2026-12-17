// Cross-border email rules: Canada's CASL (strict) and the U.S. CAN-SPAM Act.
// LazyLeads is a tool, not legal advice; the sender is responsible for what they send.
//
// Which law applies is decided by WHERE THE SENDER IS as well as where the business is:
//   - CASL covers any commercial email sent FROM Canada or opened IN Canada. A Canadian user emailing a U.S. business
//     is still under CASL, so for them every email gets CASL's rules (and CAN-SPAM's U.S. extras on top).
//   - CAN-SPAM-only rules apply when both the sender and the business are in the U.S.
// The account's regionMode is the user's choice ("CA_CASL" = always strict, "US_CANSPAM" = U.S. rules where the law
// allows them). effectiveMode() turns that choice + sender + recipient into the rules actually enforced.
//
// Some limits below are LazyLeads policy, not law, and say so: CASL has no 2-email cap and CAN-SPAM has no 3-4 email
// cap; both keep cold outreach polite and keep the sender's inbox out of spam folders.
import { assess } from "./casl.js";
import { looksLikePerson } from "./person.js";

export const MODES = {
  CA_CASL: {
    id: "CA_CASL", law: "CASL", label: "Canada: CASL (strict)",
    maxTouches: 2, gapsDays: [4],               // first email + one follow-up, 4 days apart (LazyLeads policy)
    roleRelevance: true,                        // a named person's address: your offer must fit their job (CASL implied consent)
    extendedDiscovery: false,                   // contact, about and team pages only
    honourOptOutBusinessDays: 10,               // CASL: opt-outs honoured within 10 business days (LazyLeads: instantly)
  },
  US_CANSPAM: {
    id: "US_CANSPAM", law: "CAN-SPAM", label: "United States: CAN-SPAM",
    maxTouches: 3, gapsDays: [3, 5, 7],         // up to 3 (or 4) emails: wait 3 days, then 5, then 7 (LazyLeads policy)
    roleRelevance: false,
    extendedDiscovery: true,                    // also leadership, press and newsroom pages
    honourOptOutBusinessDays: 10,               // CAN-SPAM: opt-outs honoured within 10 business days (LazyLeads: instantly)
  },
};
export const DEFAULT_MODE = "CA_CASL";
export const US_TOUCH_CHOICES = [3, 4];
export const regionModeOf = (profile) => (profile && MODES[profile.regionMode] ? profile.regionMode : DEFAULT_MODE);

// Where the sender is: their explicit choice, else read from their mailing address, else Canada (the stricter answer).
const CA_POSTAL = /\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d\b/i;
const US_ZIP = /\b(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\s+\d{5}(?:-\d{4})?\b/;
export function senderCountry(profile) {
  const c = profile && String(profile.senderCountry || "").toLowerCase();
  if (c === "ca" || c === "us") return c;
  const a = String((profile && profile.address) || "");
  if (CA_POSTAL.test(a) || /\bcanada\b/i.test(a)) return "ca";
  if (US_ZIP.test(a) || /\b(?:usa|united states)\b/i.test(a)) return "us";
  return "ca";
}
export const recipientCountry = (lead) => (lead && String(lead.country || "").toLowerCase() === "us" ? "us" : "ca");

// The rules actually enforced for one email: { mode, law, why }
export function effectiveMode({ profile, lead }) {
  const from = senderCountry(profile), to = recipientCountry(lead), chosen = regionModeOf(profile);
  if (from === "ca") return { mode: "CA_CASL", law: to === "us" ? "CASL + CAN-SPAM" : "CASL", why: to === "us" ? "You send from Canada, so CASL applies even to U.S. businesses (CAN-SPAM's rules are covered too)." : "Canadian business, sent from Canada: CASL applies." };
  if (to === "ca") return { mode: "CA_CASL", law: "CASL", why: "This business is in Canada, so CASL applies wherever you send from." };
  if (chosen === "CA_CASL") return { mode: "CA_CASL", law: "CAN-SPAM (with CASL-strict settings)", why: "U.S. business, but your account is set to the stricter Canadian rules." };
  return { mode: "US_CANSPAM", law: "CAN-SPAM", why: "You and this business are both in the U.S.: CAN-SPAM applies." };
}

export function policyFor(mode, profile) {
  const base = MODES[mode] || MODES[DEFAULT_MODE];
  if (base.id !== "US_CANSPAM") return { ...base };
  const n = US_TOUCH_CHOICES.includes(Number(profile && profile.usTouches)) ? Number(profile.usTouches) : base.maxTouches;
  return { ...base, maxTouches: n, gapsDays: base.gapsDays.slice(0, n - 1) };
}
// Days to wait after email number `sent` (1 = after the first email) before the next one; null when no more are allowed.
export function gapAfter(policy, sent) {
  if (sent <= 0) return 0;
  if (sent >= policy.maxTouches) return null;
  return policy.gapsDays[Math.min(sent - 1, policy.gapsDays.length - 1)];
}
// When the next email may go out: a Date, now-or-earlier when it's due, or null when the sequence is finished.
export function nextEmailAt(policy, meta = {}) {
  const sent = Number(meta.emailCount) || 0;
  const gap = gapAfter(policy, sent);
  if (gap == null) return null;
  if (!sent || !meta.emailedAt) return new Date(0);
  return new Date(new Date(meta.emailedAt).getTime() + gap * 86400000);
}

// ---------------------------------------------------------------- subject lines (CAN-SPAM: no deceptive subjects; CASL: no misleading ones)
const FAKE_THREAD = /^\s*(?:re|fw|fwd|aw|tr)\s*:/i;
const DECEPTIVE = /\b(?:invoice|payment (?:due|failed|overdue)|past due|final notice|account (?:suspended|locked|closed)|verify your account|password reset|order (?:confirmation|#)|you(?:'ve| have) won|winner|refund|legal action|urgent action required)\b/i;
export function subjectProblems(subject) {
  const s = String(subject || "").trim(), out = [];
  if (!s) out.push({ id: "subject-empty", level: "block", text: "Add a subject line." });
  if (FAKE_THREAD.test(s)) out.push({ id: "subject-fake-thread", level: "block", text: "Don't start the subject with Re: or Fwd:. It pretends you're already in a conversation, which both CASL and CAN-SPAM treat as misleading." });
  if (DECEPTIVE.test(s)) out.push({ id: "subject-deceptive", level: "block", text: "The subject sounds like a bill, account alert or prize. It has to describe what the email is really about." });
  const letters = s.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 8 && letters === letters.toUpperCase()) out.push({ id: "subject-caps", level: "warn", text: "An all-caps subject looks like spam. Use normal capitals." });
  if (/!{2,}|\${2,}|free!|100% free|act now|limited time/i.test(s)) out.push({ id: "subject-spammy", level: "warn", text: "Spam-style wording in the subject (\"act now\", \"!!\") gets filtered. Keep it plain." });
  return out;
}

// ---------------------------------------------------------------- required lines in every email
// Both laws: who you are, a valid postal address, and a clear, working way to opt out.
export function requiredFooter(profile, mode = DEFAULT_MODE) {
  const p = profile || {};
  const lines = [[p.name, p.business].filter(Boolean).join(", "), p.address, `To stop hearing from me, reply "no thanks" or email ${p.email} with "Unsubscribe", and I'll remove you right away.`];
  if (mode === "US_CANSPAM") lines.push(`This is a commercial message from ${p.business || "my business"}.`);
  return lines.filter(Boolean);
}
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
// Extra footer lines by recipient: CAN-SPAM wants commercial email to U.S. recipients clearly marked as such.
export function footerNotices({ profile, lead }) {
  return recipientCountry(lead) === "us" ? [`This is a commercial message from ${(profile && profile.business) || "my business"}.`] : [];
}
// Checks a finished plain-text email for the lines the law needs. Returns problems (empty = good).
export function footerProblems(text, profile, { lead = null } = {}) {
  const t = norm(text), p = profile || {}, out = [];
  if (recipientCountry(lead) === "us" && !/commercial message|advertisement/.test(t)) out.push({ id: "footer-ad", level: "block", text: "Emails to U.S. businesses must say they're a commercial message (CAN-SPAM)." });
  if (!p.address || !t.includes(norm(p.address))) out.push({ id: "footer-address", level: "block", text: "Your mailing address must be in the email." });
  if (!/unsubscribe|no thanks|opt[ -]?out|stop hearing/.test(t)) out.push({ id: "footer-optout", level: "block", text: "The email needs a clear way to opt out." });
  if (p.business && !t.includes(norm(p.business)) && p.name && !t.includes(norm(p.name))) out.push({ id: "footer-sender", level: "block", text: "The email has to say who it's from." });
  return out;
}

// ---------------------------------------------------------------- discovery
// Which pages the site scan may read for contact details.
export const CONTACT_PATHS_BASIC = ["contact", "about", "team", "staff", "people", "our-story", "who-we-are", "meet"];
export const CONTACT_PATHS_EXTENDED = [...CONTACT_PATHS_BASIC, "leadership", "management", "executives", "founders", "press", "media", "newsroom"];
export const discoveryFor = (mode) => (MODES[mode] && MODES[mode].extendedDiscovery ? "extended" : "basic");

// ---------------------------------------------------------------- the full check for one email
// Everything casl.assess takes, plus subject / text (the composed email). Returns casl.assess's shape with mode info added.
export function assessFor(ctx) {
  const eff = effectiveMode({ profile: ctx.profile, lead: ctx.lead });
  const policy = policyFor(eff.mode, ctx.profile);
  const a = assess({ ...ctx, policy: { maxTouches: policy.maxTouches, gapDays: gapAfter(policy, (ctx.meta && ctx.meta.emailCount) || 0) ?? 0, strictGap: true, law: eff.law } });
  const add = (c) => { a.checks.push(c); if (c.level === "block") a.blockers.push(c); else if (c.level === "warn") a.warnings.push(c); };
  // CASL implied consent covers a named person's published address only when the message fits their role
  if (policy.roleRelevance && ctx.email) {
    const e = String(ctx.email).toLowerCase();
    const hit = ((ctx.enrich && ctx.enrich.emails) || []).find((x) => String(x.email).toLowerCase() === e);
    const ok = ctx.meta && ctx.meta.roleOk && ctx.meta.roleOk[e];
    if (hit && hit.role === "personal" && !hit.freeMail && looksLikePerson(e.split("@")[0])) add({ id: "role", level: ok ? "ok" : "warn", text: ok ? "You confirmed your offer fits this person's job." : "This looks like a person's own work address. Under CASL, only email it if your offer is relevant to their job." });
  }
  if (ctx.subject != null) subjectProblems(ctx.subject).forEach(add);
  if (ctx.text != null) footerProblems(ctx.text, ctx.profile, { lead: ctx.lead }).forEach(add);
  a.allowed = a.blockers.length === 0;
  a.level = a.blockers.length ? "blocked" : a.warnings.length ? "caution" : "ok";
  a.mode = eff.mode; a.law = eff.law; a.why = eff.why; a.policy = policy;
  return a;
}

// After a search: should the app suggest switching the account's mode? Only when it would actually change the rules.
export function suggestMode(place, profile) {
  const cc = place && String(place.country || "").toLowerCase();
  const cur = regionModeOf(profile), from = senderCountry(profile);
  if (cc === "us" && cur !== "US_CANSPAM" && from === "us") return { to: "US_CANSPAM", text: "These are U.S. businesses. Switch to U.S. (CAN-SPAM) rules for them? You'll get up to 3-4 follow-ups and wider contact search." };
  if (cc === "us" && from === "ca") return { to: null, text: "U.S. businesses: because you send from Canada, CASL's stricter rules still apply to every email." };
  if (cc === "ca" && cur === "US_CANSPAM") return { to: null, text: "Canadian businesses: CASL applies to them, so these get the strict Canadian rules automatically." };
  return null;
}

// What goes in the consent / opt-out log for each email or opt-out.
export function lawStamp(a) { return { law: (a && a.law) || "CASL", mode: (a && a.mode) || DEFAULT_MODE }; }
// The date by which an opt-out must be honoured (both laws: 10 business days). LazyLeads applies it instantly.
export function optOutDeadline(from = new Date(), businessDays = 10) {
  const d = new Date(from); let n = 0;
  while (n < businessDays) { d.setUTCDate(d.getUTCDate() + 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) n++; }
  return d;
}

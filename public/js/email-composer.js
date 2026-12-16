// Proof-first outreach: picks the single most useful HindSited finding for a prospect, weaves its plain-English
// hook into the email (through buildEmail in email.js), and makes one-click Gmail / Outlook compose links.
// The designed HTML email is still copied with "Copy email": compose links can only carry plain text.
import { buildEmail } from "./email.js";
import { fullScanLink, shotUrlOf, shotLabel } from "./hindsited-bridge.js";

// Most useful first: what a customer sees beats what Google sees, which beats email DNS records
// (those suit an IT/security pitch, not a website pitch).
const SEV = { high: 0, medium: 1, low: 2 };
const CAT = { broken: 0, customers: 1, mistakes: 2, trust: 3, speed: 4, google: 5, email: 6 };
// Problems an email can't honestly lead with: they're transient, or only say something can't be checked.
const NOT_A_HOOK = new Set(["site_down"]);

export function pickTopIssue(topIssues, { allowEmailDns = false } = {}) {
  const list = (Array.isArray(topIssues) ? topIssues : [])
    .map((i, n) => ({ i, n }))
    .filter(({ i }) => i && typeof i.emailHook === "string" && i.emailHook.trim().length > 10 && !NOT_A_HOOK.has(i.rule) && (allowEmailDns || i.category !== "email"));
  list.sort((a, b) => (SEV[a.i.severity] ?? 3) - (SEV[b.i.severity] ?? 3) || (CAT[a.i.category] ?? 9) - (CAT[b.i.category] ?? 9) || a.n - b.n);
  return list.length ? list[0].i : null;
}

// The proof to put in the email: the hook sentence plus the link to their free HindSited report.
export function proofFromAudit(audit, opts = {}) {
  const { partner = true, ...pickOpts } = opts;
  if (!audit || audit.reachable === false) return null;
  const issue = pickTopIssue(audit.topIssues, pickOpts);
  if (!issue) return null;
  return { hook: issue.emailHook.trim(), link: fullScanLink(audit, { partner }), rule: issue.rule, issue };
}

// ---------------------------------------------------------------- compose links
// Long compose links fail: Gmail and Outlook on the web both break somewhere past ~8,000 characters, and some
// phones cut earlier. We stay under LINK_BUDGET by leaving out optional sections - never the opt-out, the sender's
// identification or the mailing address, which the law needs in every email.
export const LINK_BUDGET = 7000;
export const GMAIL_BASE = "https://mail.google.com/mail/?view=cm&fs=1";
export const OUTLOOK_WORK_BASE = "https://outlook.office.com/mail/deeplink/compose";
export const OUTLOOK_HOME_BASE = "https://outlook.live.com/mail/0/deeplink/compose";
const enc = encodeURIComponent;
export const gmailUrl = (to, subject, body) => `${GMAIL_BASE}&to=${enc(to)}&su=${enc(subject)}&body=${enc(body)}`;
export const outlookUrl = (to, subject, body, { personal = false } = {}) => `${personal ? OUTLOOK_HOME_BASE : OUTLOOK_WORK_BASE}?to=${enc(to)}&subject=${enc(subject)}&body=${enc(body)}`;

// Optional sections, dropped in this order until the link fits. Each is a block that starts with its heading line.
export const OPTIONAL_SECTIONS = ["Case studies:", "A few things I've built:", "What you get:", "What's working:", "What's holding it back:"];
// The plain-text email is paragraphs separated by blank lines; a section is its heading paragraph.
export function shortenBody(text, maxChars) {
  const paras = String(text || "").split(/\n{2,}/);
  const out = { body: paras.join("\n\n"), dropped: [] };
  for (const head of OPTIONAL_SECTIONS) {
    if (out.body.length <= maxChars) break;
    const i = paras.findIndex((p) => p.startsWith(head));
    if (i >= 0) { paras.splice(i, 1); out.dropped.push(head.replace(/:$/, "")); out.body = paras.join("\n\n"); }
  }
  return out;
}

// The encoded length of a link grows unevenly (an emoji is 12 characters), so measure the real link and shrink until it fits.
function fit(build, text, budget) {
  let max = text.length, res = shortenBody(text, max);
  for (let guard = 0; guard < 12 && build(res.body).length > budget; guard++) {
    const before = res.body.length;
    max = Math.floor(max * 0.8);
    res = shortenBody(text, max);
    if (res.body.length === before && res.dropped.length === OPTIONAL_SECTIONS.filter((h) => text.includes(h)).length) break; // nothing left to drop
  }
  const url = build(res.body);
  return { url, fits: url.length <= budget, trimmed: res.dropped, length: url.length };
}

// Returns { gmail, outlook, outlookPersonal } each { url, fits, trimmed[], length }. When fits is false the link is
// still built, but the app should tell the user to use Copy email instead (a cut message would lose required lines).
export function composeLinks({ to, subject, text }, { budget = LINK_BUDGET } = {}) {
  const subj = String(subject || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const rcpt = String(to || "").trim();
  return {
    gmail: fit((b) => gmailUrl(rcpt, subj, b), text, budget),
    outlook: fit((b) => outlookUrl(rcpt, subj, b), text, budget),
    outlookPersonal: fit((b) => outlookUrl(rcpt, subj, b, { personal: true }), text, budget),
  };
}

// The whole thing: an email built around the best finding, plus its compose links.
// args: everything buildEmail takes, plus audit (the HindSited mini-audit saved for this lead).
// The red label under the phone picture: names the finding the email leads with, only when it is something visible on the page.
export function shotNoteFor(audit) {
  const p = proofFromAudit(audit, {});
  return p ? shotLabel(p.rule) : "";
}
// The picture block for the email, or null: no picture yet, switched off, a follow-up nudge, or the site didn't load.
// "?m=e" tells HindSited this load came from an email (so it is counted apart from you looking at it in the app).
export function shotForEmail(audit, { withShot = true, followUp = null, now = Date.now() } = {}) {
  if (!withShot || (followUp && Number(followUp.step) >= 1) || !audit || audit.reachable === false) return null;
  const url = shotUrlOf(audit, now); if (!url) return null;
  return { url: url + "?m=e", label: shotNoteFor(audit) };
}
export function composeOutreach({ audit = null, subjectOverride = "", withShot = true, ...args }) {
  const proof = proofFromAudit(audit, { partner: !(args.profile && args.profile.notifyOpen === false) });
  const email = buildEmail({ ...args, proof, shot: shotForEmail(audit, { withShot, followUp: args.followUp, now: args.now && args.now.getTime ? args.now.getTime() : Date.now() }) });
  const subject = String(subjectOverride || "").replace(/[\r\n]+/g, " ").trim() || email.subject;
  const to = (args.to && args.to[0]) || (email.to && email.to[0]) || "";
  return { ...email, subject, autoSubject: email.subject, proof: email.proofUsed ? proof : null, links: composeLinks({ to, subject, text: email.text }) };
}

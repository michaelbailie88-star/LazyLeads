// CASL (Canada's Anti-Spam Legislation) guard rails. LazyLeads is a tool, not legal advice: the sender is responsible.
// What the law asks of a commercial email, and what this module enforces for you:
//  1. Consent. Implied consent is available when the address is conspicuously published for business use, there is no
//     "no unsolicited messages" notice, and the message is relevant to the recipient's business. -> only published addresses; never guessed.
//  2. Identification: sender name + business + mailing address + a contact route.  -> required before any email can be copied.
//  3. A working unsubscribe, honoured promptly (CASL allows up to 10 business days). -> reply-to-unsubscribe line in every email; suppression list is instant.
//  4. No misleading subjects.  -> subjects are templates about the real offer; no fake "Re:"/"Fwd:".
//  5. Proof. The sender must be able to show where an address came from.  -> consent log (address, source page, date, sent time).
import { profileProblems } from "./profile.js";
import { hostOf } from "./score.js";

export const MAX_TOUCHES = 2;          // first email + one follow-up, then stop
export const FOLLOWUP_WAIT_DAYS = 4;
export const DAILY_SOFT_LIMIT = 30;    // deliverability, not law: cold email from a personal inbox gets flagged above this
const STOP_STATUSES = new Set(["Not interested", "Unsubscribed"]);

const domainOf = (e) => String(e || "").split("@")[1] || "";
export function isSuppressed(email, host, suppression) {
  const s = suppression instanceof Set ? suppression : new Set((suppression || []).map((x) => String(x).trim().toLowerCase()));
  const e = String(email || "").toLowerCase();
  return !!e && (s.has(e) || s.has(domainOf(e)) || (host && s.has(host)));
}

// How do we know this address is the business's own published contact?
export function consentBasis(enrich, email, lead) {
  const e = String(email || "").toLowerCase();
  const hit = ((enrich && enrich.emails) || []).find((x) => String(x.email).toLowerCase() === e);
  if (hit) {
    let url = "";
    try { url = new URL(hit.page || "/", enrich.finalUrl || enrich.site).href; } catch { url = enrich.finalUrl || enrich.site || ""; }
    return { type: hit.ownDomain ? "own-site" : "other-domain-on-site", sourceUrl: url, host: hostOf(enrich.finalUrl || enrich.site || ""), freeMail: !!hit.freeMail };
  }
  if (lead && lead.email && lead.email.toLowerCase() === e) return { type: "map-listing", sourceUrl: "https://www.openstreetmap.org/" + (lead.id || "").replace(/^n/, "node/").replace(/^w/, "way/").replace(/^r/, "relation/"), host: "" };
  return { type: "none", sourceUrl: "", host: "" };
}

export function basisSentence(basis, lead, offerLabel) {
  const about = offerLabel ? ` I'm writing about ${offerLabel.toLowerCase()} for local businesses.` : "";
  if (basis.type === "own-site" || basis.type === "other-domain-on-site") return `Your business email address is published on ${basis.host || "your website"}.${about}`;
  if (basis.type === "map-listing") return `Your business contact details are publicly listed for ${lead.name}.${about}`;
  return "";
}

// ctx: { lead, enrich, email, profile, meta, suppression, sentToday, now, policy }
// policy (optional, from compliance.js): { maxTouches, gapDays, strictGap, law } - without it, the original CASL defaults apply
// (2 emails, 4 days apart, waiting is a warning). With strictGap the wait between emails is required, not just advised.
export function assess({ lead, enrich, email, profile, meta = {}, suppression, sentToday = 0, now = new Date(), policy = null }) {
  const maxTouches = policy && Number.isFinite(policy.maxTouches) ? policy.maxTouches : MAX_TOUCHES;
  const gapDays = policy && Number.isFinite(policy.gapDays) ? policy.gapDays : FOLLOWUP_WAIT_DAYS;
  const law = (policy && policy.law) || "CASL";
  const checks = []; const add = (id, level, text) => checks.push({ id, level, text });
  const host = hostOf((enrich && (enrich.finalUrl || enrich.site)) || lead.website || "");
  const basis = consentBasis(enrich, email, lead);
  const touches = meta.emailCount || 0;

  const prob = profileProblems(profile);
  if (prob.length) add("profile", "block", "Finish your sender profile first: " + prob.map((p) => p.text).join("; ") + ".");
  if (!email) add("email", "block", "No email address to use.");
  if (isSuppressed(email, host, suppression)) add("suppressed", "block", "On your do-not-contact list. Never email them.");
  if (STOP_STATUSES.has(meta.status)) add("status", "block", `Marked "${meta.status}". Do not email again.`);
  if (enrich && enrich.signals && enrich.signals.noSolicit) add("nosolicit", "block", law.startsWith("CASL") ? "Their site says no unsolicited messages. CASL consent doesn't apply: don't email." : "Their site says no unsolicited messages. Respect it: don't email.");
  if (touches >= maxTouches) add("touches", "block", `You've already emailed them ${touches} time${touches === 1 ? "" : "s"}. Stop here: more is how people get flagged.`);
  if (basis.type === "none" && email) add("basis", "block", "This address wasn't published by the business anywhere LazyLeads could see. Guessed addresses aren't allowed.");
  if (basis.type === "map-listing") {
    if (meta.confirmedPublic && meta.confirmedPublic[String(email).toLowerCase()]) add("basis", "warn", "Address comes from the map listing only. You confirmed it is the business's published contact.");
    else add("basis", "block", "This address only appears in the map listing. Tick the box to confirm it's the business's own published contact (check their Google or Facebook page), or scan their site for a published email.");
  }
  if (basis.type === "own-site") add("basis", "ok", `Published on their own site (${basis.host}). Implied consent applies if your message is relevant to their business.`);
  if (basis.type === "other-domain-on-site") add("basis", "ok", `Published on their site (${basis.host}), on a different domain. Fine for business contact.`);
  if (basis.freeMail) add("freemail", "warn", "It's a personal-style address (Gmail, Outlook…). It's published on their site, but double-check it's their business inbox.");
  if (touches >= 1 && touches < maxTouches && meta.emailedAt) {
    const days = (now - new Date(meta.emailedAt)) / 86400000;
    if (days < gapDays) add("wait", policy && policy.strictGap ? "block" : "warn", `You emailed them ${Math.max(0, Math.floor(days))} day(s) ago. Wait at least ${gapDays} days before following up.`);
  }
  if (sentToday >= DAILY_SOFT_LIMIT) add("pace", "warn", `You've already sent ${sentToday} today. Over about ${DAILY_SOFT_LIMIT} cold emails a day from a personal inbox gets you flagged as spam. Pause until tomorrow.`);
  add("relevance", "info", "Only send if your offer is relevant to what their business does. You confirmed this in your profile.");
  const blockers = checks.filter((c) => c.level === "block"), warnings = checks.filter((c) => c.level === "warn");
  return { allowed: blockers.length === 0, level: blockers.length ? "blocked" : warnings.length ? "caution" : "ok", basis, checks, blockers, warnings };
}

export function consentRecord({ lead, enrich, email, assessment, subject, profile, now = new Date() }) {
  return { type: "email", email, business: lead.name, basis: assessment.basis.type, sourceUrl: assessment.basis.sourceUrl, sentAt: now.toISOString(), subject, sender: `${profile.name}, ${profile.business}`, address: profile.address,
    law: assessment.law || "CASL", country: (lead.country || "ca").toUpperCase() };
}
// honourBy: the latest date the opt-out may take effect under CASL / CAN-SPAM (10 business days). LazyLeads applies it at once.
export function unsubscribeRecord({ lead, email, now = new Date(), law = "CASL", honourBy = "" }) {
  return { type: "unsubscribe", email, business: lead.name, basis: "", sourceUrl: "", sentAt: now.toISOString(), subject: "", sender: "", address: "", law, country: (lead.country || "ca").toUpperCase(), status: "Suppressed (applied immediately)", honourBy };
}
export const CONSENT_HEAD = ["Type", "Date", "Business", "Email", "How we know it's published", "Source page", "Subject", "Sent by", "Law", "Country", "Opt-out status", "Opt-out honour-by"];
export const consentRow = (r) => [r.type, r.sentAt, r.business, r.email, r.basis, r.sourceUrl, r.subject, r.sender, r.law || "CASL", r.country || "CA", r.status || "", r.honourBy || ""];

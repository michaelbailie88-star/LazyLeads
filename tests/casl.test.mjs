import test from "node:test";
import assert from "node:assert/strict";
import { assess, consentBasis, consentRecord, unsubscribeRecord, isSuppressed, CONSENT_HEAD, consentRow, MAX_TOUCHES, DAILY_SOFT_LIMIT } from "../public/js/casl.js";
import { ownerProfile, emptyProfile, profileProblems, profileComplete } from "../public/js/profile.js";
import { csv } from "../public/js/util.js";

const NOW = new Date("2026-12-01T15:00:00Z");
const P = { ...ownerProfile(), address: "1 Example St, Guelph, ON N1H 1A1", attested: true };
const lead = { id: "n1", name: "JJ Electric", website: "http://jjelectric.ca/" };
const en = (over = {}) => ({ status: "ok", finalUrl: "https://jjelectric.ca/", emails: [{ email: "jj@jjelectric.ca", ownDomain: true, page: "/contact", via: "mailto" }], signals: {}, ...over });
const run = (o = {}) => assess({ lead, enrich: en(), email: "jj@jjelectric.ca", profile: P, meta: {}, suppression: new Set(), sentToday: 0, now: NOW, ...o });
const ids = (r, lvl) => r.checks.filter((c) => c.level === lvl).map((c) => c.id);

test("profile: CASL identification is required before any email; incomplete profiles are blocked", () => {
  assert.equal(profileComplete(emptyProfile()), false);
  const need = profileProblems(emptyProfile()).map((p) => p.field);
  for (const f of ["name", "business", "email", "address", "attested"]) assert.ok(need.includes(f), f);
  assert.equal(profileComplete(P), true);
  assert.equal(profileComplete({ ...P, address: "Guelph" }), false, "address needs a street number");
  assert.equal(profileComplete({ ...P, logoUrl: "http://x.com/a.png" }), false);
  assert.equal(profileComplete({ ...P, accent: "teal" }), false);
  assert.equal(profileComplete({ ...P, work: [{ name: "x", url: "javascript:alert(1)" }] }), false);
  const r = run({ profile: { ...P, address: "" } }); assert.equal(r.allowed, false); assert.ok(ids(r, "block").includes("profile"));
});
test("consent: an address published on their own site is allowed and traceable to the exact page", () => {
  const r = run(); assert.equal(r.allowed, true); assert.equal(r.level, "ok"); assert.equal(r.basis.type, "own-site");
  assert.equal(r.basis.sourceUrl, "https://jjelectric.ca/contact");
  const rec = consentRecord({ lead, enrich: en(), email: "jj@jjelectric.ca", assessment: r, subject: "Hi", profile: P, now: NOW });
  assert.equal(rec.basis, "own-site"); assert.equal(rec.sourceUrl, "https://jjelectric.ca/contact"); assert.equal(rec.sentAt, NOW.toISOString()); assert.ok(rec.address.includes("Guelph"));
});
test("consent: guessed addresses are never allowed; map-only addresses need an explicit confirmation", () => {
  const guessed = run({ email: "info@jjelectric.ca" }); assert.equal(guessed.allowed, false); assert.equal(guessed.basis.type, "none"); assert.ok(ids(guessed, "block").includes("basis"));
  const mapLead = { ...lead, email: "owner@jjelectric.ca" };
  const m1 = run({ lead: mapLead, enrich: null, email: "owner@jjelectric.ca" }); assert.equal(m1.basis.type, "map-listing"); assert.equal(m1.allowed, false);
  const m2 = run({ lead: mapLead, enrich: null, email: "owner@jjelectric.ca", meta: { confirmedPublic: { "owner@jjelectric.ca": true } } }); assert.equal(m2.allowed, true); assert.equal(m2.level, "caution");
  assert.equal(run({ email: null }).allowed, false);
});
test("suppression: email, domain or site on the do-not-contact list, plus Not interested / Unsubscribed, hard-block", () => {
  for (const s of [["jj@jjelectric.ca"], ["jjelectric.ca"]]) { const r = run({ suppression: new Set(s) }); assert.equal(r.allowed, false); assert.ok(ids(r, "block").includes("suppressed")); }
  assert.equal(isSuppressed("A@B.ca", "b.ca", ["B.CA"]), true, "array form is case-normalised");
  assert.equal(isSuppressed("a@b.ca", "b.ca", ["b.ca"]), true);
  for (const status of ["Not interested", "Unsubscribed"]) assert.equal(run({ meta: { status } }).allowed, false);
  assert.equal(run({ meta: { status: "Replied" } }).allowed, true);
  const u = unsubscribeRecord({ lead, email: "jj@jjelectric.ca", now: NOW }); assert.equal(u.type, "unsubscribe");
});
test("blocks: site says no solicitation; two emails already sent; follow-up too soon warns; daily pace warns", () => {
  assert.equal(run({ enrich: en({ signals: { noSolicit: true } }) }).allowed, false);
  assert.equal(run({ meta: { emailCount: MAX_TOUCHES } }).allowed, false);
  const soon = run({ meta: { emailCount: 1, emailedAt: new Date(NOW - 2 * 86400000).toISOString() } }); assert.equal(soon.allowed, true); assert.ok(ids(soon, "warn").includes("wait"));
  const later = run({ meta: { emailCount: 1, emailedAt: new Date(NOW - 6 * 86400000).toISOString() } }); assert.ok(!ids(later, "warn").includes("wait"));
  const pace = run({ sentToday: DAILY_SOFT_LIMIT }); assert.equal(pace.allowed, true); assert.ok(ids(pace, "warn").includes("pace"));
  assert.equal(run({ enrich: en({ emails: [{ email: "jj@jjelectric.ca", ownDomain: false, freeMail: true, page: "/" }] }) }).level, "caution");
});
test("consent log exports safely (spreadsheet formulas neutralised) and has the columns a regulator would ask for", () => {
  const r = run(); const rec = consentRecord({ lead: { ...lead, name: "=HYPERLINK(1)" }, enrich: en(), email: "jj@jjelectric.ca", assessment: r, subject: "+x", profile: P, now: NOW });
  const out = csv(CONSENT_HEAD, [consentRow(rec)]);
  assert.ok(out.includes("\"'=HYPERLINK(1)\"") && out.includes("\"'+x\"") && out.includes("own-site") && out.includes("https://jjelectric.ca/contact"));
  assert.deepEqual(CONSENT_HEAD.slice(0, 4), ["Type", "Date", "Business", "Email"]);
});

import { assessFor as _af } from "../public/js/compliance.js";
test("a business mailbox like waterloo@ is not blocked as a person's work address", () => {
  const ctx = { email: "waterloo@smiletown.ca", enrich: { emails: [{ email: "waterloo@smiletown.ca", role: "personal", freeMail: false }] }, lead: { id: "x", name: "Smile Town" }, profile: {}, meta: {} };
  const a = _af(ctx);
  assert.ok(!a.blockers.some((b) => b.id === "role"));
  const p = _af({ ...ctx, email: "john.smith@smiletown.ca", enrich: { emails: [{ email: "john.smith@smiletown.ca", role: "personal", freeMail: false }] } });
  assert.ok(!p.blockers.some((b) => b.id === "role"), "a person-style address is never blocked");
  assert.ok(p.warnings.some((b) => b.id === "role"), "but it carries a CASL note");
});

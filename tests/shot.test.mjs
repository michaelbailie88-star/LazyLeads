// HindSited's phone picture of their homepage: what the server lets through, when the app stops using it, and what the email shows.
import test from "node:test";
import assert from "node:assert/strict";
import { cleanAudit } from "../netlify/functions/ll-audit.mjs";
import { shotUrlOf, shotLabel, SHOT_USE_MS, waitingForSpeed, mergeAudit, renderAudit, SHOT_LABELS } from "../public/js/hindsited-bridge.js";
import { composeOutreach, shotNoteFor, shotForEmail } from "../public/js/email-composer.js";
import { ownerProfile } from "../public/js/profile.js";
import { scoreLead } from "../public/js/score.js";

const ID = "0123456789abcdef01234567", URL_OK = `https://hindsited.com/shot/${ID}.jpg`;
const NOW = new Date("2026-12-16T15:00:00Z");
const OWNER = { ...ownerProfile(), address: "1 Example St, Guelph, ON N1H 1A1", attested: true };
const issue = (rule, category, severity = "high") => ({ rule, category, severity, plainEnglish: "Plain " + rule, emailHook: "Something visible about " + rule + " on joes.ca that matters to a visitor.", evidence: "" });
const LEAD = { id: "n42", name: "Joe's Plumbing", catId: "plumber", catLabel: "Plumbers", city: "Guelph", province: "ON", website: "https://joes.ca/", phone: "+1 (519) 822-4410", street: "12 Main St", postcode: "N1H 1A1" };
const ENRICH = { status: "ok", kind: "site", site: "https://joes.ca/", finalUrl: "https://joes.ca/", emails: [{ email: "info@joes.ca", domain: "joes.ca", ownDomain: true, page: "/contact" }], phones: [], socials: {}, people: [], signals: {} };
const scored = () => scoreLead(LEAD, ENRICH, { now: NOW });
const audit = (issues, shot = { state: "done", url: URL_OK, at: "2026-12-10T10:00:00Z" }) => ({ reachable: true, topIssues: issues, issueCount: issues.length, checkedAt: "2026-12-16T13:00:00.000Z", fullScanUrl: "https://hindsited.com/?scan=https%3A%2F%2Fjoes.ca%2F", shot, savedAt: NOW.getTime() });
const mail = (a, extra = {}) => composeOutreach({ lead: LEAD, enrich: ENRICH, scored: scored(), profile: OWNER, to: ["info@joes.ca"], now: NOW, audit: a, ...extra });

test("cleanAudit: keeps only a well-formed hindsited.com picture address", () => {
  const raw = (shot) => cleanAudit({ url: "https://joes.ca/", reachable: true, topIssues: [], shot }).shot;
  assert.deepEqual(raw({ state: "done", url: URL_OK, at: "2026-12-10T10:00:00Z" }), { state: "done", url: URL_OK, at: "2026-12-10T10:00:00Z" });
  for (const bad of ["https://evil.example/shot/" + ID + ".jpg", "http://hindsited.com/shot/" + ID + ".jpg", "https://hindsited.com/shot/" + ID + ".jpg?x=1", "https://hindsited.com.evil.io/shot/" + ID + ".jpg", "https://hindsited.com/shot/../x.jpg", "javascript:alert(1)", "https://hindsited.com/shot/ABC.jpg"])
    assert.deepEqual(raw({ state: "done", url: bad }), { state: "error" }, bad);
  assert.deepEqual(raw({ state: "pending" }), { state: "pending" });
  assert.deepEqual(raw(undefined), { state: "none" }); assert.deepEqual(raw("x"), { state: "none" });
});
test("shotUrlOf: only a done picture, and not after 85 days (HindSited deletes at 90)", () => {
  const now = NOW.getTime();
  assert.equal(shotUrlOf(audit([]), now), URL_OK);
  assert.equal(shotUrlOf(audit([], { state: "pending" }), now), ""); assert.equal(shotUrlOf(null, now), ""); assert.equal(shotUrlOf({}, now), "");
  assert.equal(shotUrlOf(audit([], { state: "done", url: URL_OK, at: new Date(now - SHOT_USE_MS - 1000).toISOString() }), now), "");
  assert.equal(shotUrlOf(audit([], { state: "done", url: "https://x.example/a.jpg", at: new Date(now).toISOString() }), now), "");
});
test("waiting: a pending picture keeps the check waiting; giving up after 10 minutes", () => {
  const a = audit([], { state: "pending" }), now = NOW.getTime();
  assert.equal(waitingForSpeed(a, now), true); assert.equal(waitingForSpeed(a, now + 11 * 60 * 1000), false);
  assert.equal(waitingForSpeed(audit([]), now), false);
});
test("mergeAudit: a cached re-check that has no picture yet doesn't lose the one we have", () => {
  const prev = audit([]), next = { ...audit([], { state: "none" }), savedAt: 5 };
  assert.equal(mergeAudit(prev, next).shot.state, "done");
  assert.equal(mergeAudit(prev, { ...next, checkedAt: "2026-12-17T00:00:00Z" }).shot.state, "none");
});
test("the red label: only for things you can see on the page", () => {
  for (const r of Object.keys(SHOT_LABELS)) assert.ok(shotLabel(r), r);
  for (const r of ["no_https", "no_dmarc", "no_spf", "slow_mobile", "no_title", "noindex", "toString", "constructor", "__proto__", ""]) assert.equal(shotLabel(r), "", r);
  assert.equal(shotNoteFor(audit([issue("placeholder_contact", "mistakes"), issue("no_https", "trust")])), "Placeholder contact details on the page");
  assert.equal(shotNoteFor(audit([issue("no_https", "trust"), issue("no_dmarc", "email", "medium")])), "", "the lead issue is invisible: no label");
  assert.equal(shotNoteFor(null), "");
});
test("email: picture block with the ?m=e address, red label, link to the report; plain text has no picture", () => {
  const r = mail(audit([issue("placeholder_contact", "mistakes"), issue("no_https", "trust")]));
  assert.equal(r.shotUsed, true);
  assert.match(r.html, new RegExp(`<img src="${URL_OK.replace(/[.\/]/g, "\\$&")}\\?m=e" width="150"`));
  assert.match(r.html, /Placeholder contact details on the page/); assert.match(r.html, /joes\.ca on a phone/);
  assert.match(r.html, /<a href="https:\/\/hindsited\.com\/\?scan=[^"]+"[^>]*><img src=/, "the picture links to their report");
  assert.doesNotMatch(r.text, /hindsited\.com\/shot|\.jpg|\?m=e/);
  assert.equal((r.html.match(/<img /g) || []).length, 1 + (OWNER.logoUrl ? 1 : 0));
});
test("email: the picture sits right after the finding sentence", () => {
  const r = mail(audit([issue("placeholder_contact", "mistakes")]));
  const i = r.html.indexOf("One thing stood out"), j = r.html.indexOf("/shot/"), k = r.html.indexOf("I came across");
  assert.ok(i > 0 && j > i && k > j, `${i} ${j} ${k}`);
});
test("email: no label when the lead finding is invisible; picture still shown", () => {
  const r = mail(audit([issue("no_https", "trust")]));
  assert.match(r.html, /<img src="https:\/\/hindsited\.com\/shot\//); assert.doesNotMatch(r.html, /#fee2e2/);
});
test("email: no picture when switched off, pending, a follow-up, unreachable, or expired", () => {
  const a = audit([issue("placeholder_contact", "mistakes")]);
  const has = (r) => /hindsited\.com\/shot\//.test(r.html);
  assert.equal(has(mail(a, { withShot: false })), false);
  assert.equal(has(mail(audit([issue("placeholder_contact", "mistakes")], { state: "pending" }))), false);
  assert.equal(has(mail(a, { followUp: { step: 1, daysAgo: 4, last: false } })), false);
  assert.equal(has(mail({ ...a, reachable: false })), false);
  assert.equal(has(mail(audit([issue("placeholder_contact", "mistakes")], { state: "done", url: URL_OK, at: "2026-06-01T00:00:00Z" }))), false);
  assert.equal(has(mail(null)), false);
  assert.equal(shotForEmail(a, { withShot: true }).url, URL_OK + "?m=e");
});
test("card: shows the picture with the label, or a waiting line; nothing for a site that did not load", () => {
  const els = [];
  const h = (tag, attrs, ...kids) => { const e = { tag, attrs: attrs || {}, kids: kids.flat(9).filter((k) => k != null) }; els.push(e); return e; };
  const link = (href, text) => h("a", { href }, text);
  const all = (n) => (n && n.kids ? [n, ...n.kids.flatMap(all)] : [n]);
  const done = renderAudit(audit([issue("placeholder_contact", "mistakes")]), { h, link, onRun() {}, now: NOW.getTime(), shotNote: "Placeholder contact details on the page" });
  const nodes = all(done);
  assert.ok(nodes.some((n) => n && n.tag === "img" && n.attrs.src === URL_OK));
  assert.ok(nodes.some((n) => n && n.attrs && n.attrs.class === "hs-redlab" && n.kids[0] === "Placeholder contact details on the page"));
  const wait = all(renderAudit(audit([], { state: "pending" }), { h, link, onRun() {}, now: NOW.getTime() }));
  assert.ok(wait.some((n) => typeof n === "string" && /Taking a picture/.test(n)));
  const down = all(renderAudit({ ...audit([], { state: "pending" }), reachable: false }, { h, link, onRun() {}, now: NOW.getTime() }));
  assert.ok(!down.some((n) => typeof n === "string" && /Taking a picture/.test(n)));
});

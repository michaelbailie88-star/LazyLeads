import test from "node:test";
import assert from "node:assert/strict";
import { emailLink, fullScanLink } from "../public/js/hindsited-bridge.js";
import { proofFromAudit, composeOutreach } from "../public/js/email-composer.js";
import { cleanAudit } from "../netlify/functions/ll-audit.mjs";
import { ownerProfile } from "../public/js/profile.js";

const Q = "https://hindsited.com/q/abcdef0123456789abcdef01";
const SCAN = "https://hindsited.com/?scan=https%3A%2F%2Fguelphdentalcare.ca%2F&lp=v1.abc.def";
const audit = (over = {}) => ({ url: "https://guelphdentalcare.ca/", reachable: true, fullScanUrl: SCAN, quickUrl: Q, mobileSpeedScore: 41,
  topIssues: [{ rule: "slow_mobile", category: "speed", severity: "high", plainEnglish: "Your site is slow on phones", emailHook: "Google's own speed test gives your homepage 41/100 on phones, and slow pages lose visitors before they load." }],
  shot: { state: "done", url: "https://hindsited.com/shot/abcdef0123456789abcdef01.jpg", at: "2026-12-16T10:00:00Z" }, ...over });

test("emailLink prefers the quick report, carries the Hot Lead code, drops it when alerts are off", () => {
  assert.equal(emailLink(audit()), Q + "?lp=v1.abc.def");
  assert.equal(emailLink(audit(), { partner: false }), Q);
});
test("emailLink falls back to the scan link when there is no picture yet, and never to a foreign link", () => {
  assert.equal(emailLink(audit({ quickUrl: "" })), SCAN);
  assert.equal(emailLink(audit({ quickUrl: "https://evil.example/q/abcdef0123456789abcdef01" })), SCAN);
  assert.equal(emailLink(null), "");
});
test("cleanAudit keeps only a well-formed quick link", () => {
  assert.equal(cleanAudit(audit()).quickUrl, Q);
  assert.equal(cleanAudit(audit({ quickUrl: "https://hindsited.com/q/../x" })).quickUrl, "");
  assert.equal(cleanAudit(audit({ quickUrl: "http://hindsited.com/q/abcdef0123456789abcdef01" })).quickUrl, "");
});
test("the email links to the quick report and shows the picture; a pasted full report link wins", () => {
  const lead = { id: "x", name: "Guelph Dental Care", website: "https://guelphdentalcare.ca/", city: "Guelph", category: "dentist", email: "info@guelphdentalcare.ca" };
  const base = { lead, enrich: { signals: {}, emails: [] }, scored: { score: 50 }, profile: { ...ownerProfile(), attested: true }, audit: audit(), to: ["info@guelphdentalcare.ca"], now: new Date("2026-12-16T12:00:00Z") };
  const a = composeOutreach({ ...base });
  assert.ok(a.html.includes(Q), "quick report link in the email");
  assert.ok(a.html.includes("/shot/abcdef0123456789abcdef01.jpg"), "phone picture in the email");
  const b = composeOutreach({ ...base, reportUrl: "https://hindsited.com/r/11111111-2222-3333-4444-555555555555" });
  assert.ok(b.html.includes("/r/11111111-2222-3333-4444-555555555555"), "the full report link is used when you have one");
  assert.ok(b.html.includes("/shot/abcdef0123456789abcdef01.jpg"), "still shows the homepage picture");
});

test("the owner's email lists LazyLeads among the live sites, studio site first, no duplicates", async () => {
  const { LIVE_SITES } = await import("../public/js/config.js");
  const { ownerProfile } = await import("../public/js/profile.js");
  assert.equal(LIVE_SITES[0].url, "https://thelazycreatorcompany.com");
  const ll = LIVE_SITES.filter((s) => s.url === "https://lazyleads.net");
  assert.equal(ll.length, 1); assert.equal(ll[0].name, "LazyLeads"); assert.ok(ll[0].blurb.length > 20);
  assert.equal(new Set(LIVE_SITES.map((s) => s.url)).size, LIVE_SITES.length);
  assert.ok(ownerProfile().work.some((w) => w.url === "https://lazyleads.net"));
});

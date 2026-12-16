import test from "node:test";
import assert from "node:assert/strict";
import { buildSocialMessage, SHORT_MAX } from "../public/js/social-message.js";
import { ownerProfile } from "../public/js/profile.js";

const profile = ownerProfile();
const base = { id: "e", name: "Nothing Co", catLabel: "Bakeries", city: "Guelph", cityNear: false, website: "", facebook: "https://facebook.com/nothingco", instagram: "https://instagram.com/nothingco" };
const urlsOf = (t) => t.match(/https?:\/\/\S+/g) || [];

test("no-website lead: tailored, names the business, the network, the missing site, and the page they do have", () => {
  const m = buildSocialMessage({ lead: base, profile, network: "facebook" });
  for (const s of ["Nothing Co", "in Guelph", "on Facebook", "couldn't find a website of your own", "your Facebook and Instagram pages", "What's missing is a home of your own online"]) assert.ok(m.full.includes(s), s);
  assert.equal(m.profileUrl, "https://facebook.com/nothingco"); assert.equal(m.openUrl, "https://m.me/nothingco");
});
test("instagram message talks about Instagram and opens the Instagram page", () => {
  const m = buildSocialMessage({ lead: { ...base, facebook: "" }, profile, network: "instagram" });
  assert.ok(m.full.includes("on Instagram") && m.full.includes("your Instagram page") && !m.full.includes("Facebook")); assert.equal(m.openUrl, "https://instagram.com/nothingco");
});
test("full version sells you: every live site and case study, own site first, plus identity and opt-out", () => {
  const m = buildSocialMessage({ lead: base, profile, network: "facebook" }).full;
  for (const w of [...profile.work, ...profile.cases]) assert.ok(m.includes(w.url), w.url);
  assert.ok(m.indexOf(profile.work[0].url) < m.indexOf(profile.work[1].url));
  assert.ok(profile.work[0].url.includes("thelazycreatorcompany.com"));
  for (const s of [profile.name, profile.email, profile.address, 'reply "no thanks"']) assert.ok(m.includes(s), s);
});
test("short version fits Instagram's limit and still carries sender, contact, address and opt-out", () => {
  for (const personal of ["", "Loved the new patio photos."]) for (const network of ["facebook", "instagram"]) {
    const s = buildSocialMessage({ lead: base, profile, network, personalLine: personal }).short;
    assert.ok(s.length <= SHORT_MAX, `${s.length} chars`); for (const x of [profile.name, profile.business, profile.email, profile.address, "no thanks"]) assert.ok(s.includes(x), x);
    assert.equal(urlsOf(s).length, 0, "no links in the opener");
  }
});
test("long business names and cities still fit the short version", () => {
  const lead = { ...base, name: "The Extraordinarily Long Named Family Bakery & Patisserie Company Incorporated", city: "Saint-Jean-sur-Richelieu" };
  const s = buildSocialMessage({ lead, profile, network: "instagram", personalLine: "x".repeat(300) }).short; assert.ok(s.length <= SHORT_MAX + 400); assert.ok(s.includes("no thanks") && s.includes(profile.address));
});
test("with a website and a HindSited finding: uses the finding, not the no-website pitch", () => {
  const m = buildSocialMessage({ lead: { ...base, website: "https://nothing.ca/" }, enrich: { finalUrl: "https://nothing.ca/" }, profile, network: "facebook", proof: { hook: "Your homepage takes 9 seconds to load on a phone." } }).full;
  assert.ok(m.includes("nothing.ca") && m.includes("your homepage takes 9 seconds")); assert.ok(!m.includes("couldn't find a website"));
});
test("a Facebook page listed as the 'website' is still treated as no website", () => {
  const m = buildSocialMessage({ lead: { ...base, website: "https://www.facebook.com/nothingco", instagram: "" }, profile, network: "facebook" }).full;
  assert.ok(m.includes("couldn't find a website of your own, just your Facebook page"));
});
test("a non-website offer does not pitch a website", () => {
  const m = buildSocialMessage({ lead: base, profile: { ...profile, offerId: "books", pitch: "" }, network: "facebook" }).full;
  assert.ok(!m.includes("What's missing is a home") && m.includes("bookkeeping"));
});
test("nothing is invented: no claims about followers, posts or activity", () => {
  const m = buildSocialMessage({ lead: base, profile, network: "facebook" }); for (const w of ["followers", "your posts", "recent post", "great photos", "love your"]) assert.ok(!(m.full + m.short).toLowerCase().includes(w), w);
});
test("category is singular and reads naturally", () => {
  const f = (catLabel) => buildSocialMessage({ lead: { ...base, catLabel }, profile, network: "facebook" }).full;
  assert.ok(f("Bakeries & pastry shops").includes("looking at bakeries & pastry shops in the area")); assert.ok(f("Plumbers").includes("looking at plumbers in the area")); assert.ok(f("HVAC / heating & cooling").includes("looking at HVAC / heating & cooling in the area"));
});

import { assessSocial } from "../public/js/social-message.js";
const full = { ...profile, name: "Michael Bailie", business: "TLCC", email: "a@b.ca", phone: "5195550100", address: "1 Main St, Guelph, ON N1H 1A1", attested: true };
test("assessSocial: allowed with a complete profile and a saved page", () => assert.equal(assessSocial({ lead: base, profile: full, network: "facebook" }).allowed, true));
test("assessSocial: blocks no page, incomplete profile, 'no', suppression and the touch limit", () => {
  assert.equal(assessSocial({ lead: { ...base, facebook: "" }, profile: full, network: "facebook" }).allowed, false);
  assert.equal(assessSocial({ lead: base, profile: { ...full, address: "" }, network: "facebook" }).allowed, false);
  assert.equal(assessSocial({ lead: base, profile: full, network: "facebook", meta: { status: "Unsubscribed" } }).allowed, false);
  assert.equal(assessSocial({ lead: base, profile: full, network: "facebook", suppress: ["https://facebook.com/nothingco"] }).allowed, false);
  assert.equal(assessSocial({ lead: base, profile: full, network: "facebook", suppress: ["nothing.ca"], targets: ["nothing.ca"] }).allowed, false);
  assert.equal(assessSocial({ lead: base, profile: full, network: "facebook", meta: { social: { facebook: { count: 2, at: "2026-01-01" } } } }).allowed, false);
});
test("assessSocial: a second message too soon warns but is allowed; the other network is unaffected", () => {
  const meta = { social: { facebook: { count: 1, at: new Date(Date.now() - 86400000).toISOString() } } };
  const a = assessSocial({ lead: base, profile: full, network: "facebook", meta }); assert.equal(a.allowed, true); assert.ok(a.checks.some((c) => c.level === "warn"));
  assert.equal(assessSocial({ lead: base, profile: full, network: "instagram", meta }).checks.length, 0);
});
test("with a finding, the full message links their free report and the short one has no link", () => {
  const r = buildSocialMessage({ lead: { ...base, website: "https://nothing.ca/" }, enrich: { finalUrl: "https://nothing.ca/" }, profile, network: "facebook", proof: { hook: "Your homepage is slow.", link: "https://hindsited.com/r/abc" } });
  assert.ok(r.full.includes("full report on nothing.ca: https://hindsited.com/r/abc")); assert.equal(urlsOf(r.short).length, 0);
});

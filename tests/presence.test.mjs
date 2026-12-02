import test from "node:test";
import assert from "node:assert/strict";
import { socialUrl, presenceOf, tally, matchesPresence } from "../public/js/presence.js";

test("socialUrl accepts links and handles, rejects other sites and search pages", () => {
  assert.equal(socialUrl("facebook", "https://www.facebook.com/SweetCrumbs/"), "https://facebook.com/SweetCrumbs");
  assert.equal(socialUrl("instagram", "@sweet.crumbs"), "https://instagram.com/sweet.crumbs");
  assert.equal(socialUrl("instagram", "instagram.com/sweet.crumbs/?hl=en"), "https://instagram.com/sweet.crumbs");
  assert.equal(socialUrl("facebook", "https://instagram.com/x"), "");
  assert.equal(socialUrl("facebook", "https://www.facebook.com/search/top?q=bakery"), "");
  assert.equal(socialUrl("facebook", "https://facebook.com/"), "");
  assert.equal(socialUrl("facebook", "https://facebook.com/profile.php?id=1000"), "https://facebook.com/profile.php?id=1000");
  assert.equal(socialUrl("instagram", ""), ""); assert.equal(socialUrl("instagram", "a"), "");
});
test("presenceOf: site, social-only (fb / ig / both) and nothing", () => {
  assert.equal(presenceOf({ website: "https://a.ca" }).kind, "site");
  assert.equal(presenceOf({ facebook: "https://facebook.com/a" }).kind, "fb");
  assert.equal(presenceOf({ instagram: "https://instagram.com/a" }).kind, "ig");
  assert.equal(presenceOf({ facebook: "https://facebook.com/a", instagram: "https://instagram.com/a" }).kind, "both");
  assert.equal(presenceOf({}).kind, "none"); assert.equal(presenceOf({}).group, "none");
});
test("a 'website' that is really a Facebook or Instagram page counts as social-only", () => {
  const p = presenceOf({ website: "https://www.facebook.com/joesplumbing" }); assert.equal(p.web, false); assert.equal(p.kind, "fb"); assert.equal(p.fb, "https://facebook.com/joesplumbing");
  assert.equal(presenceOf({ website: "instagram.com/joes" }).kind, "ig");
});
test("socials found by the site scan count too", () => {
  assert.equal(presenceOf({ website: "https://a.ca" }, { socials: { facebook: "https://facebook.com/a", instagram: "https://instagram.com/a", tiktok: "https://tiktok.com/@a" } }).other, 1);
  assert.equal(presenceOf({}, { socials: { facebook: "https://facebook.com/a" } }).kind, "fb");
});
test("tally and filters agree", () => {
  const ps = [{ website: "https://a.ca" }, { facebook: "https://facebook.com/b" }, { instagram: "https://instagram.com/c" }, { facebook: "https://facebook.com/d", instagram: "https://instagram.com/d" }, {}, {}].map((l) => presenceOf(l));
  const t = tally(ps);
  assert.deepEqual([t.total, t.site, t.nosite, t.social, t.none, t.fbOnly, t.igOnly, t.both, t.anyFb, t.anyIg], [6, 1, 5, 3, 2, 1, 1, 1, 2, 2]);
  for (const [f, n] of [["", 6], ["nosite", 5], ["social", 3], ["none", 2], ["site", 1], ["find", 3]]) assert.equal(ps.filter((p) => matchesPresence(p, f)).length, n, f);
  assert.equal(t.site + t.social + t.none, t.total);
});
test("'find' filter and tally count businesses with no Facebook or Instagram yet, including ones with a website", () => {
  const ps = [{ website: "https://a.ca" }, { website: "https://b.ca", facebook: "https://facebook.com/b" }, {}].map((l) => presenceOf(l));
  assert.equal(tally(ps).find, 2); assert.equal(ps.filter((p) => matchesPresence(p, "find")).length, 2);
});

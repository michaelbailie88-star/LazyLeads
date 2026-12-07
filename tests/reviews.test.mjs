import test from "node:test";
import assert from "node:assert/strict";
import { reviewSignals, analyzeSite, visibleText } from "../netlify/lib/extract.mjs";
import { siteFindings, scoreLead } from "../public/js/score.js";
import { buildEmail } from "../public/js/email.js";

const sig = (extra = {}) => ({ https: true, viewport: true, h1: true, titleLen: 40, descriptionLen: 90, hasForm: true, telLink: true, fetchMs: 800, copyrightAge: 0, copyrightYear: 2026, localBusinessSchema: true, legacy: false, thin: false, parked: false, placeholder: false, ...extra });
const kinds = (html) => reviewSignals(html, visibleText(html));

test("finds review proof from markup, links, widgets and testimonial text", () => {
  assert.deepEqual(kinds('<script type="application/ld+json">{"@type":"AggregateRating","ratingValue":"4.9"}</script>'), ["markup"]);
  assert.ok(kinds('<a href="https://g.page/r/abc123/review">Review us</a>').includes("link"));
  assert.ok(kinds('<a href="https://search.google.com/local/writereview?placeid=x">x</a>').includes("link"));
  assert.ok(kinds('<div class="elfsight-app-1"></div>').includes("widget"));
  assert.ok(kinds("<h2>What our customers say</h2><p>Great work</p>").includes("text"));
  assert.ok(kinds("<h2>Testimonials</h2>").includes("text"));
});
test("does not invent review proof from ordinary words", () => {
  assert.deepEqual(kinds("<p>We review your plumbing, then preview the quote. Reviewed by licensed staff.</p>"), []);
  assert.deepEqual(kinds('<a href="https://facebook.com/bobplumbing">Facebook</a>'), []);
});
test("analyzeSite reports reviewProof true and false", () => {
  const no = analyzeSite("<title>Bob Plumbing</title><body>" + "We fix pipes. ".repeat(40) + "</body>", "We fix pipes. ".repeat(40), { finalUrl: "https://bob.ca/" });
  assert.equal(no.reviewProof, false); assert.deepEqual(no.reviewKinds, []);
  const yes = analyzeSite("<title>Bob</title><body><h2>Testimonials</h2>" + "We fix pipes. ".repeat(40) + "</body>", "Testimonials " + "We fix pipes. ".repeat(40), { finalUrl: "https://bob.ca/" });
  assert.equal(yes.reviewProof, true);
});
test("flags the gap only when the page was read and has no review proof", () => {
  const has = (s) => siteFindings(s).issues.some((i) => i.id === "no_reviews");
  assert.equal(has(sig({ reviewProof: false })), true);
  assert.equal(has(sig({ reviewProof: true })), false);
  assert.equal(has(sig()), false, "older scans without the field are not flagged");
  assert.equal(has(sig({ reviewProof: false, thin: true })), false);
  assert.equal(has(sig({ reviewProof: false, parked: true })), false);
  assert.ok(siteFindings(sig({ reviewProof: true })).good.some((g) => g.id === "reviews"));
});
test("the gap adds to the score with a plain reason, and shows in the email", () => {
  const lead = { id: "a", name: "Bob Plumbing", catLabel: "Plumber", catId: "plumber", city: "Fergus", province: "ON", website: "https://bob.ca" };
  const enrich = (rp) => ({ status: "ok", kind: "site", site: "https://bob.ca/", finalUrl: "https://bob.ca/", emails: [{ email: "bob@bob.ca", source: "site" }], phones: [], socials: {}, people: [], signals: sig({ reviewProof: rp }) });
  const a = scoreLead(lead, enrich(false), { now: new Date("2026-12-07") }), b = scoreLead(lead, enrich(true), { now: new Date("2026-12-07") });
  const r = a.reasons.find((x) => /No reviews shown/.test(x.text));
  assert.ok(r && r.pts === 5 && r.k === "need");
  assert.equal(a.parts.need - b.parts.need, 5);
  assert.ok(!b.reasons.some((x) => /No reviews shown/.test(x.text)));
  const profile = { name: "Michael", business: "TLCC", email: "m@x.ca", phone: "519", address: "83 Conroy Crescent, Guelph, ON", website: "https://x.ca", offerId: "web", work: [], cases: [] };
  const e = buildEmail({ lead, enrich: enrich(false), scored: a, profile });
  assert.match(e.text, /customer reviews or testimonials/);
  assert.doesNotMatch(buildEmail({ lead, enrich: enrich(true), scored: b, profile }).text, /customer reviews or testimonials/);
});

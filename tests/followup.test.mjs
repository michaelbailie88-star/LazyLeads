import test from "node:test";
import assert from "node:assert/strict";
import { buildEmail } from "../public/js/email.js";
import { buildSocialMessage } from "../public/js/social-message.js";
import { scoreLead } from "../public/js/score.js";

const profile = { name: "Michael", business: "TLCC", email: "m@x.ca", phone: "519", address: "83 Conroy Crescent, Guelph, ON", website: "https://x.ca", offerId: "web", work: [{ name: "Site", url: "https://s.ca" }], cases: [{ name: "Case", url: "https://c.ca" }], facebook: "" };
const lead = { id: "a", name: "Bob Plumbing", catLabel: "Plumber", city: "Fergus", province: "ON", website: "", facebook: "https://facebook.com/bob" };
const scored = scoreLead(lead, null, new Date());
const first = buildEmail({ lead, enrich: null, scored, profile });

test("first email is unchanged when there is no follow-up", () => {
  const same = buildEmail({ lead, enrich: null, scored, profile, followUp: null });
  assert.equal(same.text, first.text); assert.equal(same.subject, first.subject);
  const step0 = buildEmail({ lead, enrich: null, scored, profile, followUp: { step: 0 } });
  assert.equal(step0.text, first.text);
});
test("follow-up is a short nudge that keeps sender details and the opt-out", () => {
  const f = buildEmail({ lead, enrich: null, scored, profile, followUp: { step: 1, last: false, daysAgo: 4 } });
  assert.equal(f.subject, "Following up: " + first.subject);
  assert.doesNotMatch(f.subject, /^Re:/i);
  assert.match(f.text, /I emailed you 4 days ago/);
  assert.ok(f.text.length < first.text.length);
  assert.ok(!/A few things I've built|Case studies|What you get/.test(f.text));
  assert.match(f.text, /83 Conroy Crescent/); assert.match(f.text, /no thanks/); assert.match(f.html, /unsubscribe/i);
  assert.match(f.text, /Michael/);
});
test("the final nudge says it is the last", () => {
  const f = buildEmail({ lead, enrich: null, scored, profile, followUp: { step: 2, last: true, daysAgo: 7 } });
  assert.match(f.text, /one last time/); assert.match(f.text, /last note/);
});
test("DM follow-up is compact, signed, and carries the opt-out", () => {
  const m = buildSocialMessage({ lead, profile, network: "facebook", followUp: { step: 1, last: false, daysAgo: 3 } });
  assert.match(m.short, /3 days ago/); assert.equal(m.short, m.full);
  assert.match(m.short, /Conroy Crescent/); assert.match(m.short, /no thanks/i);
  assert.ok(m.short.length <= 950);
  const first1 = buildSocialMessage({ lead, profile, network: "facebook" });
  assert.doesNotMatch(first1.short, /messaged you here/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { buildEmail } from "../public/js/email.js";
import { buildSocialMessage } from "../public/js/social-message.js";
import { buildMockup } from "../public/js/mockup.js";
import { scoreLead } from "../public/js/score.js";

test("white-label: nothing a prospect sees mentions LazyLeads", () => {
  const profile = { name: "Michael", business: "TLCC", email: "m@x.ca", phone: "519", address: "83 Conroy Crescent, Guelph, ON", website: "https://x.ca", offerId: "web", work: [{ name: "Site", url: "https://s.ca" }], cases: [{ name: "Case", url: "https://c.ca" }], facebook: "", accent: "#0b1020" };
  const none = { id: "a", name: "Bob Plumbing", catLabel: "Plumber", city: "Fergus", province: "ON", website: "", facebook: "https://facebook.com/bob", phone: "(519) 555-0101" };
  const site = { ...none, id: "b", website: "https://bob.ca" };
  const seen = [];
  for (const lead of [none, site]) {
    const scored = scoreLead(lead, null, new Date());
    const e = buildEmail({ lead, enrich: null, scored, profile }); seen.push(e.subject, e.text, e.html || "");
    const f = buildEmail({ lead, enrich: null, scored, profile, followUp: { step: 1, last: true, daysAgo: 4 } }); seen.push(f.subject, f.text, f.html || "");
    for (const network of ["facebook", "instagram"]) { const m = buildSocialMessage({ lead, profile, network }); seen.push(m.full, m.short); }
  }
  seen.push(buildMockup({ lead: none, profile }));
  for (const s of seen) assert.ok(!/lazy\s*leads/i.test(String(s)), "found a LazyLeads mention in prospect-facing output");
});

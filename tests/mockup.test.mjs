import test from "node:test";
import assert from "node:assert/strict";
import { buildMockup, mockupAvailable } from "../public/js/mockup.js";

const lead = { id: "a", name: "Bob's <b>Plumbing</b>", catLabel: "Plumber", city: "Fergus", province: "ON", street: "5 Main St", phone: "(519) 555-0101", hours: "Mo-Fr 08:00-17:00", facebook: "https://facebook.com/bobs", website: "" };

test("mockup uses only found facts and escapes them", () => {
  const h = buildMockup({ lead, profile: { business: "TLCC", accent: "#0b1020" } });
  assert.match(h, /Bob&#39;s &lt;b&gt;Plumbing&lt;\/b&gt;/);
  assert.ok(!h.includes("<b>Plumbing</b>"));
  assert.match(h, /tel:5195550101/);
  assert.match(h, /Mo-Fr 08:00-17:00/);
  assert.match(h, /facebook\.com\/bobs/);
  assert.match(h, /not a live website/);
  assert.match(h, /made by TLCC/);
});
test("mockup has no scripts, no outside loads, and invents nothing", () => {
  const h = buildMockup({ lead: { name: "X Co" } });
  assert.ok(!/<script|src=|@import|url\(/i.test(h));
  assert.ok(!/\b(reviews?|years|award|guarantee|licensed|insured)\b/i.test(h));
  assert.match(h, /Contact details go here/);
});
test("bad links and colours are rejected", () => {
  const h = buildMockup({ lead: { ...lead, facebook: "javascript:alert(1)" }, profile: { accent: "red;}</style>" } });
  assert.ok(!h.includes("javascript:"));
  assert.ok(h.includes("#0f4c5c"));
});
test("only offered when they have no website of their own", () => {
  assert.equal(mockupAvailable(lead, null), true);
  assert.equal(mockupAvailable({ ...lead, website: "https://bobs.ca" }, null), false);
  assert.equal(mockupAvailable({ ...lead, website: "https://facebook.com/bobs" }, null), true);
});

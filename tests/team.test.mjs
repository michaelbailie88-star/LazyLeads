import test from "node:test";
import assert from "node:assert/strict";
import teamHandler from "../netlify/functions/ll-team.mjs";
import { __setStore, createCode, setTier, authorize, recordUse, listSeats, SEATS_MAX } from "../netlify/lib/access.mjs";
import { buildEmail } from "../public/js/email.js";
import { buildSocialMessage } from "../public/js/social-message.js";
import { buildMockup } from "../public/js/mockup.js";
import { scoreLead } from "../public/js/score.js";

class FakeStore { constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v ? JSON.parse(v) : null; }
  async setJSON(k, v) { this.m.set(k, JSON.stringify(v)); }
  async delete(k) { this.m.delete(k); }
  async list({ prefix = "" } = {}) { return { blobs: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; } }
const call = (code, body) => teamHandler(new Request("http://x/api/ll-team", { method: "POST", headers: { "content-type": "application/json", "x-ll-code": code }, body: JSON.stringify(body) }));
const authReq = (code) => new Request("http://x/", { headers: { "x-ll-code": code } });
async function setup(tier = "pro") {
  process.env.LAZYLEADS_KEY = "owner-key-long-enough-123";
  __setStore(new FakeStore());
  const c = (await createCode({ label: "boss", limit: 0, tier: "free" })).code; await setTier(c, { tier });
  return c;
}

test("only a Pro owner can add seats; starter and free cannot", async () => {
  const starter = await setup("starter");
  assert.equal((await call(starter, { action: "add", label: "Sam" })).status, 403);
  assert.equal((await (await call(starter, { action: "list" })).json()).eligible, false);
  const pro = await setup("pro");
  const r = await call(pro, { action: "add", label: "Sam" }); assert.equal(r.status, 200);
  const j = await r.json(); assert.match(j.seat.code, /^LL-[A-Z0-9]{4}-[A-Z0-9]{4}$/); assert.equal(j.seats.length, 1);
  assert.equal((await call(pro, { action: "add", label: "  " })).status, 400, "needs a name");
});

test("at most three seats", async () => {
  const pro = await setup();
  for (let i = 0; i < SEATS_MAX; i++) assert.equal((await call(pro, { action: "add", label: "T" + i })).status, 200);
  assert.equal((await call(pro, { action: "add", label: "Extra" })).status, 400);
  assert.equal((await listSeats(pro)).length, SEATS_MAX);
});

test("a seat gets the owner's plan and shares one monthly scan pool; a seat can't manage seats", async () => {
  const pro = await setup();
  const seat = (await (await call(pro, { action: "add", label: "Sam" })).json()).seat.code;
  const a = await authorize(authReq(seat)); assert.equal(a.ok, true); assert.equal(a.tier, "pro"); assert.equal(a.seat, true); assert.equal(a.quota.limit, 300); assert.equal(a.search.limit, null);
  await recordUse(a, 2, new Date(), "a.ca");
  const owner = await authorize(authReq(pro)); assert.equal(owner.quota.used, 2, "seat scans count on the owner's pool");
  await recordUse(owner, 3, new Date(), "b.ca");
  assert.equal((await authorize(authReq(seat))).quota.used, 5, "and the owner's scans show on the seat");
  assert.equal((await call(seat, { action: "add", label: "Nope" })).status, 403);
  const lst = await (await call(seat, { action: "list" })).json(); assert.equal(lst.eligible, false); assert.equal(lst.seat, true);
});

test("removing a seat ends its access; pausing or downgrading the owner pauses the seats", async () => {
  const pro = await setup();
  const seat = (await (await call(pro, { action: "add", label: "Sam" })).json()).seat.code;
  assert.equal((await call(pro, { action: "remove", code: "LL-AAAA-AAAA" })).status, 404);
  assert.equal((await authorize(authReq(seat))).ok, true);
  await setTier(pro, { tier: "starter" });
  const paused = await authorize(authReq(seat)); assert.equal(paused.ok, false); assert.equal(paused.status, 403);
  await setTier(pro, { tier: "pro" });
  assert.equal((await authorize(authReq(seat))).ok, true);
  assert.equal((await call(pro, { action: "remove", code: seat })).status, 200);
  assert.equal((await authorize(authReq(seat))).ok, false);
  assert.equal((await listSeats(pro)).length, 0);
});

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

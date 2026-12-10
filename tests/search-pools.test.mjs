import test from "node:test";
import assert from "node:assert/strict";
import searchHandler from "../netlify/functions/ll-search.mjs";
import sessionHandler from "../netlify/functions/ll-session.mjs";
import { __setStore, createCode, setTier, PLANS, SCOPES, bucketOf, poolTotal, monthKey } from "../netlify/lib/access.mjs";

class FakeStore { constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v ? JSON.parse(v) : null; }
  async setJSON(k, v) { this.m.set(k, JSON.stringify(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { blobs: [...this.m.keys()].map((key) => ({ key })) }; } }
const post = (fn, h, body) => fn(new Request("http://x/api/x", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body || {}) }));
const search = (code, body) => post(searchHandler, { "x-ll-code": code }, body);
const session = async (code) => (await post(sessionHandler, { "x-ll-code": code })).json();
const mk = async (tier) => { __setStore(new FakeStore()); const c = (await createCode({ tier: "free" })).code; await setTier(c, { tier }); return c; };

test("plan numbers: Starter 20/15/10/5 = 50 searches and 50 scans; Pro 40/30/20/10 = 100 searches and 150 scans", () => {
  assert.deepEqual(PLANS.starter.pools, { city: 20, "10": 15, "25": 10, "50": 5 }); assert.equal(poolTotal(PLANS.starter), 50); assert.equal(PLANS.starter.scans, 50);
  assert.deepEqual(PLANS.pro.pools, { city: 40, "10": 30, "25": 20, "50": 10 }); assert.equal(poolTotal(PLANS.pro), 100); assert.equal(PLANS.pro.scans, 150);
  assert.deepEqual(SCOPES, ["city", "10", "25", "50"]);
});
test("a search draws from the pool for its distance; province and country searches use the 50 km pool", () => {
  assert.equal(bucketOf("city", false), "city"); assert.equal(bucketOf("10"), "10"); assert.equal(bucketOf("25"), "25"); assert.equal(bucketOf("50"), "50");
  assert.equal(bucketOf("12"), "25"); assert.equal(bucketOf("5"), "10"); assert.equal(bucketOf("city", true), "50"); assert.equal(bucketOf(undefined), "city");
});
test("Starter: each distance runs out on its own, the others stay open", async () => {
  const c = await mk("starter");
  let s = await session(c); assert.equal(s.search.limit, 50); assert.equal(s.search.by["50"].limit, 5); assert.equal(s.search.used, 0);
  for (let i = 0; i < 5; i++) { assert.equal((await search(c, { action: "check", sc: "50" })).status, 200); const r = await (await search(c, { action: "record", found: 9, fp: "f" + i, sc: "50" })).json(); assert.equal(r.counted, true); }
  const blocked = await search(c, { action: "check", sc: "50" }); assert.equal(blocked.status, 402);
  const j = await blocked.json(); assert.equal(j.bucket, "50"); assert.match(j.error, /50 km/); assert.match(j.error, /Pro/);
  assert.equal((await search(c, { action: "check", sc: "city" })).status, 200);
  assert.equal((await search(c, { action: "check", sc: "25" })).status, 200);
  assert.equal((await search(c, { action: "check", sc: "city", wide: true })).status, 402); // a province or country search is the 50 km pool
  s = await session(c); assert.equal(s.search.used, 5); assert.equal(s.search.by["50"].used, 5); assert.equal(s.search.by.city.used, 0);
});
test("the same search at the same distance within 10 minutes is free; widening the distance is a new search", async () => {
  const c = await mk("pro");
  const a = await (await search(c, { action: "record", found: 4, fp: "same", sc: "city" })).json(); assert.equal(a.counted, true);
  const b = await (await search(c, { action: "record", found: 4, fp: "same", sc: "city" })).json(); assert.equal(b.counted, false); assert.equal(b.repeat, true);
  const w = await (await search(c, { action: "record", found: 4, fp: "same", sc: "25" })).json(); assert.equal(w.counted, true);
  const s = await session(c); assert.equal(s.search.by.city.used, 1); assert.equal(s.search.by["25"].used, 1); assert.equal(s.search.used, 2);
});
test("an empty search is never counted", async () => {
  const c = await mk("pro");
  const r = await (await search(c, { action: "record", found: 0, fp: "x", sc: "10" })).json(); assert.equal(r.counted, false);
  assert.equal((await session(c)).search.used, 0);
});
test("the pools start fresh each month", async () => {
  const c = await mk("starter");
  for (let i = 0; i < 5; i++) await search(c, { action: "record", found: 3, fp: "m" + i, sc: "50" });
  assert.equal((await search(c, { action: "check", sc: "50" })).status, 402);
  // age the record into last month, as the calendar turning over would
  const store = new FakeStore(); __setStore(store);
  const c2 = (await createCode({ tier: "free" })).code; await setTier(c2, { tier: "starter" });
  const rec = await store.get(c2); rec.sMonth = "2020-01"; rec.sUsed = { city: 20, "10": 15, "25": 10, "50": 5 }; await store.setJSON(c2, rec);
  const s = await session(c2); assert.equal(s.search.used, 0); assert.equal(s.search.by.city.used, 0);
  assert.equal((await search(c2, { action: "check", sc: "50" })).status, 200);
  await search(c2, { action: "record", found: 2, fp: "n", sc: "50" });
  const after = await store.get(c2); assert.equal(after.sMonth, monthKey()); assert.equal(after.sUsed["50"], 1); assert.equal(after.sUsed.city, undefined);
});
test("the free plan and grandfathered codes are unchanged", async () => {
  __setStore(new FakeStore());
  const f = (await createCode({ tier: "free" })).code;
  assert.equal((await session(f)).search.limit, 1); await search(f, { action: "record", found: 3, fp: "a", sc: "city" });
  assert.equal((await search(f, { action: "check", sc: "city" })).status, 402);
  const l = (await createCode({ limit: 10 })).code; const ls = await session(l);
  assert.equal(ls.tier, "legacy"); assert.equal(ls.search.limit, null);
  assert.equal((await search(l, { action: "check", sc: "50" })).status, 200);
});
test("the plan cards the app shows carry the pools", async () => {
  process.env.STRIPE_LINK_STARTER_CA = "https://buy.stripe.com/test_aaa"; process.env.STRIPE_LINK_PRO_CA = "https://buy.stripe.com/test_bbb";
  const c = await mk("free"); const s = await session(c);
  assert.equal(s.plans.starter.searches, 50); assert.equal(s.plans.pro.searches, 100); assert.equal(s.plans.pro.scans, 150); assert.equal(s.plans.pro.pools["25"], 20);
  delete process.env.STRIPE_LINK_STARTER_CA; delete process.env.STRIPE_LINK_PRO_CA;
});

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import sessionHandler from "../netlify/functions/ll-session.mjs";
import stripeHandler from "../netlify/functions/ll-stripe.mjs";
import searchHandler from "../netlify/functions/ll-search.mjs";
import { __setStore, createCode, setTier, PLANS, poolTotal } from "../netlify/lib/access.mjs";
import { tierFromSession } from "../netlify/lib/stripe.mjs";
import { buildStats, stageOf } from "../netlify/lib/stats.mjs";

class FakeStore { constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v ? JSON.parse(v) : null; }
  async setJSON(k, v) { this.m.set(k, JSON.stringify(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { blobs: [...this.m.keys()].map((key) => ({ key })) }; } }
const post = (fn, h, body) => fn(new Request("http://x/api/x", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body || {}) }));
const session = async (code) => (await post(sessionHandler, { "x-ll-code": code })).json();
const SECRET = "whsec_test_secret_value";
const sign = (raw, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${crypto.createHmac("sha256", SECRET).update(`${t}.${raw}`).digest("hex")}`;
const hook = (evt) => { const raw = JSON.stringify(evt); return stripeHandler(new Request("http://x/api/ll-stripe", { method: "POST", headers: { "stripe-signature": sign(raw) }, body: raw })); };

test("Growth is Pro minus 15%: 85 searches (34/26/17/8) and 127 scans at $36, between Starter and Pro", () => {
  assert.deepEqual(PLANS.growth.pools, { city: 34, "10": 26, "25": 17, "50": 8 }); assert.equal(poolTotal(PLANS.growth), 85); assert.equal(PLANS.growth.scans, 127); assert.equal(PLANS.growth.priceCents, 3600);
  assert.ok(poolTotal(PLANS.growth) <= poolTotal(PLANS.pro) * 0.85 + 1e-9 && PLANS.growth.scans <= PLANS.pro.scans * 0.85);
  assert.deepEqual(Object.keys(PLANS), ["starter", "growth", "pro"]);
});
test("a $36 payment (either currency, or the growth metadata) becomes the Growth plan", async () => {
  assert.equal(tierFromSession({ metadata: { tier: "growth" }, currency: "usd" }), "growth");
  assert.equal(tierFromSession({ currency: "cad", amount_total: 3600 }), "growth");
  process.env.STRIPE_WEBHOOK_SECRET = SECRET; __setStore(new FakeStore());
  const c = (await createCode({ tier: "free" })).code;
  const r = await (await hook({ type: "checkout.session.completed", data: { object: { payment_status: "paid", client_reference_id: c, customer: "cus_g", subscription: "sub_g", metadata: { tier: "growth" }, amount_total: 3600, currency: "usd" } } })).json();
  assert.deepEqual([r.tier, r.currency, r.scans], ["growth", "usd", 127]);
  const s = await session(c); assert.equal(s.tier, "growth"); assert.equal(s.quota.limit, 127); assert.equal(s.search.limit, 85); assert.equal(s.search.by["10"].limit, 26);
});
test("Growth shows in the plan cards only once its link is set, in between Starter and Pro", async () => {
  __setStore(new FakeStore()); const c = (await createCode({ tier: "free" })).code;
  process.env.STRIPE_LINK_STARTER_CA = "https://buy.stripe.com/test_s"; process.env.STRIPE_LINK_PRO_CA = "https://buy.stripe.com/test_p";
  assert.deepEqual(Object.keys((await session(c)).plans), ["starter", "pro"]);
  process.env.STRIPE_LINK_GROWTH_CA = "https://buy.stripe.com/test_g"; process.env.STRIPE_LINK_GROWTH_US = "https://buy.stripe.com/test_gus";
  const j = await session(c); assert.deepEqual(Object.keys(j.plans), ["starter", "growth", "pro"]); assert.equal(j.plans.growth.price, "$36/month"); assert.equal(j.plans.growth.searches, 85); assert.deepEqual(Object.keys(j.plansUSD), ["growth"]);
  for (const k of ["STRIPE_LINK_STARTER_CA", "STRIPE_LINK_PRO_CA", "STRIPE_LINK_GROWTH_CA", "STRIPE_LINK_GROWTH_US"]) delete process.env[k];
});
test("Growth counts as paying in the admin funnel, and its searches run out per distance", async () => {
  assert.equal(stageOf({ tier: "growth", searches: 0, totalUsed: 0 }), "paid");
  const s = buildStats([{ code: "G", label: "g", note: "", tier: "growth", searches: 1, totalUsed: 1, createdAt: new Date().toISOString() }]); assert.equal(s.tiers.growth, 1); assert.equal(s.funnel.at(-1).n, 1);
  __setStore(new FakeStore()); const c = (await createCode({ tier: "free" })).code; await setTier(c, { tier: "growth" });
  for (let i = 0; i < 8; i++) assert.equal((await (await post(searchHandler, { "x-ll-code": c }, { action: "record", found: 3, fp: "f" + i, sc: "50" })).json()).counted, true);
  const r = await post(searchHandler, { "x-ll-code": c }, { action: "check", sc: "50" }); assert.equal(r.status, 402); assert.match((await r.json()).error, /move up to Pro for more/);
  assert.equal((await post(searchHandler, { "x-ll-code": c }, { action: "check", sc: "city" })).status, 200);
});

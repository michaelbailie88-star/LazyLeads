import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import sessionHandler from "../netlify/functions/ll-session.mjs";
import searchHandler from "../netlify/functions/ll-search.mjs";
import stripeHandler from "../netlify/functions/ll-stripe.mjs";
import { __setStore, createCode, SEARCH_REPEAT_MS } from "../netlify/lib/access.mjs";
import { verifySignature } from "../netlify/lib/stripe.mjs";

class FakeStore { constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v ? JSON.parse(v) : null; }
  async setJSON(k, v) { this.m.set(k, JSON.stringify(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { blobs: [...this.m.keys()].map((key) => ({ key })) }; } }
const post = (fn, h, body) => fn(new Request("http://x/api/x", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body || {}) }));
const search = (code, body) => post(searchHandler, { "x-ll-code": code }, body);
const SECRET = "whsec_test_secret_value";
const sign = (raw, t = Math.floor(Date.now() / 1000), secret = SECRET) => `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
const hook = (evt, header) => { const raw = JSON.stringify(evt); return stripeHandler(new Request("http://x/api/ll-stripe", { method: "POST", headers: { "stripe-signature": header ?? sign(raw) }, body: raw })); };
const paid = (code, extra = {}) => ({ type: "checkout.session.completed", data: { object: { payment_status: "paid", client_reference_id: code, customer: "cus_1", subscription: "sub_1", metadata: { tier: "starter" }, amount_total: 1900, ...extra } } });

test("free trial: 1 search that finds something, then blocked; repeats, empty and failed searches are free", async () => {
  __setStore(new FakeStore());
  const c = (await createCode({ label: "t", limit: 5, tier: "free" })).code;
  assert.equal((await (await post(sessionHandler, { "x-ll-code": c })).json()).search.limit, 1);
  assert.equal((await search(c, { action: "check" })).status, 200);
  await search(c, { action: "record", found: 0, fp: "a" });                       // empty = free
  let r = await (await search(c, { action: "record", found: 12, fp: "a" })).json(); assert.equal(r.search.used, 1); assert.equal(r.counted, true); assert.equal(r.repeat, false);
  r = await (await search(c, { action: "record", found: 12, fp: "a" })).json(); assert.equal(r.search.used, 1);   // same search again = free
  assert.equal(r.counted, false); assert.equal(r.repeat, true);
  assert.equal((await search(c, { action: "check" })).status, 402);                // the one free search is used
  const blocked = await search(c, { action: "check" }); assert.equal(blocked.status, 402); assert.equal((await blocked.json()).upgrade, true);
});
test("repeat window ends after 10 minutes; owner and legacy codes are never limited", async () => {
  const st = new FakeStore(); __setStore(st);
  const c = (await createCode({ tier: "free" })).code;
  await search(c, { action: "record", found: 3, fp: "a" });
  const rec = await st.get(c); rec.lastSearchAt = new Date(Date.now() - SEARCH_REPEAT_MS - 1000).toISOString(); await st.setJSON(c, rec);
  assert.equal((await (await search(c, { action: "record", found: 3, fp: "a" })).json()).search.used, 2);
  const legacy = (await createCode({ label: "friend" })).code;                      // no tier = grandfathered
  for (let i = 0; i < 6; i++) await search(legacy, { action: "record", found: 3, fp: "x" + i });
  assert.equal((await search(legacy, { action: "check" })).status, 200);
  process.env.LAZYLEADS_KEY = "owner-key-long-enough-123";
  assert.equal((await post(searchHandler, { "x-ll-key": "owner-key-long-enough-123" }, { action: "check" })).status, 200);
  assert.equal((await search("LL-AAAA-BBBB", { action: "check" })).status, 401);
});
test("stripe signature: accepts a good one, rejects tampering, wrong secret and stale timestamps", () => {
  const raw = '{"a":1}';
  assert.ok(verifySignature(raw, sign(raw), SECRET));
  assert.ok(!verifySignature(raw + " ", sign(raw), SECRET));
  assert.ok(!verifySignature(raw, sign(raw, undefined, "whsec_other"), SECRET));
  assert.ok(!verifySignature(raw, sign(raw, Math.floor(Date.now() / 1000) - 3600), SECRET));
  assert.ok(!verifySignature(raw, "", SECRET) && !verifySignature(raw, sign(raw), ""));
});
test("payment upgrades the code automatically; cancelling puts it back on the free plan", async () => {
  __setStore(new FakeStore()); process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  const c = (await createCode({ tier: "free", limit: 5 })).code;
  for (const f of ["a", "b", "c"]) await search(c, { action: "record", found: 5, fp: f });
  assert.equal((await search(c, { action: "check" })).status, 402);
  const up = await (await hook(paid(c))).json(); assert.equal(up.tier, "starter");
  const s = await (await post(sessionHandler, { "x-ll-code": c })).json();
  assert.equal(s.tier, "starter"); assert.equal(s.quota.limit, 50); assert.equal(s.search.limit, 50); assert.equal(s.search.monthly, true); assert.equal(s.search.used, 0);
  assert.equal((await search(c, { action: "check" })).status, 200);
  await hook(paid(c, { metadata: {}, amount_total: 3900 }));                        // metadata missing: price decides
  assert.equal((await (await post(sessionHandler, { "x-ll-code": c })).json()).quota.limit, 150);
  const down = await (await hook({ type: "customer.subscription.deleted", data: { object: { id: "sub_1", status: "canceled" } } })).json(); assert.equal(down.downgraded, c);
  assert.equal((await search(c, { action: "check" })).status, 402);
  assert.equal((await (await post(sessionHandler, { "x-ll-code": c })).json()).tier, "free");
});
test("webhook is strict: no secret = refused, bad signature = 400, unpaid or code-less payments change nothing", async () => {
  __setStore(new FakeStore());
  delete process.env.STRIPE_WEBHOOK_SECRET; assert.equal((await hook(paid("LL-AAAA-BBBB"))).status, 503);
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  assert.equal((await hook(paid("LL-AAAA-BBBB"), "t=1,v1=" + "0".repeat(64))).status, 400);
  const c = (await createCode({ tier: "free" })).code;
  assert.equal((await (await hook(paid(c, { payment_status: "unpaid" }))).json()).ignored, "not paid");
  assert.equal((await (await hook(paid(""))).json()).ignored, "no access code on this payment");
  assert.equal((await (await hook(paid("LL-ZZZZ-ZZZZ"))).json()).ignored, "code not found");
  assert.equal((await (await hook(paid(c, { metadata: {}, amount_total: 1 }))).json()).ignored, "unknown plan");
  assert.equal((await (await post(sessionHandler, { "x-ll-code": c })).json()).tier, "free");
});
test("session only offers payment links that are real Stripe URLs", async () => {
  __setStore(new FakeStore()); const c = (await createCode({ tier: "free" })).code;
  process.env.STRIPE_LINK_STARTER = "https://buy.stripe.com/test_abc"; process.env.STRIPE_LINK_PRO = "https://evil.example.com/x";
  const j = await (await post(sessionHandler, { "x-ll-code": c })).json();
  assert.deepEqual(Object.keys(j.plans), ["starter"]); assert.equal(j.plans.starter.scans, 50);
  delete process.env.STRIPE_LINK_STARTER; delete process.env.STRIPE_LINK_PRO;
});

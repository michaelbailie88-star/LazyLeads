import test from "node:test";
import assert from "node:assert/strict";
import runHandler from "../netlify/functions/ll-search-run-background.mjs";
import statusHandler from "../netlify/functions/ll-search-status.mjs";
import { __setStore, createCode, setTier } from "../netlify/lib/access.mjs";
import { __setJobStore, cleanRequest, freeScopeOk } from "../netlify/lib/searchjob.mjs";

class FakeStore { constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v ? JSON.parse(v) : null; }
  async setJSON(k, v) { this.m.set(k, JSON.stringify(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { blobs: [...this.m.keys()].map((key) => ({ key })) }; } }
const post = (fn, code, body) => fn(new Request("http://x/api/x", { method: "POST", headers: { "content-type": "application/json", "x-ll-code": code }, body: JSON.stringify(body || {}) }));
const REQ = { place: { label: "Guelph, ON", lat: 43.54, lon: -80.25, province: "ON", country: "ca", osmType: "relation", osmId: 1, bbox: null, area: null }, plan: { cats: ["plumber"], terms: [], broad: false, label: "Plumbers" }, wide: false, sc: "city", fp: "g|plumber" };
const els = Array.from({ length: 20 }, (_, i) => ({ type: "node", id: 1000 + i, lat: 43.54 + i * 0.001, lon: -80.25, tags: { name: `Plumber ${i} Services`, craft: "plumber", ...(i % 2 ? { website: `https://p${i}.example.com`, phone: "519-555-01" + String(i).padStart(2, "0") } : {}) } }));
const realFetch = globalThis.fetch;
const mapUp = () => { globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ elements: els }) }); };
const mapDown = () => { globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) }); };
const setup = async (tier = "free") => { __setStore(new FakeStore()); __setJobStore(new FakeStore()); const c = (await createCode({ tier: "free", limit: 5 })).code; if (tier !== "free") await setTier(c, { tier, currency: "cad", stripeCustomer: "cus_1", stripeSub: "sub_1" }); return c; };

test("cleanRequest keeps plain values only and rejects junk", () => {
  assert.equal(cleanRequest(null), null); assert.equal(cleanRequest({ place: { lat: "x", lon: 1 }, plan: { broad: true } }), null);
  const r = cleanRequest({ ...REQ, plan: { ...REQ.plan, cats: ["plumber", "not-a-category", { evil: 1 }] }, sc: "999" });
  assert.deepEqual(r.plan.cats, ["plumber"]); assert.equal(r.scope.radiusKm, 60);
  assert.equal(cleanRequest({ ...REQ, plan: { cats: [], terms: [], broad: false } }), null);
});
test("freeScopeOk: the free search is the city only", () => {
  assert.equal(freeScopeOk(cleanRequest(REQ)), true);
  for (const sc of ["10", "25", "50"]) assert.equal(freeScopeOk(cleanRequest({ ...REQ, sc })), false, sc + " km is a plan feature");
  assert.equal(freeScopeOk(cleanRequest({ ...REQ, wide: true })), false, "a province or country search is a plan feature");
  assert.equal(freeScopeOk(null), false);
});
test("free account: the city search comes back in full, nothing is held back", async () => {
  const c = await setup(); mapUp();
  try {
    assert.equal((await post(runHandler, c, REQ)).status, 202);
    const j = await (await post(statusHandler, c, { action: "get" })).json();
    assert.equal(j.status, "done"); assert.equal(j.total, 20); assert.equal(j.leads.length, 20); assert.equal(j.locked, 0);
    assert.equal(new Set(j.leads.map((l) => l.id)).size, 20);
    const sneaky = await post(statusHandler, c, { action: "unlock" }); assert.equal(sneaky.status, 402);
    const info = await (await post((r) => import("../netlify/functions/ll-session.mjs").then((m) => m.default(r)), c, {})).json(); assert.equal(info.search.used, 1);
  } finally { globalThis.fetch = realFetch; }
});
test("free account: a radius or a province/country search is refused and never counted; the city search still works afterwards", async () => {
  const c = await setup(); mapUp();
  try {
    for (const bad of [{ ...REQ, sc: "10", fp: "r10" }, { ...REQ, sc: "25", fp: "r25" }, { ...REQ, sc: "50", fp: "r50" }, { ...REQ, wide: true, fp: "wide" }]) {
      assert.equal((await post(runHandler, c, bad)).status, 202);
      const j = await (await post(statusHandler, c, { action: "get" })).json();
      assert.equal(j.status, "gated"); assert.match(j.error, /city only/); assert.equal(j.leads, undefined);
      const info = await (await post((r) => import("../netlify/functions/ll-session.mjs").then((m) => m.default(r)), c, {})).json(); assert.equal(info.search.used, 0);
    }
    await post(runHandler, c, REQ);
    const ok = await (await post(statusHandler, c, { action: "get" })).json(); assert.equal(ok.status, "done"); assert.equal(ok.leads.length, 20);
    await post(runHandler, c, { ...REQ, sc: "50", fp: "after" }); // a refused radius never wipes the counted city result
    assert.equal((await (await post(statusHandler, c, { action: "get" })).json()).total, 20);
  } finally { globalThis.fetch = realFetch; }
});
test("after paying, the same search unlocks in full; a second free search is refused", async () => {
  const c = await setup(); mapUp();
  try {
    await post(runHandler, c, REQ);
    await setTier(c, { tier: "starter", currency: "cad", stripeCustomer: "cus_1", stripeSub: "sub_1" });
    const j = await (await post(statusHandler, c, { action: "unlock" })).json(); assert.equal(j.leads.length, 20);
    const c2 = await setup(); await post(runHandler, c2, REQ); await post(runHandler, c2, { ...REQ, fp: "other" });
    assert.equal((await (await post(statusHandler, c2, { action: "get" })).json()).total, 20); // still the first search, second one never ran
  } finally { globalThis.fetch = realFetch; }
});
test("map servers down: nothing is counted and the search can be retried", async () => {
  const c = await setup(); mapDown();
  try {
    await post(runHandler, c, REQ);
    const j = await (await post(statusHandler, c, { action: "get" })).json(); assert.ok(j.status === "done" && j.total === 0 || j.status === "error");
    const info = await (await post((r) => import("../netlify/functions/ll-session.mjs").then((m) => m.default(r)), c, {})).json(); assert.equal(info.search.used, 0);
  } finally { globalThis.fetch = realFetch; }
});
test("bad or missing code gets nothing", async () => {
  const c = await setup(); assert.equal((await post(statusHandler, "LL-AAAA-BBBB", { action: "get" })).status, 401);
  await post(runHandler, "LL-AAAA-BBBB", REQ); assert.equal((await (await post(statusHandler, c, {})).json()).status, "none");
});

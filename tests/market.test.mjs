// Market reports: anonymous counts only, published only at 100 distinct sites.
import test from "node:test";
import assert from "node:assert/strict";
import { marketKey, newMarket, addSite, publicView, recordMarket, listMarkets, MIN_SITES, __setMarketStore } from "../netlify/lib/market.mjs";
import { fetchAudit } from "../public/js/hindsited-bridge.js";

const INFO = { city: "Guelph", region: "ON", cat: "Bakeries" };
const issue = (rule, severity = "medium", plainEnglish = "Your order button is hidden on phones") => ({ rule, severity, plainEnglish });
const audit = (o = {}) => ({ reachable: true, issueCount: 2, topIssues: [issue("a")], mobileSpeedScore: 70, ...o });
const memStore = () => { const m = new Map(); return { get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); }, list: async () => ({ blobs: [...m.keys()].map((key) => ({ key })) }), _m: m }; };

test("marketKey: same market however it is typed; nothing without city and type", () => {
  assert.equal(marketKey({ city: " Guelph ", region: "ON", cat: "Bakeries & Pastry Shops" }), "on/guelph/bakeries-pastry-shops");
  assert.equal(marketKey({ city: "Montréal", region: "QC", cat: "HVAC / heating" }), "qc/montreal/hvac-heating");
  assert.equal(marketKey({ city: "", cat: "x" }), ""); assert.equal(marketKey({ city: "x", cat: "" }), ""); assert.equal(marketKey(null), "");
});
test("addSite: counts a site once, however many times or in what case it is checked", () => {
  const m = newMarket(INFO);
  assert.equal(addSite(m, "samplebakery.ca", audit()), true);
  assert.equal(addSite(m, "SampleBakery.ca", audit()), false);
  assert.equal(addSite(m, "www.samplebakery.ca", audit()), false);
  assert.equal(m.sites, 1);
});
test("addSite: unreachable or unreadable checks are not counted", () => {
  const m = newMarket(INFO);
  assert.equal(addSite(m, "a.ca", audit({ reachable: false })), false);
  assert.equal(addSite(m, "b.ca", { reachable: true }), false);
  assert.equal(addSite(m, "", audit()), false); assert.equal(addSite(m, "c.ca", null), false);
  assert.equal(m.sites, 0);
});
test("addSite: tallies serious problems, 3+ issues, speed (not while pending) and rules once per site", () => {
  const m = newMarket(INFO);
  addSite(m, "a.ca", audit({ issueCount: 5, topIssues: [issue("x", "high"), issue("x", "high"), issue("y")], mobileSpeedScore: 30 }));
  addSite(m, "b.ca", audit({ issueCount: 1, topIssues: [issue("y")], mobileSpeedScore: 90 }));
  addSite(m, "c.ca", audit({ issueCount: 3, topIssues: [], mobileSpeedScore: 10, speedPending: true }));
  assert.deepEqual([m.sites, m.high, m.three, m.issueSum, m.speedN, m.speedLow], [3, 1, 2, 9, 2, 1]);
  assert.equal(m.rules.x.n, 1); assert.equal(m.rules.y.n, 2);
});
test("the stored record keeps no website address, name or email", () => {
  const m = newMarket(INFO); addSite(m, "samplebakery.ca", audit());
  const json = JSON.stringify(m);
  assert.ok(!/samplebakery/i.test(json));
  assert.match(m.seen[0], /^[0-9a-f]{16}$/);
});
test("publicView: no fingerprints; rare problems and thin speed data are left out; specific wording is dropped", () => {
  const m = newMarket(INFO);
  for (let i = 0; i < 40; i++) addSite(m, `s${i}.ca`, audit({ issueCount: 4, topIssues: [issue("hidden", "high"), issue("rare" + (i === 0 ? "" : "x" + i)), issue("spec", "low", "joes.ca has an old footer")], mobileSpeedScore: i < 10 ? 20 : 80 }));
  const v = publicView(m);
  assert.ok(!("seen" in v)); assert.ok(!JSON.stringify(v).includes(m.seen[0]));
  assert.equal(v.sites, 40); assert.equal(v.pctSeriousProblem, 100); assert.equal(v.pctSlowOnPhones, 25); assert.equal(v.avgIssues, 4);
  assert.deepEqual(v.common, [{ label: "Your order button is hidden on phones", pct: 100 }]);
  assert.ok(v.common.every((c) => c.pct >= 25 && !/joes\.ca/.test(c.label)));
  assert.ok(!v.common.some((c) => /\.ca/.test(c.label)));
  const thin = newMarket(INFO); for (let i = 0; i < 10; i++) addSite(thin, `t${i}.ca`, audit());
  assert.equal(publicView(thin).pctSlowOnPhones, null);
});
test("recordMarket + listMarkets: public only at 100 distinct sites; owner view shows progress", async () => {
  const st = memStore(); __setMarketStore(st);
  for (let i = 0; i < MIN_SITES - 1; i++) assert.equal(await recordMarket(INFO, `s${i}.ca`, audit()), true);
  assert.equal((await listMarkets()).length, 0);
  const prog = await listMarkets({ all: true });
  assert.equal(prog.length, 1); assert.equal(prog[0].needs, 1); assert.equal(prog[0].published, false);
  assert.equal(await recordMarket(INFO, "s0.ca", audit()), false);   // repeat: not counted
  assert.equal((await listMarkets()).length, 0);
  assert.equal(await recordMarket(INFO, "last.ca", audit()), true);
  const pub = await listMarkets();
  assert.equal(pub.length, 1); assert.equal(pub[0].sites, MIN_SITES); assert.equal(pub[0].city, "Guelph");
  assert.ok(!JSON.stringify(pub).includes("last.ca"));
  __setMarketStore(null);
});
test("recordMarket never throws: a broken store or a missing market is ignored", async () => {
  __setMarketStore({ get: async () => { throw new Error("down"); }, setJSON: async () => { throw new Error("down"); }, list: async () => { throw new Error("down"); } });
  assert.equal(await recordMarket(INFO, "a.ca", audit()), false);
  assert.equal(await recordMarket({ city: "", cat: "" }, "a.ca", audit()), false);
  __setMarketStore(null);
});
test("fetchAudit sends the market only when there is a city and a type, and leaves the old body alone", async () => {
  const seen = []; const fetcher = async (u, o) => { seen.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ reachable: true, issueCount: 1, topIssues: [] }) }; };
  await fetchAudit("https://a.ca/", { fetcher });
  await fetchAudit("https://a.ca/", { fetcher, market: { city: "Guelph", region: "ON", cat: "Bakeries" } });
  await fetchAudit("https://a.ca/", { fetcher, market: { city: "", cat: "" } });
  assert.deepEqual(seen[0], { url: "https://a.ca/" });
  assert.deepEqual(seen[1], { url: "https://a.ca/", market: { city: "Guelph", region: "ON", cat: "Bakeries" } });
  assert.deepEqual(seen[2], { url: "https://a.ca/" });
});

test("/api/ll-market: public list shows only published markets; progress is owner only", async () => {
  process.env.LAZYLEADS_KEY = "owner-key-for-tests-0123456789";
  const { default: handler } = await import("../netlify/functions/ll-market.mjs");
  const st = memStore(); __setMarketStore(st);
  for (let i = 0; i < MIN_SITES; i++) await recordMarket(INFO, `p${i}.ca`, audit());
  for (let i = 0; i < 5; i++) await recordMarket({ city: "Toronto", region: "ON", cat: "Plumbers" }, `t${i}.ca`, audit());
  const pub = await (await handler(new Request("https://x.test/api/ll-market"))).json();
  assert.deepEqual(pub.markets.map((m) => m.city), ["Guelph"]);
  assert.ok(!("published" in pub.markets[0] && pub.markets[0].needs > 0));
  assert.equal((await handler(new Request("https://x.test/api/ll-market?progress=1"))).status, 403);
  assert.equal((await handler(new Request("https://x.test/api/ll-market?progress=1", { headers: { "x-ll-key": "wrong" } }))).status, 403);
  const own = await (await handler(new Request("https://x.test/api/ll-market?progress=1", { headers: { "x-ll-key": process.env.LAZYLEADS_KEY } }))).json();
  assert.deepEqual(own.markets.map((m) => [m.city, m.sites, m.needs]), [["Guelph", 100, 0], ["Toronto", 5, 95]]);
  assert.equal((await handler(new Request("https://x.test/api/ll-market", { method: "POST" }))).status, 405);
  __setMarketStore(null);
});

import test from "node:test";
import assert from "node:assert/strict";
import { nominatimFallback, fallbackTerms, poiToElement, poiUrl, parseElements } from "../public/js/osm.js";

const place = { lat: 43.54, lon: -80.25, label: "Guelph", bbox: [43.4, 43.7, -80.4, -80.1], area: true };
const hit = (id, name, cat, type, lat = 43.54, lon = -80.25) => ({ osm_type: "node", osm_id: id, lat: String(lat), lon: String(lon), category: cat, type, name, address: { house_number: "5", road: "Wyndham St", city: "Guelph", postcode: "N1H", state: "Ontario" }, extratags: { phone: "+1 519 555 0100" } });
const okFetch = (log, items) => async (url) => { log.push(url); return { ok: true, status: 200, json: async () => items }; };

test("terms come from the plan's categories, then keywords, then a generic set", () => {
  assert.ok(fallbackTerms({ cats: ["bakery"] }).includes("bakery"));
  assert.deepEqual(fallbackTerms({ cats: [], terms: ["Dog Groomer"] }), ["dog groomer"]);
  assert.ok(fallbackTerms({ cats: [] }).length >= 5);
});
test("a Nominatim hit becomes an Overpass-style element the normal parser accepts", () => {
  const el = poiToElement(hit(7, "Sweet Crumbs", "shop", "bakery"));
  assert.equal(el.tags.shop, "bakery"); assert.equal(el.tags["addr:street"], "Wyndham St"); assert.equal(el.tags["addr:city"], "Guelph");
  const ls = parseElements([el], { cats: ["bakery"], place, cityFallback: false });
  assert.equal(ls.length, 1); assert.equal(ls[0].name, "Sweet Crumbs");
});
test("non-business results (places, roads) and unnamed hits are dropped", () => {
  assert.equal(poiToElement(hit(1, "Guelph", "place", "city")), null);
  assert.equal(poiToElement(hit(2, "", "shop", "bakery")), null);
  assert.equal(poiToElement({ ...hit(3, "X", "shop", "bakery"), lat: "x" }), null);
});
test("query is bounded to the box and capped at 40", () => {
  const u = new URL(poiUrl("bakery", [43.4, -80.4, 43.7, -80.1]));
  assert.equal(u.searchParams.get("bounded"), "1"); assert.equal(u.searchParams.get("limit"), "40"); assert.equal(u.searchParams.get("viewbox"), "-80.4,43.7,-80.1,43.4");
});
test("fallback returns deduplicated businesses and reports progress", async () => {
  const log = [], seen = [];
  const r = await nominatimFallback({ place, plan: { cats: ["bakery"] }, scope: { mode: "area" } }, { fetcher: okFetch(log, [hit(1, "A", "shop", "bakery"), hit(1, "A", "shop", "bakery"), hit(2, "B", "shop", "bakery")]), spacingMs: 0, onProgress: (e) => seen.push(e.length) });
  assert.equal(r.elements.length, 2); assert.ok(log.length >= 1); assert.ok(seen.length >= 1);
});
test("around mode drops hits outside the radius", async () => {
  const items = [hit(1, "Near", "shop", "bakery"), hit(2, "Far", "shop", "bakery", 44.5, -80.25)];
  const r = await nominatimFallback({ place, plan: { cats: ["bakery"] }, scope: { mode: "around", radiusKm: 10 } }, { fetcher: okFetch([], items), spacingMs: 0 });
  assert.deepEqual(r.elements.map((e) => e.tags.name), ["Near"]);
});
test("rate limit (429) stops further requests; abort is respected", async () => {
  let n = 0; const f = async () => { n++; return { ok: false, status: 429 }; };
  const r = await nominatimFallback({ place, plan: { cats: ["bakery", "cafe"] }, scope: {} }, { fetcher: f, spacingMs: 0 });
  assert.equal(n, 1); assert.equal(r.elements.length, 0);
  const ac = new AbortController(); ac.abort(); n = 0;
  await nominatimFallback({ place, plan: { cats: ["bakery"] }, scope: {} }, { fetcher: f, spacingMs: 0, signal: ac.signal }); assert.equal(n, 0);
});
test("network errors never throw", async () => {
  const r = await nominatimFallback({ place, plan: { cats: ["bakery"] }, scope: {} }, { fetcher: async () => { throw new Error("down"); }, spacingMs: 0 });
  assert.equal(r.elements.length, 0); assert.ok(r.failed > 0);
});

import test from "node:test";
import assert from "node:assert/strict";
import { overpassTiled, bigTowns } from "../public/js/osm.js";

const place = { lat: 44, lon: -79, label: "Ontario", area: 3600000001, bbox: [42, 49, -95, -75], country: "ca", province: "ON" };
test("bigTowns: cities before towns before villages, then by population", () => {
  const t = bigTowns([{ name: "v", kind: "village", pop: 9e6 }, { name: "small", kind: "town", pop: 100 }, { name: "Big", kind: "city", pop: 5e5 }, { name: "Mid", kind: "city", pop: 5e4 }, { name: "bigtown", kind: "town", pop: 9000 }], 4);
  assert.deepEqual(t.map((x) => x.name), ["Big", "Mid", "bigtown", "small"]);
});
test("wide search queries the biggest towns first", async () => {
  const qs = [];
  const fetcher = async (url, o) => { qs.push(decodeURIComponent(String(o.body || url))); return { ok: true, status: 200, json: async () => ({ elements: [] }) }; };
  const seeds = [{ lat: 43.65, lon: -79.38 }, { lat: 45.42, lon: -75.7 }];
  await overpassTiled({ place, plan: { cats: ["bakery"] }, scope: { mode: "area" } }, { fetcher, endpoints: ["https://a/x"], concurrency: 1, cellKm: 1e6, maxDepth: 9, seeds, deadlineMs: 5000 });
  const first = qs[0].match(/\((\d+\.\d+),(-?\d+\.\d+),(\d+\.\d+),(-?\d+\.\d+)\)/);
  assert.ok(first, qs[0]); const [s, w, n, e] = first.slice(1).map(Number);
  assert.ok(s < 43.65 && n > 43.65 && w < -79.38 && e > -79.38 && n - s < 1, "first query is a small box around the first town");
  assert.ok(qs.length >= 3, "seed boxes and then the whole region are all queried");
});

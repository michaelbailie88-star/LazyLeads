import test from "node:test";
import assert from "node:assert/strict";
import { resolve, norm, splitPhrases, related } from "../public/js/intent.js";
import { buildQuery, parseElements, inferCategory, portableRe } from "../public/js/osm.js";
import { CATEGORIES } from "../public/js/categories.js";

const ids = (t) => resolve({ text: t }).cats;
test("catalog: 80+ categories, unique ids, every one searchable and every regex valid", () => {
  assert.ok(CATEGORIES.length >= 80);
  assert.equal(new Set(CATEGORIES.map((c) => c.id)).size, CATEGORIES.length);
  for (const c of CATEGORIES) { assert.ok(c.tags.length || c.names, c.id + " has no matchers"); assert.ok((c.aka || []).length >= 2, c.id + " has too few synonyms"); if (c.names) new RegExp(portableRe(c.names), "i"); }
});
test("intent: 'small business' and friends mean EVERYTHING (the bug that returned nothing)", () => {
  for (const t of ["small business", "Small Businesses", "local business", "anything", "everything", "mom and pop", "all", "", "  "]) { const r = resolve({ text: t }); assert.equal(r.broad, true, `"${t}" should be broad`); }
});
test("intent: exact synonyms, plurals, partials and typos all land on the right category", () => {
  assert.deepEqual(ids("baked goods"), ["bakery"]); assert.ok(ids("bakeries").includes("bakery")); assert.ok(ids("Bakery").includes("bakery"));
  assert.ok(ids("plumbing").includes("plumber")); assert.ok(ids("plumb").includes("plumber")); assert.ok(ids("plumbng").includes("plumber")); assert.ok(ids("electricans").includes("electrician"));
  assert.ok(ids("hair").includes("hair")); assert.ok(ids("barber").includes("hair")); assert.ok(ids("realtor").includes("realestate")); assert.ok(ids("daycare").includes("childcare"));
  assert.ok(ids("lawn mowing").includes("landscaping")); assert.ok(ids("seo").includes("consulting")); assert.ok(ids("dog walker").includes("petservices")); assert.ok(ids("cafés").includes("cafe"));
  assert.ok(ids("yoga").includes("yoga")); assert.ok(ids("physio").includes("massage"));
});
test("intent: group words expand to every category in the group; lists combine", () => {
  const food = resolve({ text: "food" }); assert.ok(food.cats.includes("bakery") && food.cats.includes("restaurant") && food.cats.includes("cafe") && food.cats.length >= 7);
  assert.ok(resolve({ text: "trades" }).cats.includes("plumber")); assert.ok(resolve({ text: "retail" }).cats.includes("clothing")); assert.ok(resolve({ text: "pets" }).cats.includes("vet"));
  const mix = resolve({ text: "bakery, hair salons, plumbers" }); assert.ok(["bakery", "hair", "plumber"].every((x) => mix.cats.includes(x)));
  assert.deepEqual(splitPhrases("a, b ; c | d / e + f"), ["a", "b", "c", "d", "e", "f"]);
});
test("intent: unknown words are still searched (name match + OSM tag guess), never an empty plan", () => {
  const r = resolve({ text: "habesha" }); assert.deepEqual(r.terms, ["habesha"]); assert.equal(r.broad, false);
  const place = { area: 36000000001, lat: 43, lon: -80 };
  const q = buildQuery({ place, plan: resolve({ text: "axe throwing zzz" }) });
  assert.ok(q.includes('"name"~"axe throwing zzz"') || q.includes('"name"~"axe throwing'));
  const t = buildQuery({ place, plan: resolve({ text: "tattoo" }) });
  assert.ok(t.includes('["shop"~"^(tattoo)$"]'), "tattoo category tag"); 
  const g = buildQuery({ place, plan: { cats: [], terms: ["knitting"], broad: false } }); assert.ok(g.includes('nwr["shop"="knitting"]["name"]'));
  assert.equal(resolve({ text: "xyzzyq" }).terms[0], "xyzzyq");
});
test("intent: dropdown category and typed text combine; explanation names what is searched", () => {
  const r = resolve({ text: "bakery", catId: "cafe" }); assert.ok(r.cats.includes("cafe") && r.cats.includes("bakery")); assert.match(r.label, /Bakeries/);
  assert.match(resolve({ text: "small business" }).label, /all kinds/);
  assert.ok(related(["bakery"]).length > 0);
});
test("query: broad search covers shops, crafts, offices, amenities and leisure; excludes street furniture", () => {
  const q = buildQuery({ place: { area: 3600000005, lat: 43, lon: -80 }, plan: resolve({ text: "small business" }) });
  for (const k of ['["shop"]', '["craft"]', '["healthcare"]', '["office"]', '["amenity"]', '["leisure"~', '["tourism"~']) assert.ok(q.includes(k), "missing " + k);
  assert.ok(/parking/.test(q) && /waste_basket/.test(q));
  assert.ok(q.length < 4000);
});
test("query: group search merges tag values per key and keeps POSIX-safe word boundaries", () => {
  const q = buildQuery({ place: { area: 3600000005, lat: 43, lon: -80 }, plan: resolve({ text: "food" }) });
  assert.ok(q.includes('nwr["shop"~"^(') && q.includes("bakery") && q.includes('nwr["amenity"~"^('));
  assert.ok(!q.includes("\\b") && !q.includes("\\\\b"), "no raw \\b in Overpass regex");
  assert.equal(portableRe("pub\\b|\\bit (services)"), "pub($|[^a-zA-Z])|(^|[^a-zA-Z])it (services)");
  // the boundary form really does behave like \b
  const re = new RegExp(portableRe(CATEGORIES.find((c) => c.id === "printing").names), "i"); assert.ok(re.test("City Signs Ltd") && !re.test("Design Studio") && !re.test("Signature Homes"));
  const pub = new RegExp(portableRe(CATEGORIES.find((c) => c.id === "bar").names), "i"); assert.ok(pub.test("The Red Pub") && !pub.test("Public Storage"));
  const tat = CATEGORIES.find((c) => c.id === "tattoo"); assert.ok(!/ink/i.test(tat.names));
});
test("query: city boundary vs nearby radius", () => {
  const place = { area: 3600000005, lat: 43.5, lon: -80.2 };
  assert.ok(buildQuery({ place, plan: resolve({ text: "bakery" }) }).includes("(area.a)"));
  const near = buildQuery({ place, plan: resolve({ text: "bakery" }), scope: { mode: "around", radiusKm: 25 } });
  assert.ok(near.includes("around:25000") && !near.includes("area("));
  assert.ok(buildQuery({ place: { area: null, lat: 1, lon: 2 }, plan: resolve({ text: "bakery" }), scope: { mode: "area" } }).includes("around:"), "no boundary: falls back to radius");
});
test("labels: results get a real business type, never 'Keyword match'", () => {
  assert.equal(inferCategory({ shop: "bakery", name: "With the Grain" }).label, "Bakeries & pastry shops");
  assert.equal(inferCategory({ shop: "bakery" }).id, "bakery");
  assert.equal(inferCategory({ craft: "plumber", name: "x" }).id, "plumber");
  assert.equal(inferCategory({ name: "Joe's Snow Removal", shop: "yes" }).id, "snow");
  assert.equal(inferCategory({ shop: "knitting", name: "Yarn Barn" }).label, "Knitting");
  assert.equal(inferCategory({ name: "Mystery" }).label, "Local business");
  const l = parseElements([{ type: "node", id: 1, lat: 1, lon: 2, tags: { name: "Habesha Grocery & Bakery", shop: "bakery", phone: "519-827-0008" } }], { place: { city: "Guelph", province: "ON" } });
  assert.equal(l[0].catLabel, "Bakeries & pastry shops");
});
test("norm: stemming is safe", () => { assert.equal(norm("Bakeries"), "bakery"); assert.equal(norm("Glass"), "glass"); assert.equal(norm("Cafés & Bars"), "cafe and bar"); });

import { parseElements as _pe } from "../public/js/osm.js";
test("a Facebook or Instagram page listed as the website becomes a social link, not a website", () => {
  const el = (id, tags) => ({ type: "node", id, lat: 43.5, lon: -80.2, tags: { name: "Biz " + id, shop: "bakery", ...tags } });
  const [a, b, c] = ["https://www.facebook.com/bizone", "instagram.com/biztwo", "https://biz.ca"].map((w, i) => _pe([el(i + 1, { website: w })], { cats: [], place: null })[0]);
  assert.equal(a.website, ""); assert.equal(a.facebook, "https://facebook.com/bizone");
  assert.equal(b.website, ""); assert.equal(b.instagram, "https://instagram.com/biztwo");
  assert.equal(c.website, "https://biz.ca/");
});

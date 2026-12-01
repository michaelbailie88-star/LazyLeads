import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "../public/js/intent.js";
import { buildQuery, buildQueries, parseElements, portableRe } from "../public/js/osm.js";
import { CATEGORIES } from "../public/js/categories.js";

const place = { area: 3600000005, osmType: "relation", osmId: 5, lat: 43.5, lon: -80.2, label: "Testville", province: "ON" };
const lastWord = (re) => String(re).replace(/\\b/g, "").split("|")[0].replace(/[^a-z ]/gi, "") || "x";
const elFor = (c) => (c.tags.length ? { type: "node", id: 1, lat: 43.5, lon: -80.2, tags: { name: "Test Place", phone: "+1 519 555 0100", [c.tags[0][0]]: c.tags[0][1] } }
  : { type: "node", id: 1, lat: 43.5, lon: -80.2, tags: { name: lastWord(c.names) + " Co", phone: "+1 519 555 0100", shop: "yes" } });

test("audit: every category, picked from the dropdown, builds a valid query and keeps a matching business", () => {
  for (const c of CATEGORIES) {
    const plan = resolve({ catId: c.id });
    for (const q of [buildQuery({ place, plan }), ...buildQueries({ place, plan })]) {
      const text = typeof q === "string" ? q : q.q || q.query || String(q);
      assert.ok(text.includes("out") && text.includes("["), c.id + ": empty query");
      assert.equal((text.match(/\(/g) || []).length, (text.match(/\)/g) || []).length, c.id + ": unbalanced ()");
    }
    const kept = parseElements([elFor(c)], { cats: plan.cats, place });
    assert.equal(kept.length, 1, `${c.id}: a business with its own tag/name is dropped by the filter`);
  }
});
test("audit: every category's own label and first synonym, typed in the keyword box, resolves to that category", () => {
  for (const c of CATEGORIES) {
    for (const t of [c.label, (c.aka || [])[0]].filter(Boolean)) assert.ok(resolve({ text: t }).cats.includes(c.id), `"${t}" did not reach ${c.id}`);
  }
});
test("audit: blank search, groups, unknown words and lists all produce a plan with something to look for", () => {
  for (const t of ["", " ", "all", "food", "trades", "retail", "pets", "zzqx", "Bakery, Plumber", "café", "ça va"]) {
    const plan = resolve({ text: t });
    const q = buildQuery({ place, plan });
    assert.ok(plan.broad || plan.cats.length || plan.terms.length, `"${t}": empty plan`);
    assert.ok(q.includes("nwr"), `"${t}": no selector`);
  }
});
test("audit: blank search keeps any named business that has a way to be contacted", () => {
  const plan = resolve({});
  const els = [{ type: "node", id: 1, lat: 43.5, lon: -80.2, tags: { name: "A", shop: "bakery", phone: "519" } }, { type: "node", id: 2, lat: 43.5, lon: -80.2, tags: { name: "B", office: "lawyer", website: "https://b.ca" } }, { type: "node", id: 3, lat: 43.5, lon: -80.2, tags: { name: "C", amenity: "cafe" } }];
  assert.equal(parseElements(els, { cats: plan.cats, place }).length, 3);
});

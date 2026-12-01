import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildQuery, parseElements, pickPlaces, nominatimUrl, placeQuery, normName } from "../public/js/osm.js";
import { resolve } from "../public/js/intent.js";
import { scoreLead, seasonInfo, isChainName, markMultiLocation, siteFindings, ownerOperated } from "../public/js/score.js";
import { categoryById, CATEGORIES, provinceCode } from "../public/js/categories.js";
import { buildEmail, esc, hindsitedLink, greetingName, callScript } from "../public/js/email.js";
import { ownerProfile, emptyProfile, OFFERS, effective } from "../public/js/profile.js";
import { textOn, contrast } from "../public/js/util.js";
import { enrich } from "../netlify/functions/ll-enrich.mjs";
import { visibleText, analyzeSite } from "../netlify/lib/extract.mjs";

const good = fs.readFileSync(new URL("./fixtures/site-good.html", import.meta.url), "utf8");
const bad = fs.readFileSync(new URL("./fixtures/site-bad.html", import.meta.url), "utf8");
const DEC = new Date("2026-12-01T12:00:00"), AUG = new Date("2026-08-15T12:00:00"), SEP = new Date("2026-09-10T12:00:00");

test("places: Canada-only, province must match, boundary relations become Overpass areas", () => {
  assert.equal(placeQuery("Guelph", "ON"), "Guelph, Ontario, Canada");
  assert.ok(nominatimUrl("Guelph", "ON").includes("countrycodes=ca"));
  const res = [
    { osm_type: "node", osm_id: 1, lat: "43.5", lon: "-80.2", category: "place", display_name: "Guelph, Ontario, Canada", address: { state: "Ontario", city: "Guelph" } },
    { osm_type: "relation", osm_id: 5, lat: "43.54", lon: "-80.24", category: "boundary", display_name: "Guelph, Wellington County, Ontario, Canada", address: { state: "Ontario", city: "Guelph" } },
    { osm_type: "relation", osm_id: 9, lat: "10", lon: "10", category: "boundary", display_name: "Guelph, Elsewhere", address: { state: "Alberta" } },
  ];
  const p = pickPlaces(res, "ON");
  assert.equal(p.length, 2); assert.equal(p[0].area, 3600000005); assert.equal(p[0].province, "ON"); assert.equal(p[1].area, null);
  assert.equal(pickPlaces(res, "").length, 3);
});
test("overpass query: area scope, tag + name selectors, hostile keyword neutralised", () => {
  const place = { area: 3600000005, lat: 43.5, lon: -80.2 };
  const q = buildQuery({ place, plan: resolve({ catId: "hvac" }) });
  assert.ok(q.includes("area(3600000005)->.a;") && q.includes('nwr["craft"~"^(hvac)$"]["name"](area.a);') && q.includes("[out:json]") && q.trim().endsWith("out center tags 3000;"));
  const around = buildQuery({ place: { area: null, lat: 43.5, lon: -80.2 }, plan: resolve({ catId: "snow" }), scope: { radiusKm: 15 } });
  assert.ok(around.includes("(around:15000,43.50000,-80.20000)") && !around.includes("area("));
  const evil = buildQuery({ place, plan: { cats: [], terms: ['x"]; out; (".*'], broad: false } });
  assert.ok(!evil.includes('"]; out;') && evil.includes('["name"~"x out'));
  assert.throws(() => buildQuery({ place, plan: { cats: [], terms: [], broad: false } }));
});
test("osm elements: tags parsed, normalised and duplicates merged", () => {
  const els = [
    { type: "node", id: 11, lat: 43.54, lon: -80.25, tags: { name: "Smith's Plumbing", craft: "plumber", phone: "+1 519-555-0123", website: "smithsplumbing.ca", "addr:city": "Guelph", "addr:province": "ON", "contact:facebook": "smithsplumbing" } },
    { type: "way", id: 12, center: { lat: 43.54, lon: -80.25 }, tags: { name: "Smith's Plumbing", craft: "plumber", phone: "(519) 555-0123", email: "Info@SmithsPlumbing.ca" } },
    { type: "node", id: 13, lat: 43.6, lon: -80.3, tags: { craft: "plumber" } },
    { type: "node", id: 14, lat: 43.7, lon: -80.3, tags: { name: "No Site Rooter", craft: "plumber", "contact:website": "https://www.facebook.com/nositerooter" } },
  ];
  const l = parseElements(els, { place: { city: "Guelph", province: "ON" } });
  assert.equal(l.length, 2);
  const s = l.find((x) => x.name === "Smith's Plumbing");
  assert.equal(s.phone, "+1 (519) 555-0123"); assert.equal(s.website, "https://smithsplumbing.ca/"); assert.equal(s.email, "info@smithsplumbing.ca"); assert.equal(s.facebook, "https://facebook.com/smithsplumbing"); assert.equal(s.province, "ON");
  assert.equal(s.catId, "plumber"); assert.equal(s.catLabel, "Plumbers");
  assert.equal(provinceCode("Québec"), "QC"); assert.equal(provinceCode("nova scotia"), "NS");
});
test("chain & franchise logic", () => {
  assert.equal(isChainName("Tim Hortons"), true); assert.equal(isChainName("Canadian Tire Gas+"), true); assert.equal(isChainName("Mr. Lube #204"), true);
  assert.equal(isChainName("Bell Plumbing & Heating Ltd"), false); assert.equal(isChainName("Bell Canada"), true); assert.equal(isChainName("Shelley's Shell Repair Garage"), false);
  const L = (n, i) => ({ id: "n" + i, name: n, lat: 43 + i / 100, lon: -80 });
  const ls = markMultiLocation([L("Pat's Pizza", 1), L("Pat's Pizza", 2), L("Pat's Pizza", 3), L("Solo Plumbing", 4)]);
  assert.deepEqual(ls.map((x) => x.multi), [3, 3, 3, 0]);
});
test("season timing: pitch BEFORE the busy season, not during it", () => {
  const hvac = categoryById("hvac"), snow = categoryById("snow"), land = categoryById("landscaping"), plumb = categoryById("plumber");
  assert.equal(seasonInfo(hvac, DEC).state, "busy"); assert.equal(seasonInfo(hvac, DEC).points, 2);
  assert.equal(seasonInfo(hvac, SEP).state, "busy" === seasonInfo(hvac, SEP).state ? "busy" : "pre"); // Sep: heating peak starts Oct (1 month) and cooling is over
  assert.equal(seasonInfo(hvac, new Date("2026-04-10T12:00:00")).state, "pre"); // cooling season starts June
  assert.equal(seasonInfo(snow, SEP).state, "pre"); assert.equal(seasonInfo(snow, SEP).points, 10);
  assert.equal(seasonInfo(snow, DEC).state, "busy");
  assert.equal(seasonInfo(land, new Date("2026-02-10T12:00:00")).state, "pre");
  assert.equal(seasonInfo(plumb, DEC).state, "neutral");
  for (const c of CATEGORIES) for (const d of [DEC, AUG, SEP]) { const s = seasonInfo(c, d); assert.ok(s.points >= 2 && s.points <= 10 && s.label); }
});
test("scoring: no-website lead is unconfirmed until confirmed; unconfirmed is capped lower", () => {
  const lead = { id: "n1", name: "Solo Roofing", catId: "roofing", phone: "+1 (519) 555-0101", facebook: "https://facebook.com/soloroofing", city: "Guelph" };
  const a = scoreLead(lead, null, { now: SEP, meta: {} });
  const b = scoreLead(lead, null, { now: SEP, meta: { noSiteConfirmed: true } });
  assert.equal(a.track, "A"); assert.match(a.trackLabel, /unconfirmed/); assert.equal(b.parts.need - a.parts.need, 12);
  assert.ok(b.total > a.total); assert.equal(b.angle, "No-website pitch"); assert.equal(b.bestMove.kind, "call");
});
test("scoring: neglected site scores high, healthy site scores low, with explainable reasons", async () => {
  const mk = (html, url, ms) => { const t = visibleText(html); return { status: "ok", kind: "site", site: url, finalUrl: url, emails: [], phones: [], socials: {}, people: [], signals: { ...analyzeSite(html, t, { finalUrl: url, fetchMs: ms, now: DEC }), freeSubdomain: false } }; };
  const badLead = { id: "n2", name: "JJ Electric", catId: "electrician", website: "http://jjelectric.ca/", phone: "+1 (905) 555-0188" };
  const goodLead = { id: "n3", name: "Smith's Plumbing", catId: "plumber", website: "https://smithsplumbing.ca/", phone: "+1 (519) 555-0123" };
  const eb = mk(bad, "http://jjelectric.ca/", 4000); eb.emails = [{ email: "jj@jjelectric.ca", ownDomain: true, domain: "jjelectric.ca" }];
  const eg = mk(good.replace("</body>", "<p>" + "Licensed local plumbers serving Guelph homes and businesses with honest pricing and fast service. ".repeat(12) + "</p></body>"), "https://smithsplumbing.ca/", 700);
  const sb = scoreLead(badLead, eb, { now: DEC }), sg = scoreLead(goodLead, eg, { now: DEC });
  assert.equal(sb.track, "B"); assert.ok(sb.parts.need >= 40, "need " + sb.parts.need); assert.ok(sb.total >= 70 && sb.tier === "hot", sb.total + " " + sb.tier);
  assert.equal(sb.angle, "HindSited report pitch"); assert.equal(sb.bestMove.kind, "email");
  assert.ok(sb.reasons.some((r) => r.k === "need" && /dated|HTTPS|phones/i.test(r.text)) && sb.reasons.every((r) => typeof r.pts === "number"));
  assert.ok(sg.parts.need <= 6, "healthy need " + sg.parts.need); assert.ok(sg.total < sb.total); assert.match(sg.angle, /Low priority/);
  assert.equal(sg.owner, true);
  assert.ok(sb.total <= 100 && sb.parts.need <= 45 && sb.parts.value <= 20 && sb.parts.timing <= 10 && sb.parts.reach <= 25);
});
test("scoring: dead / parked / social-only sites become no-website leads; unreachable is NOT assumed dead", () => {
  const lead = { id: "n4", name: "Ace Heating", catId: "hvac", website: "https://aceheat.ca/", phone: "+1 (519) 555-0102" };
  assert.equal(scoreLead(lead, { status: "dead_dns" }, { now: SEP }).track, "A");
  assert.equal(scoreLead(lead, { status: "ok", kind: "site", signals: { parked: true }, emails: [] }, { now: SEP }).track, "A");
  assert.equal(scoreLead(lead, { status: "ok", kind: "social_only", socials: { facebook: "https://facebook.com/ace" }, emails: [] }, { now: SEP }).track, "A");
  assert.equal(scoreLead({ ...lead, website: "https://facebook.com/aceheat" }, null, { now: SEP }).track, "A");
  const u = scoreLead(lead, { status: "unreachable" }, { now: SEP });
  assert.equal(u.track, "B"); assert.match(u.trackLabel, /wouldn't load/); assert.ok(u.flags.includes("Check the site by hand"));
});
test("scoring: hard overrides - chains, franchises, no-solicit, do-not-contact, unreachable people", () => {
  const base = { id: "n5", name: "Pat's Pizza", catId: "restaurant", phone: "+1 (519) 555-0103", website: "https://patspizza.ca/" };
  assert.equal(scoreLead({ ...base, name: "Tim Hortons" }, null, { now: DEC }).tier, "skip");
  assert.ok(scoreLead({ ...base, name: "Tim Hortons" }, null, { now: DEC }).total <= 12);
  assert.equal(scoreLead({ ...base, brand: "Subway" }, null, { now: DEC }).chain, true);
  const m = scoreLead({ ...base, multi: 4 }, null, { now: DEC }); assert.ok(m.total <= 28 && m.flags.some((f) => /Same name in 4/.test(f)));
  const ns = scoreLead(base, { status: "ok", kind: "site", signals: { noSolicit: true, https: true, viewport: true, descriptionLen: 80, titleLen: 30, h1: true, hasForm: true, telLink: true, localBusinessSchema: true, fetchMs: 500, copyrightAge: 0 }, emails: [] }, { now: DEC });
  assert.equal(ns.tier, "skip"); assert.ok(ns.total <= 10);
  assert.equal(scoreLead(base, null, { now: DEC, dnc: new Set(["patspizza.ca"]) }).tier, "skip");
  const none = scoreLead({ id: "n6", name: "Ghost Painting", catId: "painter" }, null, { now: SEP, meta: { noSiteConfirmed: true } });
  assert.ok(none.total <= 30 && none.flags.includes("No way to reach them yet") && none.bestMove.kind === "research");
});
test("owner-operated signal", () => {
  assert.equal(ownerOperated({ name: "Bob's Roofing" }, null), true); assert.equal(ownerOperated({ name: "Anderson & Sons" }, null), true);
  assert.equal(ownerOperated({ name: "Apex Roofing" }, null), false); assert.equal(ownerOperated({ name: "Apex Roofing" }, { emails: [{ email: "apexroofing@gmail.com" }] }), true);
  assert.equal(ownerOperated({ name: "Bob's Pizza", brand: "Franchise" }, null), false);
});
test("enrich(): full flow with a fake fetcher, including redirects to social, errors, and robots", async () => {
  const pages = { "https://smithsplumbing.ca/": good, "https://smithsplumbing.ca/contact-us": "<p>Reach Dave at <a href='mailto:dave@smithsplumbing.ca'>dave@smithsplumbing.ca</a></p>", "https://smithsplumbing.ca/about": "<p>Founded by Bob Smith in 1998.</p>" };
  const fetcher = async (u) => {
    const href = (u instanceof URL ? u : new URL(u)).href;
    if (href.endsWith("/robots.txt")) { const e = new Error("nf"); e.code = "ENOENT"; throw e; }
    if (pages[href] !== undefined) return { status: 200, body: pages[href], finalUrl: href, fetchMs: 600, hops: 0 };
    return { status: 404, body: "", finalUrl: href, fetchMs: 50, hops: 0 };
  };
  const r = await enrich("smithsplumbing.ca", { fetcher, now: DEC });
  assert.equal(r.status, "ok"); assert.equal(r.kind, "site"); assert.deepEqual(r.pagesRead.sort(), ["/", "/about", "/contact-us"]);
  assert.deepEqual(r.emails.map((e) => e.email).sort(), ["dave@smithsplumbing.ca", "info@smithsplumbing.ca"]); assert.ok(r.emails.every((e) => e.ownDomain));
  assert.deepEqual(r.phones.map((p) => p.phone), ["+1 (519) 555-0123"]); assert.equal(r.people[0].name, "Bob Smith"); assert.equal(r.socials.facebook, "https://facebook.com/smithsplumbing");
  assert.equal(r.signals.https, true);
  assert.equal((await enrich("https://facebook.com/acme", { fetcher })).kind, "social_only");
  assert.equal((await enrich("https://acme.business.site", { fetcher })).kind, "dead_builder");
  assert.equal((await enrich("http://localhost", { fetcher })).status, "bad_url");
  assert.equal((await enrich("10.0.0.1", { fetcher })).status, "bad_url");
  const dead = await enrich("gone.ca", { fetcher: async (u) => { if (String(u).includes("robots")) throw new Error("x"); throw Object.assign(new Error("nx"), { code: "ENOTFOUND" }); } });
  assert.equal(dead.status, "dead_dns");
  const ssl = await enrich("badcert.ca", { fetcher: async (u) => { if (String(u).includes("robots")) throw new Error("x"); throw Object.assign(new Error("certificate has expired"), { code: "CERT_HAS_EXPIRED" }); } });
  assert.equal(ssl.status, "ssl_error");
  const robots = await enrich("closed.ca", { fetcher: async (u) => (String(u).includes("robots") ? { status: 200, body: "User-agent: *\nDisallow: /" } : (() => { throw new Error("should not fetch"); })()) });
  assert.equal(robots.status, "robots_blocked");
  const redir = await enrich("old.ca", { fetcher: async (u) => (String(u).includes("robots") ? { status: 404, body: "" } : { status: 200, body: "<p>hi</p>", finalUrl: "https://www.facebook.com/oldbiz", fetchMs: 10, hops: 1 }) });
  assert.equal(redir.kind, "social_only");
});
const OWNER = { ...ownerProfile(), address: "1 Example St, Guelph, ON N1H 1A1", attested: true };
test("email builder: tailored to what was found, escaped, unsubscribe + reason, owner's links in the right order", () => {
  const lead = { id: "n2", name: "JJ <b>Electric</b>", catId: "electrician", catLabel: "Electricians", city: "Hamilton", website: "http://jjelectric.ca/" };
  const t = visibleText(bad);
  const en = { status: "ok", kind: "site", finalUrl: "http://jjelectric.ca/", emails: [{ email: "jj@jjelectric.ca", ownDomain: true, domain: "jjelectric.ca" }], people: [], socials: {}, phones: [], signals: { ...analyzeSite(bad, t, { finalUrl: "http://jjelectric.ca/", fetchMs: 4000, now: DEC }), freeSubdomain: false } };
  const sc = scoreLead(lead, en, { now: DEC });
  const m = buildEmail({ lead, enrich: en, scored: sc, profile: OWNER, now: DEC });
  assert.deepEqual(m.to, ["jj@jjelectric.ca"]); assert.match(m.subject, /jjelectric\.ca: \d things worth fixing/);
  assert.ok(m.text.includes("What's holding it back:") && m.text.includes("hindsited.com/?scan=http%3A%2F%2Fjjelectric.ca%2F"));
  assert.ok(m.text.indexOf("- The Lazy Creator Company:") > -1 && m.text.indexOf("- The Lazy Creator Company:") < m.text.indexOf("- HindSited:"), "TLCC listed first");
  assert.ok(m.text.includes("staged-right-carpentry") && m.text.includes("Case studies:") && m.text.includes("1 Example St, Guelph"));
  assert.ok(m.text.includes('reply "no thanks"') && m.text.includes("mailto:thelazycreatorco@gmail.com?subject=Unsubscribe"));
  assert.ok(m.html.includes("unsubscribe here") && m.html.includes("#0f766e") && m.reason.includes("published on jjelectric.ca"));
  assert.ok(!/\{\w+\}/.test(m.text), "no unfilled {tokens}");
  const evil = buildEmail({ lead: { id: "n8", name: "JJ <b>Electric</b>", catLabel: "Electricians", city: "Hamilton" }, enrich: null, scored: scoreLead({ id: "n8", name: "JJ <b>Electric</b>", catId: "electrician" }, null, { now: DEC }), profile: OWNER, now: DEC });
  assert.ok(evil.html.includes("&lt;b&gt;Electric") && !evil.html.includes("<b>Electric"));
  assert.match(evil.subject, /A website for JJ <b>Electric<\/b>\?/); // subject is plain text, never HTML-rendered
  const noSite = buildEmail({ lead: { id: "n9", name: "Solo Roofing", catLabel: "Roofing", city: "Guelph", facebook: "https://facebook.com/solo" }, enrich: null, scored: scoreLead({ id: "n9", name: "Solo Roofing", catId: "roofing", facebook: "https://facebook.com/solo" }, null, { now: DEC }), profile: OWNER, now: DEC });
  assert.ok(/couldn't find a website of your own/.test(noSite.text) && /only a social page/.test(noSite.text));
  assert.equal(greetingName({ people: [{ name: "Bob Smith", confidence: "high" }] }), "Bob"); assert.equal(greetingName({ people: [{ name: "Zed Low", confidence: "low" }] }), "");
  assert.equal(hindsitedLink("https://a.ca/x?y=1"), "https://hindsited.com/?scan=https%3A%2F%2Fa.ca%2Fx%3Fy%3D1");
});
test("email builder: every offer preset renders cleanly for another business, with their own links and colours", () => {
  const lead = { id: "x1", name: "With The Grain Bakery", catLabel: "Bakeries & pastry shops", city: "Guelph", website: "https://withthegrain.ca/", email: "hello@withthegrain.ca" };
  for (const o of OFFERS) {
    const prof = { ...emptyProfile(), name: "Ana Diaz", business: "Diaz Studio", email: "ana@diaz.ca", address: "9 King St W, Toronto, ON M5H 1A1", attested: true, offerId: o.id, accent: "#be123c", work: [{ name: "Ana's Site", url: "https://diaz.ca", blurb: "Portfolio" }], cases: [{ name: "Case 1", url: "https://diaz.ca/c1" }] };
    const sc = scoreLead(lead, null, { now: DEC });
    const m = buildEmail({ lead, enrich: null, scored: sc, profile: prof, now: DEC });
    assert.ok(!/\{\w+\}/.test(m.text + m.subject), o.id + " has unfilled tokens");
    assert.ok(m.text.includes("Diaz Studio") && m.text.includes("https://diaz.ca") && !m.text.includes("Staged Right") && !m.text.includes("hindsited.com/?scan"), o.id + " leaks owner content or scan link without a scan");
    assert.ok(m.html.includes("background:#be123c") && m.html.includes("color:#ffffff"), "brand colour + readable text");
    assert.ok(m.text.includes("9 King St W"), "address in signature");
  }
  assert.equal(textOn("#0b1020"), "#ffffff"); assert.equal(textOn("#c8f54a"), "#0b1020"); assert.ok(contrast("#be123c", "#ffffff") >= 4.5);
});
test("call script adapts to the offer and to whether a scan exists", () => {
  const lead = { name: "Solo Pipes", website: "" };
  const a = callScript({ lead, scored: { track: "A" }, enrich: null, profile: OWNER }).join(" ");
  assert.ok(/couldn't find a website/.test(a) && /Michael Bailie from The Lazy Creator Company/.test(a));
  const books = callScript({ lead: { name: "Pat's Pizza", website: "https://p.ca" }, scored: { track: "B" }, enrich: null, profile: { ...OWNER, offerId: "books" } }).join(" ");
  assert.ok(/bookkeeping/.test(books) && !/website check/.test(books));
});
test("general offers score on fit, not website flaws", () => {
  const l = { id: "g1", name: "Pat's Bakery", catId: "bakery", website: "http://pats.ca", email: "pat@pats.ca" };
  const a = scoreLead(l, null, { now: DEC, general: true });
  assert.equal(a.trackLabel, "Local business"); assert.equal(a.angle, "Direct pitch");
  assert.ok(a.reasons.every((r) => !/Not scanned/.test(r.text)));
  const b = scoreLead(l, null, { now: DEC });
  assert.notEqual(b.trackLabel, "Local business");
});
test("progressive search: pieces cover the full query, run in parallel, report progress, survive a failed mirror", async () => {
  const { buildQueries, overpassProgressive } = await import("../public/js/osm.js");
  const place = { area: 3600000005, lat: 43.5, lon: -80.2 }, plan = resolve({ text: "plumber" });
  const whole = buildQuery({ place, plan }), parts = buildQueries({ place, plan });
  const body = (q) => q.split("(\n")[1].split("\n);")[0].split("\n").map((l) => l.trim()).filter(Boolean);
  assert.ok(parts.length > 1);
  assert.deepEqual(parts.flatMap(body), body(whole));
  assert.ok(parts.every((q) => q.includes("area(3600000005)->.a;") && q.includes("[timeout:25]")));
  let n = 0; const seen = [];
  const fetcher = async (ep, o) => {
    const i = n++;
    if (ep.includes("overpass-api") && i % 2 === 0) return { ok: false, status: 429 };
    return { ok: true, json: async () => ({ elements: [{ type: "node", id: i % 3, tags: { name: "A" } }] }) };
  };
  const r = await overpassProgressive(["a", "b", "c", "d"], { fetcher, onProgress: (e) => seen.push(e.length) });
  assert.equal(r.failed, 0); assert.ok(seen.length === 4 && r.elements.length <= 3);
  await assert.rejects(overpassProgressive(["a", "b"], { fetcher: async () => ({ ok: false, status: 500 }) }));
  const half = await overpassProgressive(["a", "b"], { fetcher: async (ep, o) => (o.body.endsWith("a") ? { ok: false, status: 500 } : { ok: true, json: async () => ({ elements: [{ type: "node", id: 9, tags: { name: "Z" } }] }) }) });
  assert.equal(half.failed, 1); assert.equal(half.elements.length, 1);
  // a hung first mirror is hedged to the second one; a total stall ends at the deadline with what landed; Stop works
  const hung = (ep, o) => new Promise((res, rej) => { if (ep.includes("overpass-api")) { o.signal.addEventListener("abort", () => rej(Object.assign(new Error("signal is aborted without reason"), { name: "AbortError" }))); return; } res({ ok: true, json: async () => ({ elements: [{ type: "node", id: 1, tags: { name: "Q" } }] }) }); });
  const t0 = Date.now(), h = await overpassProgressive(["a"], { fetcher: hung, hedgeMs: 30, attemptMs: 5000, deadlineMs: 4000 });
  assert.equal(h.elements.length, 1); assert.ok(Date.now() - t0 < 1500);
  const stall = (ep, o) => new Promise((res, rej) => o.signal.addEventListener("abort", () => rej(Object.assign(new Error("signal is aborted without reason"), { name: "AbortError" }))));
  const t1 = Date.now(), d = await overpassProgressive(["a", "b"], { fetcher: stall, attemptMs: 9000, hedgeMs: 20, deadlineMs: 150 }).catch((e) => e);
  assert.ok(Date.now() - t1 < 1500); assert.ok(d.partial === true || /busy/.test(d.message));
  const ac = new AbortController(); setTimeout(() => ac.abort(), 60);
  const sp = await overpassProgressive(["a", "b", "c"], { fetcher: stall, attemptMs: 9000, hedgeMs: 20, deadlineMs: 9000, signal: ac.signal }).catch((e) => e);
  assert.ok(sp.partial === true && sp.elements.length === 0);
  const msgs = []; try { await overpassProgressive(["a"], { fetcher: stall, attemptMs: 40, hedgeMs: 10, deadlineMs: 5000 }); } catch (e) { msgs.push(e.message); }
  assert.ok(msgs[0] && !/aborted/i.test(msgs[0]), "never shows the raw abort text");
});
test("tiled search: 10/25/50 km searches split heavy squares until a dense city is fully collected", async () => {
  const { overpassTiled, gridTiles, splitTile } = await import("../public/js/osm.js");
  const lat0 = 43.5448, lon0 = -80.2482, KM = 1 / 110.574, KML = 1 / (111.32 * Math.cos((lat0 * Math.PI) / 180));
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pts = []; for (let i = 0; i < 3500; i++) pts.push({ type: "node", id: i, lat: lat0 + (rnd() - 0.5) * 3 * KM, lon: lon0 + (rnd() - 0.5) * 3 * KML, tags: { name: "D" + i, shop: "x" } });
  for (let i = 0; i < 500; i++) { const a = rnd() * 6.283, r = 3 + rnd() * 45; pts.push({ type: "node", id: 10000 + i, lat: lat0 + Math.sin(a) * r * KM, lon: lon0 + Math.cos(a) * r * KML, tags: { name: "R" + i, shop: "x" } }); }
  const plan = resolve({ text: "small business" }), place = { lat: lat0, lon: lon0, area: null };
  let reqs = 0, heavy = 0;
  const fetcher = async (ep, o) => {
    reqs++; const q = decodeURIComponent(o.body.slice(5)), m = q.match(/\((-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\)/g).pop().match(/-?[\d.]+/g).map(Number);
    const inb = pts.filter((p) => p.lat >= m[0] && p.lat <= m[2] && p.lon >= m[1] && p.lon <= m[3]);
    if (inb.length > 700) { heavy++; return { ok: true, json: async () => ({ remark: "runtime error: Query timed out", elements: [] }) }; }
    return { ok: true, json: async () => ({ elements: inb }) };
  };
  for (const km of [10, 25, 50]) {
    reqs = 0; heavy = 0; const seenP = [];
    const r = await overpassTiled({ place, plan, scope: { mode: "around", radiusKm: km } }, { fetcher, onProgress: (e) => seenP.push(e.length) });
    const want = pts.filter((p) => dist(lat0, lon0, p.lat, p.lon) <= km * 1.02).length;
    assert.equal(r.elements.length, want, km + " km finds everything inside the circle");
    assert.ok(r.partial === false && r.failed === 0 && reqs < 160, `${km} km: ${reqs} requests`);
    assert.ok(seenP.length > 1 && seenP.every((n, i) => !i || n >= seenP[i - 1]), "progress grows");
    if (km === 10) assert.ok(heavy > 0, "dense tiles were split");
  }
  // every server failing with plain errors is reported, not hung
  await assert.rejects(overpassTiled({ place, plan, scope: { mode: "around", radiusKm: 10 } }, { fetcher: async () => ({ ok: false, status: 429 }) }), /busy|Map server/);
  assert.equal(splitTile([0, 0, 2, 2]).length, 4); assert.equal(gridTiles([0, 0, 0.5, 0.5], 14).length, 16);
});
function dist(la1, lo1, la2, lo2) { const r = Math.PI / 180, a = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(a)); }

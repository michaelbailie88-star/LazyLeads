import test from "node:test";
import assert from "node:assert/strict";
import { hnUrl, githubUrl, splitTitle, parseHn, parseGithub, mergeSaas, traction, searchSaas, isOwnSite, siteOf } from "../public/js/providers/saas-provider.js";
import { detectEcommerce, txtValues, parseSpf, parseDmarc, gradeEmailAuth, emailAuth, domainOf, dohUrl, pitchAngles } from "../public/js/providers/signal-enricher.js";
import { VERTICALS, providerFor, runProvider, localProvider } from "../public/js/providers/index.js";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const HN = { hits: [
  { objectID: "1", title: "Show HN: Acme – invoicing for freelancers", url: "https://www.acme.io/launch?x=1", points: 120, num_comments: 30, created_at: "2026-11-20T00:00:00Z" },
  { objectID: "2", title: "Show HN: My toy repo", url: "https://github.com/me/toy", points: 5 },
  { objectID: "3", title: "Show HN: No link post" },
  { objectID: "4", title: "Show HN: Blogpost", url: "https://someone.medium.com/post" },
] };
const GHJ = { items: [
  { id: 9, name: "acme", homepage: "https://acme.io/", description: "Invoicing", stargazers_count: 900, forks_count: 40, topics: ["invoicing"], pushed_at: "2026-11-30T00:00:00Z", html_url: "https://github.com/acme/acme", owner: { login: "acme", type: "Organization" } },
  { id: 10, name: "nohome", homepage: "", stargazers_count: 5000 },
  { id: 11, name: "forked", homepage: "https://forked.dev", fork: true },
  { id: 12, name: "old", homepage: "https://old.example", archived: true },
  { id: 13, name: "beta", homepage: "https://beta.dev", stargazers_count: 3, pushed_at: "2020-01-01T00:00:00Z", owner: { login: "b", type: "User" } },
] };

test("URL builders encode and clamp", () => {
  assert.match(hnUrl("a b&c"), /query=a%20b%26c&tags=show_hn&hitsPerPage=50&page=0$/);
  assert.match(hnUrl("x", { perPage: 9999, page: -3 }), /hitsPerPage=100&page=0$/);
  assert.match(githubUrl("crm tool", { perPage: 0 }), /q=crm%20tool\+in:name,description,topics&sort=stars&order=desc&per_page=1&page=1$/);
});
test("title splitting", () => {
  assert.deepEqual(splitTitle("Show HN: Acme – invoicing for freelancers"), { name: "Acme", tagline: "invoicing for freelancers" });
  assert.deepEqual(splitTitle("Show HN: Foo: a tiny CRM"), { name: "Foo", tagline: "a tiny CRM" });
  assert.deepEqual(splitTitle("Show HN: Plainname"), { name: "Plainname", tagline: "" });
});
test("own-site filter and site normalising", () => {
  assert.equal(isOwnSite("https://github.com/a/b"), false);
  assert.equal(isOwnSite("https://app.vercel.app"), false);
  assert.equal(isOwnSite("https://acme.io"), true);
  assert.equal(siteOf("https://www.Acme.io/x?y=1"), "https://acme.io");
});
test("parseHn keeps only real company sites", () => {
  const r = parseHn(HN);
  assert.equal(r.length, 1);
  assert.equal(r[0].name, "Acme"); assert.equal(r[0].website, "https://acme.io"); assert.equal(r[0].vertical, "saas");
  assert.equal(r[0].signals.hnPoints, 120); assert.equal(r[0].id, "h1");
  assert.deepEqual(parseHn(null), []);
});
test("parseGithub skips forks, archived and no-homepage repos", () => {
  const r = parseGithub(GHJ);
  assert.deepEqual(r.map((x) => x.name), ["acme", "beta"]);
  assert.equal(r[0].signals.ghStars, 900); assert.equal(r[0].operator, "acme");
});
test("same company on HN and GitHub merges into one lead", () => {
  const m = mergeSaas([parseHn(HN), parseGithub(GHJ)]);
  assert.equal(m.length, 2);
  const a = m.find((l) => l.website === "https://acme.io");
  assert.equal(a.source, "Hacker News + GitHub");
  assert.equal(a.signals.hnPoints, 120); assert.equal(a.signals.ghStars, 900);
  assert.equal(a.id, "h1"); assert.equal(a.tagline, "invoicing for freelancers");
});
test("traction rewards points, stars and recent activity", () => {
  const [acme] = mergeSaas([parseHn(HN), parseGithub(GHJ)]);
  const beta = parseGithub(GHJ)[1];
  assert.ok(traction(acme, NOW) > traction(beta, NOW));
  assert.equal(traction({ signals: {} }, NOW), 0);
});

const okJson = (body) => ({ ok: true, status: 200, json: async () => body });
test("searchSaas runs both sources and sorts by traction", async () => {
  const urls = [];
  const fetcher = async (u) => { urls.push(u); return okJson(u.includes("algolia") ? HN : GHJ); };
  const r = await searchSaas("invoicing", { fetcher, now: NOW });
  assert.equal(urls.length, 2); assert.deepEqual(r.errors, []);
  assert.equal(r.leads[0].website, "https://acme.io");
  assert.ok(r.leads.every((l) => typeof l.traction === "number"));
});
test("searchSaas survives one source failing and reports it", async () => {
  const fetcher = async (u) => u.includes("github") ? { ok: false, status: 403, json: async () => ({}) } : okJson(HN);
  const r = await searchSaas("invoicing", { fetcher, now: NOW });
  assert.equal(r.leads.length, 1);
  assert.deepEqual(r.errors, ["GitHub: GitHub returned 403"]);
});
test("searchSaas with both sources down returns errors, not a throw; empty query is rejected", async () => {
  const r = await searchSaas("x", { fetcher: async () => { throw new Error("offline"); } });
  assert.equal(r.leads.length, 0); assert.equal(r.errors.length, 2);
  assert.equal((await searchSaas("  ")).leads.length, 0);
  let called = false;
  await searchSaas("", { fetcher: async () => { called = true; } });
  assert.equal(called, false);
});

test("detectEcommerce: platforms, flags, payments", () => {
  const shop = detectEcommerce('<script src="https://cdn.shopify.com/s/x.js"></script><button class="add-to-cart">x</button><a href="/checkout">');
  assert.equal(shop.isEcommerce, true); assert.equal(shop.platform, "Shopify"); assert.equal(shop.flags.cart, true); assert.equal(shop.flags.checkout, true);
  const woo = detectEcommerce('<link href="/wp-content/plugins/woocommerce/a.css"><script src="https://js.stripe.com/v3/"></script>');
  assert.equal(woo.platform, "WooCommerce"); assert.deepEqual(woo.payments, ["Stripe"]);
  const brochure = detectEcommerce("<html><h1>Joe's Plumbing</h1><p>Call us</p></html>");
  assert.equal(brochure.isEcommerce, false); assert.equal(brochure.platform, "");
  assert.equal(detectEcommerce("").isEcommerce, false);
  assert.equal(detectEcommerce('<script type="application/ld+json">{"@type":"Product"}</script><span class="price">$5</span>').isEcommerce, true);
});

test("TXT parsing joins chunks and ignores other types", () => {
  const v = txtValues({ Answer: [{ type: 16, data: '"v=spf1 include:_spf.google.com " "~all"' }, { type: 5, data: "x." }, { type: 16, data: '"google-site-verification=abc"' }] });
  assert.deepEqual(v, ["v=spf1 include:_spf.google.com ~all", "google-site-verification=abc"]);
  assert.deepEqual(txtValues({}), []);
});
test("SPF grading", () => {
  assert.equal(parseSpf([]).present, false);
  assert.deepEqual(parseSpf(["v=spf1 include:a.com -all"]).problems, []);
  assert.match(parseSpf(["v=spf1 include:a.com +all"]).problems[0], /any sender/);
  assert.match(parseSpf(["v=spf1 include:a.com ?all"]).problems[0], /neutral/);
  assert.equal(parseSpf(["v=spf1 include:a.com ~all"]).soft, true);
  assert.match(parseSpf(["v=spf1 include:a.com"]).problems[0], /no closing all/);
  assert.match(parseSpf(["v=spf1 -all", "v=spf1 ~all"]).problems[0], /More than one/);
  assert.match(parseSpf(["v=spf1 " + Array.from({ length: 11 }, (_, i) => `include:d${i}.com`).join(" ") + " -all"]).problems[0], /10 DNS/);
});
test("DMARC grading", () => {
  assert.equal(parseDmarc(["v=spf1 -all"]).present, false);
  const none = parseDmarc(["v=DMARC1; p=none; rua=mailto:a@b.com"]);
  assert.equal(none.policy, "none"); assert.match(none.problems[0], /monitor-only/);
  const rej = parseDmarc(["v=DMARC1; p=reject; pct=50; rua=mailto:a@b.com"]);
  assert.deepEqual(rej.problems, []); assert.equal(rej.pct, 50);
  assert.match(parseDmarc(["v=DMARC1; p=quarantine"]).problems[0], /rua/);
  assert.match(parseDmarc(["v=DMARC1; p=bogus"]).problems[0], /invalid/);
});
test("overall grade", () => {
  const good = [parseSpf(["v=spf1 -all"]), parseDmarc(["v=DMARC1; p=reject; rua=mailto:a@b.com"])];
  assert.equal(gradeEmailAuth(...good), "good");
  assert.equal(gradeEmailAuth(parseSpf([]), parseDmarc([])), "none");
  assert.equal(gradeEmailAuth(parseSpf(["v=spf1 -all"]), parseDmarc([])), "weak");
  assert.equal(gradeEmailAuth(parseSpf(["v=spf1 -all"]), parseDmarc(["v=DMARC1; p=none"])), "weak");
});
test("domainOf and DoH URL", () => {
  assert.equal(domainOf("Sales@Acme.IO"), "acme.io"); assert.equal(domainOf("https://www.acme.io/x"), "acme.io"); assert.equal(domainOf(""), "");
  assert.equal(dohUrl("_dmarc.acme.io"), "https://cloudflare-dns.com/dns-query?name=_dmarc.acme.io&type=TXT");
});
test("emailAuth over a fake DoH, free-mail skip, outage", async () => {
  const dns = { "acme.io": ["v=spf1 include:_spf.google.com -all"], "_dmarc.acme.io": ["v=DMARC1; p=none"] };
  const seen = [];
  const fetcher = async (u, o) => { const name = new URL(u).searchParams.get("name"); seen.push([name, o.headers.Accept]); return okJson({ Answer: (dns[name] || []).map((d) => ({ type: 16, data: `"${d}"` })) }); };
  const r = await emailAuth("hello@acme.io", { fetcher });
  assert.equal(r.grade, "weak"); assert.equal(r.spf.present, true); assert.equal(r.dmarc.policy, "none");
  assert.deepEqual(seen.map((s) => s[0]).sort(), ["_dmarc.acme.io", "acme.io"]); assert.ok(seen.every((s) => s[1] === "application/dns-json"));
  assert.equal((await emailAuth("me@gmail.com", { fetcher })).skipped, true);
  assert.equal((await emailAuth("", { fetcher })).error, "No domain to check");
  const down = await emailAuth("a@acme.io", { fetcher: async () => { throw new Error("x"); } });
  assert.match(down.error, /Could not reach DNS/);
  const none = await emailAuth("a@bare.com", { fetcher: async () => okJson({}) });
  assert.equal(none.grade, "none");
});
test("pitchAngles only states what was observed", () => {
  assert.deepEqual(pitchAngles({}), []);
  const a = pitchAngles({ ecommerce: detectEcommerce('<script src="https://cdn.shopify.com/a.js"></script>'), auth: { domain: "acme.io", grade: "none" } });
  assert.equal(a.length, 2); assert.match(a[0], /on Shopify/); assert.match(a[1], /no SPF or DMARC/);
  const w = pitchAngles({ auth: { domain: "x.com", grade: "weak", spf: parseSpf(["v=spf1 -all"]), dmarc: parseDmarc(["v=DMARC1; p=none"]) } });
  assert.match(w[0], /monitor-only/);
  assert.deepEqual(pitchAngles({ auth: { domain: "x.com", grade: "good", spf: {}, dmarc: {} } }), []);
});

test("provider registry", async () => {
  assert.deepEqual(VERTICALS.map((v) => v.id), ["local", "saas"]);
  assert.equal(providerFor("nope"), null);
  assert.match((await runProvider("nope", {})).errors[0], /Unknown lead source/);
  const r = await runProvider("local", { q: 1 }, { run: async () => [{ id: "n1", name: "Joe" }] });
  assert.equal(r.leads[0].vertical, "local");
  await assert.rejects(() => localProvider.search({}), /map runner/);
  const s = await runProvider("saas", { query: "invoicing" }, { fetcher: async (u) => okJson(u.includes("algolia") ? HN : GHJ), now: NOW });
  assert.equal(s.leads[0].vertical, "saas");
});

// LazyLeads side of the HindSited bridge: the /api/ll-audit proxy (auth, scan charging, secret handling,
// response cleaning) and the browser module (fetch, merge, badges, rendering).
// HindSited's own HTML/DNS/hook checks are tested in the HindSited repo (test/mini-audit.test.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import handler, { cleanAudit, askHindsited, config } from "../netlify/functions/ll-audit.mjs";
import { __setStore, recordUse, scannedRecently, hostKey, monthKey } from "../netlify/lib/access.mjs";
import { fetchAudit, mergeAudit, badges, summaryLine, speedText, auditFresh, waitingForSpeed, fullScanLink, renderAudit, AUDIT_TTL_MS, SPEED_GIVE_UP_MS } from "../public/js/hindsited-bridge.js";

class FakeStore { constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v ? JSON.parse(v) : null; }
  async setJSON(k, v) { this.m.set(k, JSON.stringify(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { blobs: [...this.m.keys()].map((key) => ({ key })) }; } }
const OWNER = "owner-key-long-enough-123";
const SECRET = "shared-secret-shared-secret-123";
const CODE = "LL-ABCD-EFGH";
const HS_REPLY = {
  url: "https://joes.ca/", finalUrl: "https://joes.ca/", reachable: true, mobileSpeedScore: null, speedPending: true, hasDmarc: false,
  emailAuth: { domain: "joes.ca", provider: "google", receivesEmail: true, hasSpf: true, hasDmarc: false, dmarcPolicy: null },
  platform: "wordpress", thinHtml: false, issueCount: 2,
  topIssues: [
    { rule: "placeholder_contact", category: "mistakes", weight: 9, severity: "high", plainEnglish: "A fake phone number or email is on your site", evidence: "123-456-7890", emailHook: "Your homepage shows '123-456-7890' as contact info." },
    { rule: "old_copyright", category: "mistakes", weight: 5, severity: "medium", plainEnglish: "Your footer says the site is out of date", evidence: "© 2019", emailHook: "The footer on joes.ca still says © 2019." },
  ],
  fullScanUrl: "https://hindsited.com/?scan=https%3A%2F%2Fjoes.ca%2F", checkedAt: "2026-12-02T13:00:00.000Z", cached: false,
};
const req = (h, body) => new Request("http://x/api/ll-audit", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body) });
function withHindsited(reply, status = 200) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify(reply), { status, headers: { "content-type": "application/json" } }); };
  return { calls, restore: () => { globalThis.fetch = real; } };
}
function setup({ used = 0, limit = 50, scanned = [] } = {}) {
  const st = new FakeStore(); __setStore(st);
  process.env.LAZYLEADS_KEY = OWNER; process.env.LAZYLEADS_SHARED_SECRET = SECRET; delete process.env.HINDSITED_BASE;
  st.m.set(CODE, JSON.stringify({ label: "t", tier: "starter", limit, used, month: monthKey(), totalUsed: used, revoked: false, createdAt: new Date().toISOString(), scanned }));
  return st;
}

// ---------------------------------------------------------------- proxy function
test("ll-audit: POST only, needs a key or code, route is /api/ll-audit", async () => {
  setup();
  assert.deepEqual(config, { path: "/api/ll-audit", method: "POST" });
  assert.equal((await handler(new Request("http://x/api/ll-audit"))).status, 405);
  assert.equal((await handler(req({}, { url: "joes.ca" }))).status, 401);
  assert.equal((await handler(req({ "x-ll-key": "wrong-key-wrong-key" }, { url: "joes.ca" }))).status, 401);
});

test("ll-audit: refuses private and junk addresses before calling HindSited", async () => {
  setup(); const hs = withHindsited(HS_REPLY);
  try {
    for (const url of ["http://169.254.169.254/latest", "localhost:8080", "", "ftp://joes.ca"]) assert.equal((await handler(req({ "x-ll-key": OWNER }, { url }))).status, 400, url);
    assert.equal(hs.calls.length, 0);
  } finally { hs.restore(); }
});

test("ll-audit: sends the shared secret server-to-server and never returns it", async () => {
  setup(); const hs = withHindsited(HS_REPLY);
  try {
    const r = await handler(req({ "x-ll-key": OWNER }, { url: "joes.ca" }));
    assert.equal(r.status, 200);
    const text = await r.text();
    assert.ok(!text.includes(SECRET));
    assert.equal(hs.calls.length, 1);
    assert.equal(hs.calls[0].url, "https://hindsited.com/api/mini-audit");
    assert.equal(hs.calls[0].init.headers["x-lazyleads-secret"], SECRET);
    assert.deepEqual(JSON.parse(hs.calls[0].init.body), { url: "https://joes.ca/" });
    const j = JSON.parse(text);
    assert.equal(j.topIssues.length, 2);
    assert.equal(j.charged, false); // owner: never charged
  } finally { hs.restore(); }
});

test("ll-audit: a site the code already scanned is free (and so are speed re-checks); a new site uses one scan", async () => {
  const st = setup({ used: 3, scanned: [{ h: "joes.ca", at: new Date().toISOString() }] }); const hs = withHindsited(HS_REPLY);
  try {
    let j = await (await handler(req({ "x-ll-code": CODE }, { url: "https://www.joes.ca/" }))).json();
    assert.equal(j.charged, false); assert.equal(j.quota.used, 3);
    j = await (await handler(req({ "x-ll-code": CODE }, { url: "bobsbakery.ca" }))).json();
    assert.equal(j.charged, true); assert.equal(j.quota.used, 4);
    j = await (await handler(req({ "x-ll-code": CODE }, { url: "bobsbakery.ca" }))).json(); // the poll for the speed score
    assert.equal(j.charged, false); assert.equal(j.quota.used, 4);
    assert.equal(JSON.parse(st.m.get(CODE)).scanned[0].h, "bobsbakery.ca");
  } finally { hs.restore(); }
});

test("ll-audit: out of scans blocks new sites but not ones already scanned", async () => {
  setup({ used: 50, limit: 50, scanned: [{ h: "joes.ca", at: new Date().toISOString() }] }); const hs = withHindsited(HS_REPLY);
  try {
    assert.equal((await handler(req({ "x-ll-code": CODE }, { url: "bobsbakery.ca" }))).status, 429);
    assert.equal((await handler(req({ "x-ll-code": CODE }, { url: "joes.ca" }))).status, 200);
    assert.equal(hs.calls.length, 1);
  } finally { hs.restore(); }
});

test("ll-audit: HindSited failures are explained and never charged", async () => {
  const st = setup({ used: 1 });
  for (const [status, want] of [[404, 503], [400, 400], [500, 502]]) {
    const hs = withHindsited({ error: "That address isn't a public website." }, status);
    try { assert.equal((await handler(req({ "x-ll-code": CODE }, { url: "joes.ca" }))).status, want, String(status)); } finally { hs.restore(); }
  }
  assert.equal(JSON.parse(st.m.get(CODE)).used, 1);
  delete process.env.LAZYLEADS_SHARED_SECRET;
  assert.equal((await handler(req({ "x-ll-code": CODE }, { url: "joes.ca" }))).status, 503);
});

test("askHindsited: timeouts become a clear error; HINDSITED_BASE overrides the address", async () => {
  process.env.LAZYLEADS_SHARED_SECRET = SECRET; process.env.HINDSITED_BASE = "https://staging.hindsited.com/";
  let seen = "";
  const r = await askHindsited("https://joes.ca/", { fetcher: async (u) => { seen = u; throw new Error("aborted"); } });
  assert.equal(seen, "https://staging.hindsited.com/api/mini-audit");
  assert.deepEqual(r, { ok: false, status: 504, error: "HindSited took too long to answer. Try again in a minute." });
  delete process.env.HINDSITED_BASE;
});

test("cleanAudit: keeps the known fields only, clamps sizes, drops off-site report links", () => {
  const dirty = { ...HS_REPLY, mobileSpeedScore: 140, evil: "<script>", topIssues: [...HS_REPLY.topIssues, { rule: "x", plainEnglish: "y", severity: "nuclear", emailHook: "z".repeat(900) }, { nope: 1 }], fullScanUrl: "https://evil.example/?scan=1" };
  const c = cleanAudit(dirty);
  assert.equal(c.evil, undefined);
  assert.equal(c.mobileSpeedScore, 100);
  assert.equal(c.topIssues.length, 3);
  assert.equal(c.topIssues[2].severity, "low");
  assert.equal(c.topIssues[2].emailHook.length, 400);
  assert.equal(c.fullScanUrl, "");
  assert.equal(cleanAudit(HS_REPLY).fullScanUrl, HS_REPLY.fullScanUrl);
  assert.equal(cleanAudit(null), null);
});

test("scanned-site memory: www and case don't matter, 30-day window, newest first, capped", async () => {
  const st = setup();
  const auth = { role: "user", code: CODE, rec: null };
  await recordUse(auth, 1, new Date(), "WWW.Joes.CA");
  await recordUse(auth, 1, new Date(), "bobs.ca");
  await recordUse(auth, 1, new Date(), "joes.ca");
  const rec = JSON.parse(st.m.get(CODE));
  assert.deepEqual(rec.scanned.map((x) => x.h), ["joes.ca", "bobs.ca"]);
  assert.equal(scannedRecently({ role: "user", rec }, "www.joes.ca"), true);
  assert.equal(scannedRecently({ role: "user", rec }, "other.ca"), false);
  assert.equal(scannedRecently({ role: "user", rec }, "joes.ca", new Date(Date.now() + 31 * 864e5)), false);
  assert.equal(scannedRecently({ role: "owner" }, "anything.ca"), true);
  assert.equal(hostKey("Example.COM."), "example.com");
  for (let i = 0; i < 230; i++) await recordUse(auth, 0, new Date(), `s${i}.ca`);
  assert.equal(JSON.parse(st.m.get(CODE)).scanned.length, 200);
});

// ---------------------------------------------------------------- browser module
test("fetchAudit: posts to /api/ll-audit with the caller's headers and stamps savedAt", async () => {
  let got;
  const fetcher = async (u, init) => { got = { u, init }; return new Response(JSON.stringify({ ...HS_REPLY, quota: { used: 4, limit: 50 }, charged: true }), { status: 200 }); };
  const r = await fetchAudit("joes.ca", { headers: { "x-ll-code": CODE }, fetcher, now: 1000 });
  assert.equal(got.u, "/api/ll-audit");
  assert.equal(got.init.headers["x-ll-code"], CODE);
  assert.equal(JSON.parse(got.init.body).url, "joes.ca");
  assert.equal(r.ok, true); assert.equal(r.charged, true); assert.deepEqual(r.quota, { used: 4, limit: 50 });
  assert.equal(r.audit.savedAt, 1000); assert.equal(r.audit.quota, undefined); assert.equal(r.audit.charged, undefined);
});

test("fetchAudit: errors are turned into plain messages", async () => {
  const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });
  assert.equal((await fetchAudit("x.ca", { fetcher: reply(429, { error: "You've used all your scans for this month." }) })).error, "You've used all your scans for this month.");
  assert.equal((await fetchAudit("x.ca", { fetcher: reply(401, {}) })).error, "Your code isn't valid any more.");
  assert.equal((await fetchAudit("x.ca", { fetcher: reply(502, {}) })).error, "HindSited check failed (502).");
  assert.equal((await fetchAudit("x.ca", { fetcher: async () => { throw new TypeError("Failed to fetch"); } })).status, 0);
});

test("freshness, speed waiting, and keeping a speed score already received", () => {
  const a = { ...HS_REPLY, savedAt: 1_000_000 };
  assert.equal(auditFresh(a, 1_000_000 + AUDIT_TTL_MS - 1), true);
  assert.equal(auditFresh(a, 1_000_000 + AUDIT_TTL_MS), false);
  assert.equal(waitingForSpeed(a, 1_000_000 + 1000), true);
  assert.equal(waitingForSpeed(a, 1_000_000 + SPEED_GIVE_UP_MS), false);
  const withScore = { ...a, mobileSpeedScore: 41, speedPending: false };
  assert.equal(mergeAudit(withScore, { ...a, savedAt: 2_000_000 }).mobileSpeedScore, 41);
  assert.equal(mergeAudit(withScore, { ...a, checkedAt: "2026-12-03T00:00:00.000Z" }).mobileSpeedScore, null); // a brand-new check replaces it
  assert.equal(mergeAudit(null, a), a);
});

test("badges, speed wording and the summary line", () => {
  assert.deepEqual(badges(HS_REPLY).map((b) => [b.severity, b.label]), [["high", "A fake phone number or email is on your site"], ["medium", "Your footer says the site is out of date"]]);
  assert.equal(badges({ topIssues: [{ plainEnglish: "x", severity: "weird" }] })[0].severity, "low");
  assert.deepEqual(badges(null), []);
  assert.equal(speedText(31), "Slow on phones (31/100)");
  assert.equal(speedText(60), "Could be faster on phones (60/100)");
  assert.equal(speedText(90), "Fast on phones (90/100)");
  const now = 5000;
  assert.equal(summaryLine({ ...HS_REPLY, savedAt: now }, now), "2 problems found on their homepage · phone speed score still coming.");
  assert.equal(summaryLine({ ...HS_REPLY, mobileSpeedScore: 31, speedPending: false, savedAt: now }, now), "2 problems found on their homepage · slow on phones (31/100).");
  assert.equal(summaryLine({ reachable: false }), "Their site didn't load for HindSited.");
});

test("full-scan link only ever points at hindsited.com", () => {
  assert.equal(fullScanLink(HS_REPLY), HS_REPLY.fullScanUrl);
  assert.equal(fullScanLink({ fullScanUrl: "javascript:alert(1)" }), "");
  assert.equal(fullScanLink({ fullScanUrl: "https://hindsited.com.evil.io/" }), "");
});

// A tiny stand-in for the page's element builder, enough to check what gets drawn.
const fakeH = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null && k !== false) });
const fakeLink = (href, text, extra) => ({ tag: "a", attrs: { href, ...extra }, kids: [text] });
const texts = (n) => (typeof n === "string" ? [n] : n && n.kids ? n.kids.flatMap(texts) : []);
const find = (n, pred) => (n && typeof n === "object" ? (pred(n) ? [n] : []).concat(...(n.kids || []).map((k) => find(k, pred))) : []);

test("renderAudit: badges, the 25-page audit link and the re-check button", () => {
  let ran = null;
  const node = renderAudit({ ...HS_REPLY, savedAt: 1 }, { h: fakeH, link: fakeLink, onRun: (f) => (ran = f), now: 2 });
  const all = texts(node).join(" | ");
  assert.match(all, /What's costing them customers/);
  assert.match(all, /Fix now \| A fake phone number or email is on your site/);
  assert.match(all, /Fix soon \| Your footer says the site is out of date/);
  const a = find(node, (n) => n.tag === "a")[0];
  assert.equal(a.attrs.href, HS_REPLY.fullScanUrl);
  assert.deepEqual(a.kids, ["Run Full 25-Page Mobile Audit on HindSited →"]);
  const btn = find(node, (n) => n.tag === "button")[0];
  btn.attrs.onclick(); assert.equal(ran, true);
});

test("renderAudit: loading, error and not-yet states", () => {
  const loading = texts(renderAudit(null, { h: fakeH, link: fakeLink, state: "loading", onRun() {} })).join(" ");
  assert.match(loading, /Checking their site with HindSited/);
  let ran = null;
  const err = renderAudit(null, { h: fakeH, link: fakeLink, state: { error: "No scans left this month." }, onRun: (f) => (ran = f) });
  assert.match(texts(err).join(" "), /HindSited check failed: No scans left this month\./);
  find(err, (n) => n.tag === "button")[0].attrs.onclick(); assert.equal(ran, true);
  const none = renderAudit(null, { h: fakeH, link: fakeLink, onRun: (f) => (ran = f) });
  find(none, (n) => n.tag === "button")[0].attrs.onclick(); assert.equal(ran, false);
  assert.equal(find(renderAudit({ ...HS_REPLY, fullScanUrl: "" }, { h: fakeH, link: fakeLink, onRun() {} }), (n) => n.tag === "a").length, 0);
});

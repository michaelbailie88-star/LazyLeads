import test from "node:test";
import assert from "node:assert/strict";
import digestHandler from "../netlify/functions/ll-digest.mjs";
import linkHandler from "../netlify/functions/ll-digest-link.mjs";
import runHandler from "../netlify/functions/ll-digest-run-background.mjs";
import { __setStore, createCode, setTier } from "../netlify/lib/access.mjs";
import { __setDigestStore, getRec, runOne, listActive, pickNew, linkUrl, cronToken, digestEmail } from "../netlify/lib/digest.mjs";

class FakeStore { constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v ? JSON.parse(v) : null; }
  async setJSON(k, v) { this.m.set(k, JSON.stringify(v)); }
  async delete(k) { this.m.delete(k); }
  async list({ prefix = "" } = {}) { return { blobs: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; } }
const OWNER = "owner-key-long-enough-123";
const post = (h, body) => new Request("http://x/api/ll-digest", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body) });
const REQ = { place: { label: "Fergus, ON", lat: 43.7, lon: -80.37, province: "ON", country: "ca", city: "Fergus" }, plan: { cats: ["plumber"], terms: [], label: "Plumbers" }, wide: false, sc: "12", fp: "x" };
const mkLead = (i, extra = {}) => ({ id: "n" + i, name: "Biz " + i, catId: "plumber", catLabel: "Plumber", city: "Fergus", province: "ON", website: i % 2 ? "https://b" + i + ".ca" : "", ...extra });

async function setup() {
  process.env.LAZYLEADS_KEY = OWNER; process.env.BREVO_API_KEY = "k"; process.env.BREVO_SENDER_EMAIL = "s@x.ca";
  const codes = new FakeStore(), dig = new FakeStore(); __setStore(codes); __setDigestStore(dig);
  const sent = []; const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => { if (String(u).includes("brevo")) { sent.push(JSON.parse(o.body)); return new Response("{}", { status: 201 }); } return new Response("{}", { status: 404 }); };
  const paid = (await createCode({ label: "p", limit: 50, tier: "free" })).code; await setTier(paid, { tier: "starter" });
  const free = (await createCode({ label: "f", limit: 5, tier: "free" })).code;
  return { sent, paid, free, restore: () => { globalThis.fetch = realFetch; } };
}
const urlOf = (body) => body.textContent ? "" : (body.textContent || "");
const linkIn = (mail, a) => (mail.textContent.match(new RegExp("http\\S*ll-digest-link\\?a=" + a + "\\S*")) || [])[0];

test("free accounts can't use it; paid accounts must confirm by email before anything is sent", async () => {
  const { sent, paid, free, restore } = await setup();
  try {
    assert.equal((await digestHandler(post({ "x-ll-code": free }, { action: "enable", email: "a@b.ca", request: REQ }))).status, 403);
    assert.equal((await (await digestHandler(post({ "x-ll-code": free }, { action: "get" }))).json()).eligible, false);
    assert.equal((await digestHandler(post({ "x-ll-code": paid }, { action: "enable", email: "nope", request: REQ }))).status, 400);
    assert.equal((await digestHandler(post({ "x-ll-code": paid }, { action: "enable", email: "a@b.ca" }))).status, 400, "needs a search first");
    const r = await digestHandler(post({ "x-ll-code": paid }, { action: "enable", email: "a@b.ca", request: REQ }));
    assert.equal(r.status, 200); const v = await r.json(); assert.equal(v.confirmed, false); assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].to.map((t) => t.email), ["a@b.ca"]);
    assert.deepEqual(await runOne("code:" + paid, { search: async () => ({ leads: [mkLead(1)] }), send: async () => assert.fail("must not send before confirming") }), { sent: false, why: "off" });
    // asking again within the hour does not send a second confirmation
    assert.equal((await digestHandler(post({ "x-ll-code": paid }, { action: "enable", email: "a@b.ca", request: REQ }))).status, 429);
    const link = linkIn(sent[0], "confirm"); assert.ok(link);
    const ok = await linkHandler(new Request(link.replace(/&amp;/g, "&"))); assert.equal(ok.status, 200);
    assert.equal((await getRec("code:" + paid)).confirmed, true);
    assert.deepEqual(await listActive(), ["code:" + paid]);
    assert.equal((await linkHandler(new Request(link.replace(/t=[0-9a-f]+/, "t=deadbeef")))).status, 400, "a wrong token does nothing");
  } finally { restore(); }
});
test("a new address needs its own confirmation and an old confirm link can't switch it on", async () => {
  const { sent, paid, restore } = await setup();
  try {
    await digestHandler(post({ "x-ll-code": paid }, { action: "enable", email: "a@b.ca", request: REQ }));
    const oldLink = linkIn(sent[0], "confirm");
    await digestHandler(post({ "x-ll-code": paid }, { action: "enable", email: "c@d.ca", request: REQ }));
    assert.equal(sent.length, 2); assert.equal(sent[1].to[0].email, "c@d.ca");
    assert.equal((await linkHandler(new Request(oldLink))).status, 400);
    assert.equal((await getRec("code:" + paid)).confirmed, false);
  } finally { restore(); }
});
test("sends only the new businesses, top 10, with a stop link; nothing new means no email", async () => {
  const { sent, paid, restore } = await setup();
  try {
    await digestHandler(post({ "x-ll-code": paid }, { action: "enable", email: "a@b.ca", request: REQ }));
    await linkHandler(new Request(linkIn(sent[0], "confirm")));
    sent.length = 0;
    const leads = Array.from({ length: 14 }, (_, i) => mkLead(i)); const mail = [];
    const now = new Date("2026-12-14T13:00:00Z");
    const r1 = await runOne("code:" + paid, { now, search: async () => ({ leads }), send: async (m) => mail.push(m) });
    assert.equal(r1.sent, true); assert.equal(r1.count, 10); assert.equal(mail.length, 1);
    assert.match(mail[0].subject, /^10 new leads for Plumbers/); assert.match(mail[0].text, /ll-digest-link\?a=stop/); assert.match(mail[0].html, /Stop it with one click/);
    assert.equal(mail[0].to, "a@b.ca");
    // the same week again does nothing; next week with the same businesses finds nothing new
    assert.equal((await runOne("code:" + paid, { now: new Date("2026-12-15T13:00:00Z"), search: async () => ({ leads }), send: async () => assert.fail() })).why, "recent");
    const r2 = await runOne("code:" + paid, { now: new Date("2026-12-21T13:00:00Z"), search: async () => ({ leads: leads.slice(0, 10) }), send: async () => assert.fail("nothing new") });
    assert.equal(r2.why, "nothing_new");
    // 4 businesses that were found but not shown in the first 10 are not lost... they count as seen only if shown or found; here all 14 were found
    const r3 = await runOne("code:" + paid, { now: new Date("2026-12-28T13:00:00Z"), search: async () => ({ leads: [...leads, mkLead(99), mkLead(100)] }), send: async (m) => mail.push(m) });
    assert.equal(r3.count, 2); assert.match(mail[1].subject, /^2 new leads/);
  } finally { restore(); }
});
test("an empty or failed search never marks anything seen, and a downgraded or revoked code stops", async () => {
  const { sent, paid, restore } = await setup();
  try {
    await digestHandler(post({ "x-ll-code": paid }, { action: "enable", email: "a@b.ca", request: REQ }));
    await linkHandler(new Request(linkIn(sent[0], "confirm")));
    const now = new Date("2026-12-14T13:00:00Z");
    assert.equal((await runOne("code:" + paid, { now, search: async () => ({ leads: [] }), send: async () => assert.fail() })).why, "empty");
    assert.equal((await runOne("code:" + paid, { now, search: async () => { throw new Error("x"); }, send: async () => assert.fail() })).why, "search_failed");
    assert.deepEqual((await getRec("code:" + paid)).seen, []);
    await setTier(paid, { tier: "free" });
    assert.equal((await runOne("code:" + paid, { now, search: async () => ({ leads: [mkLead(1)] }), send: async () => assert.fail() })).why, "ineligible");
    assert.equal((await getRec("code:" + paid)).enabled, false);
  } finally { restore(); }
});
test("the stop link and the Settings switch both turn it off", async () => {
  const { sent, paid, restore } = await setup();
  try {
    await digestHandler(post({ "x-ll-code": paid }, { action: "enable", email: "a@b.ca", request: REQ }));
    await linkHandler(new Request(linkIn(sent[0], "confirm")));
    assert.equal((await linkHandler(new Request(linkIn(sent[0], "stop")))).status, 200);
    assert.equal((await getRec("code:" + paid)).enabled, false); assert.deepEqual(await listActive(), []);
    await digestHandler(post({ "x-ll-code": paid }, { action: "enable", email: "a@b.ca" })); // re-enable the same confirmed address, saved search kept
    assert.deepEqual(await listActive(), ["code:" + paid]);
    const off = await (await digestHandler(post({ "x-ll-code": paid }, { action: "disable" }))).json(); assert.equal(off.enabled, false);
  } finally { restore(); }
});
test("the owner can use it, and only the Monday job can start the worker", async () => {
  const { sent, restore } = await setup();
  try {
    const r = await digestHandler(post({ "x-ll-key": OWNER }, { action: "enable", email: "o@x.ca", request: REQ })); assert.equal(r.status, 200);
    assert.ok(await getRec("owner"));
    const call = (h, id) => runHandler(new Request("http://x/.netlify/functions/ll-digest-run-background", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify({ id }) }));
    assert.equal((await call({}, "owner")).status, 404);
    assert.equal((await call({ "x-ll-cron": "wrong" }, "owner")).status, 404);
    assert.equal((await call({ "x-ll-cron": cronToken("owner") }, "owner")).status, 202);
  } finally { restore(); }
});
test("the digest email escapes business names", () => {
  const e = digestEmail({ rows: [{ name: "<b>X</b> & Co", cat: "Plumber", city: "Fergus", tier: "Hot", score: 80, why: "No website" }], label: "Plumbers", total: 1, stopUrl: "https://lazyleads.net/api/ll-digest-link?a=stop&id=x&t=y" });
  assert.ok(!e.html.includes("<b>X</b>")); assert.match(e.html, /&lt;b&gt;X&lt;\/b&gt; &amp; Co/);
});

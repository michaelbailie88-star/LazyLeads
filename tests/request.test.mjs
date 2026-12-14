import test from "node:test";
import assert from "node:assert/strict";
import handler from "../netlify/functions/ll-request.mjs";
import { __setStore, listCodes, authorize, CODE_RE } from "../netlify/lib/access.mjs";
import { __setRequestStore, codeEmail, MAX_SENDS, IP_PER_HOUR } from "../netlify/lib/requests.mjs";

class FakeStore { constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v ? JSON.parse(v) : null; }
  async setJSON(k, v) { this.m.set(k, JSON.stringify(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { blobs: [...this.m.keys()].map((key) => ({ key })) }; } }

const realFetch = globalThis.fetch;
let sent, failMail;
function setup() {
  __setStore(new FakeStore()); __setRequestStore(new FakeStore());
  process.env.BREVO_API_KEY = "test-key"; process.env.BREVO_SENDER_EMAIL = "hello@example.test"; delete process.env.AUTO_CODES_PER_DAY; delete process.env.AUTO_CODE_LIMIT;
  sent = []; failMail = false;
  globalThis.fetch = async (u, o) => { sent.push({ u, o, body: JSON.parse(o.body) }); return failMail ? new Response("no", { status: 500 }) : new Response("{}", { status: 201 }); };
}
test.after(() => { globalThis.fetch = realFetch; });
const call = (body, h = {}) => handler(new Request("https://lazyleads.example/api/ll-request", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body) }));
const good = (o = {}) => ({ name: "Sam Rivera", email: "Sam@Example.com", offer: "websites", ...o });

test("request: a valid request creates one code and emails it, with the right limit and label", async () => {
  setup();
  const r = await call(good()); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true });
  assert.equal(sent.length, 1); assert.equal(sent[0].u, "https://api.brevo.com/v3/smtp/email"); assert.equal(sent[0].o.headers["api-key"], "test-key");
  assert.equal(sent[0].body.to[0].email, "sam@example.com"); assert.equal(sent[0].body.sender.email, "hello@example.test");
  const code = sent[0].body.textContent.match(/LL-[A-Z0-9]{4}-[A-Z0-9]{4}/)[0]; assert.match(code, CODE_RE);
  assert.ok(sent[0].body.htmlContent.includes(code)); assert.ok(sent[0].body.textContent.includes("https://lazyleads.example/app/"));
  const list = await listCodes(); assert.equal(list.length, 1); assert.equal(list[0].code, code); assert.equal(list[0].limit, 5); assert.match(list[0].label, /Sam Rivera/);
  const a = await authorize(new Request("http://x", { headers: { "x-ll-code": code } })); assert.equal(a.ok, true);
});
test("request: same address again re-sends the same code (never a second one) and stops after the cap", async () => {
  setup(); await call(good());
  const code = sent[0].body.textContent.match(/LL-[A-Z0-9]{4}-[A-Z0-9]{4}/)[0];
  for (let i = 1; i < MAX_SENDS; i++) { assert.equal((await call(good({ email: "sam@example.com" }))).status, 200); }
  assert.equal(sent.length, MAX_SENDS); assert.ok(sent.every((s) => s.body.textContent.includes(code)));
  assert.equal((await call(good())).status, 200); assert.equal(sent.length, MAX_SENDS); // quiet no-op over the cap
  assert.equal((await listCodes()).length, 1);
});
test("request: revoked code is never re-sent; honeypot and bad input do nothing", async () => {
  setup(); await call(good());
  const { updateCode } = await import("../netlify/lib/access.mjs"); const code = (await listCodes())[0].code; await updateCode(code, { revoked: true });
  assert.equal((await call(good())).status, 200); assert.equal(sent.length, 1);
  assert.equal((await call(good({ email: "bot@example.com", "bot-field": "x" }))).status, 200); assert.equal(sent.length, 1);
  for (const bad of [{ email: "nope" }, { email: "a b@c.com" }, { name: "" }, { offer: "  " }, { email: "x@y" }, { email: "<script>@x.com" }]) assert.equal((await call(good(bad))).status, 400, JSON.stringify(bad));
  assert.equal((await listCodes()).length, 1);
});
test("request: fails closed without email settings; a failed send leaves no orphan code", async () => {
  setup(); delete process.env.BREVO_API_KEY;
  assert.equal((await call(good())).status, 503); assert.equal((await listCodes()).length, 0); assert.equal(sent.length, 0);
  setup(); failMail = true;
  assert.equal((await call(good())).status, 502); assert.equal((await listCodes()).length, 0);
  failMail = false; assert.equal((await call(good())).status, 200); assert.equal((await listCodes()).length, 1); // retry works
});
test("request: per-IP hourly limit and daily cap", async () => {
  setup(); const ip = { "x-nf-client-connection-ip": "203.0.113.9" };
  for (let i = 0; i < IP_PER_HOUR; i++) assert.equal((await call(good({ email: `u${i}@example.com` }), ip)).status, 200);
  assert.equal((await call(good({ email: "late@example.com" }), ip)).status, 429);
  setup(); process.env.AUTO_CODES_PER_DAY = "2";
  for (let i = 0; i < 2; i++) assert.equal((await call(good({ email: `d${i}@example.com` }))).status, 200);
  assert.equal((await call(good({ email: "d3@example.com" }))).status, 503); assert.equal((await listCodes()).length, 2);
});
test("request: only POST, same-origin, JSON; email is HTML-escaped", async () => {
  setup();
  assert.equal((await handler(new Request("https://lazyleads.example/api/ll-request", { method: "GET" }))).status, 405);
  assert.equal((await call(good(), { origin: "https://evil.example" })).status, 403);
  assert.equal((await call(good(), { origin: "https://lazyleads.example" })).status, 200);
  assert.equal((await handler(new Request("https://lazyleads.example/api/ll-request", { method: "POST", body: "not json" }))).status, 400);
  const e = codeEmail({ name: '<img src=x onerror=1> Bob', code: "LL-AAAA-BBBB", appUrl: "https://a.example/app/" });
  assert.ok(!e.html.includes("<img")); assert.ok(e.subject.length < 60);
});

test("code email: big one-tap button links to the app with the code filled in", () => {
  const e = codeEmail({ name: "Bob", code: "LL-AAAA-BBBB", appUrl: "https://a.example/app/" });
  assert.match(e.html, /href="https:\/\/a\.example\/app\/\?code=LL-AAAA-BBBB"/);
  assert.match(e.html, /Open LazyLeads/); assert.match(e.text, /\/app\/\?code=LL-AAAA-BBBB/);
});

test("request: two requests for the same new address at the same moment make one code and one email", async () => {
  setup(); const [a, b] = await Promise.all([call(good()), call(good({ name: "Sam R" }))]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal((await listCodes()).length, 1); assert.equal(sent.length, 1);
});

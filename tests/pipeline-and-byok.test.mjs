import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { STAGES, followUpDate, stageForStatus, statusForStage, createPipeline, memoryBackend, dueText } from "../public/js/pipeline-store.js";
import { PROVIDERS, keyStore, maskKey, validKey, buildRequest, parseResponse, friendlyError, ask, openerPrompt, cleanLine, draftOpener } from "../public/js/byok-ai.js";
import { signPartner, withPartner, isEmail } from "../netlify/lib/partner.mjs";
import { fullScanLink } from "../public/js/hindsited-bridge.js";
import { composeOutreach, proofFromAudit } from "../public/js/email-composer.js";
import { emptyProfile, ownerProfile } from "../public/js/profile.js";

const D = 86400000, T0 = Date.UTC(2026, 11, 2, 15, 0, 0);
const mk = (t = T0) => { let now = t; const p = createPipeline(memoryBackend(), { now: () => now }); return { p, at: (n) => { now = n; } }; };

// ---------------------------------------------------------------- follow-up date math
test("CASL: 2 emails max, follow-up 4 days after the first", () => {
  const f1 = followUpDate({ regionMode: "CA_CASL", sentCount: 1, lastSentAt: new Date(T0).toISOString() });
  assert.equal(f1.at.getTime(), T0 + 4 * D); assert.equal(f1.exhausted, false); assert.equal(f1.maxTouches, 2);
  const f2 = followUpDate({ regionMode: "CA_CASL", sentCount: 2, lastSentAt: new Date(T0).toISOString() });
  assert.equal(f2.at, null); assert.equal(f2.exhausted, true);
});
test("CAN-SPAM: 3 emails (gaps 3, 5) or 4 (3, 5, 7)", () => {
  const f = (n, usTouches) => followUpDate({ regionMode: "US_CANSPAM", usTouches, sentCount: n, lastSentAt: new Date(T0).toISOString() });
  assert.equal(f(1, 3).at.getTime(), T0 + 3 * D); assert.equal(f(2, 3).at.getTime(), T0 + 5 * D); assert.equal(f(3, 3).exhausted, true);
  assert.equal(f(3, 4).at.getTime(), T0 + 7 * D); assert.equal(f(4, 4).exhausted, true);
  assert.equal(f(1, 99).maxTouches, 3, "a bad touch count falls back to the default");
});
test("unknown region falls back to CASL; nothing sent yet means no date", () => {
  assert.equal(followUpDate({ regionMode: "XX", sentCount: 1, lastSentAt: new Date(T0).toISOString() }).maxTouches, 2);
  const none = followUpDate({ sentCount: 0 }); assert.equal(none.at, null); assert.equal(none.exhausted, false);
});

// ---------------------------------------------------------------- stages and transitions
test("stage order", () => assert.deepEqual(STAGES, ["Found", "Email 1 Sent", "Follow-Up Ready", "Replied", "Won/Closed"]));
test("found -> email sent -> follow-up ready (CASL)", async () => {
  const { p, at } = mk();
  const r0 = await p.upsertFound({ id: "n1", name: "Joe's Plumbing" }, { regionMode: "CA_CASL" });
  assert.equal(r0.stage, "Found");
  const s = await p.emailSent("n1", { at: T0 });
  assert.equal(s.ok, true); assert.equal(s.rec.stage, "Email 1 Sent"); assert.equal(s.rec.nextFollowUpAt, new Date(T0 + 4 * D).toISOString());
  assert.deepEqual(await p.refresh(T0 + 3 * D), []);
  assert.equal((await p.get("n1")).stage, "Email 1 Sent");
  assert.deepEqual(await p.refresh(T0 + 4 * D), ["n1"]);
  assert.equal((await p.get("n1")).stage, "Follow-Up Ready");
  const s2 = await p.emailSent("n1", { at: T0 + 5 * D });
  assert.equal(s2.rec.stage, "Email 1 Sent"); assert.equal(s2.rec.emails.length, 2);
  assert.equal(s2.rec.nextFollowUpAt, null); assert.equal(s2.rec.exhausted, true, "CASL cap reached");
  assert.deepEqual(await p.refresh(T0 + 99 * D), [], "an exhausted lead never becomes follow-up ready");
  assert.match(dueText(await p.get("n1")), /All emails sent/);
});
test("US mode follows its own cadence on the same pipeline", async () => {
  const { p } = mk();
  await p.upsertFound({ id: "u1", name: "Austin Tacos" }, { regionMode: "US_CANSPAM", usTouches: 4 });
  let r = (await p.emailSent("u1", { at: T0 })).rec; assert.equal(r.nextFollowUpAt, new Date(T0 + 3 * D).toISOString());
  r = (await p.emailSent("u1", { at: T0 + 3 * D })).rec; assert.equal(r.nextFollowUpAt, new Date(T0 + 8 * D).toISOString());
  r = (await p.emailSent("u1", { at: T0 + 8 * D })).rec; assert.equal(r.nextFollowUpAt, new Date(T0 + 15 * D).toISOString());
  r = (await p.emailSent("u1", { at: T0 + 15 * D })).rec; assert.equal(r.exhausted, true);
});
test("sending to a lead that wasn't added still creates it", async () => {
  const { p } = mk();
  const s = await p.emailSent("z9", { at: T0, regionMode: "CA_CASL", lead: { id: "z9", name: "Zed" } });
  assert.equal(s.rec.name, "Zed"); assert.equal(s.rec.stage, "Email 1 Sent");
});
test("a reply stops follow-ups and later emails don't pull it back", async () => {
  const { p } = mk();
  await p.upsertFound({ id: "a", name: "A" }); await p.emailSent("a", { at: T0 });
  const r = await p.replied("a", { at: T0 + D });
  assert.equal(r.stage, "Replied"); assert.equal(r.nextFollowUpAt, null);
  assert.deepEqual(await p.refresh(T0 + 30 * D), []);
  const s = await p.emailSent("a", { at: T0 + 2 * D });
  assert.equal(s.rec.stage, "Replied"); assert.equal(s.rec.nextFollowUpAt, null);
});
test("closing, outcomes, and unsubscribed leads can't be emailed or reopened", async () => {
  const { p } = mk();
  await p.upsertFound({ id: "w", name: "W" }); await p.emailSent("w", { at: T0 });
  assert.equal((await p.close("w", "won")).outcome, "won"); assert.equal((await p.get("w")).stage, "Won/Closed");
  await assert.rejects(() => p.close("w", "banana"), /Unknown outcome/);
  await p.upsertFound({ id: "x", name: "X" }); await p.close("x", "unsubscribed");
  const s = await p.emailSent("x", { at: T0 }); assert.equal(s.ok, false); assert.equal(s.blocked, "unsubscribed");
  await assert.rejects(() => p.move("x", "Found"), /unsubscribed/);
  assert.equal((await p.move("w", "Replied")).outcome, null, "reopening clears the outcome");
  await assert.rejects(() => p.move("w", "Nope"), /Unknown stage/);
  await assert.rejects(() => p.replied("ghost"), /isn't in the pipeline/);
});
test("moving back to Email 1 Sent recomputes the follow-up date", async () => {
  const { p } = mk();
  await p.upsertFound({ id: "m", name: "M" }); await p.emailSent("m", { at: T0 }); await p.refresh(T0 + 5 * D);
  const r = await p.move("m", "Email 1 Sent", { at: T0 + 6 * D });
  assert.equal(r.nextFollowUpAt, new Date(T0 + 4 * D).toISOString());
});
test("history records each stage change once; upsert keeps the stage", async () => {
  const { p } = mk();
  await p.upsertFound({ id: "h", name: "H" }); await p.emailSent("h", { at: T0 });
  await p.upsertFound({ id: "h", name: "H renamed" });
  const r = await p.get("h");
  assert.deepEqual(r.history.map((x) => x.stage), ["Found", "Email 1 Sent"]); assert.equal(r.stage, "Email 1 Sent"); assert.equal(r.name, "H renamed");
});
test("byStage, counts, notes, remove, clear", async () => {
  const { p } = mk();
  for (const id of ["a", "b", "c"]) await p.upsertFound({ id, name: id });
  await p.emailSent("b", { at: T0 }); await p.close("c", "won");
  const bs = await p.byStage();
  assert.deepEqual(Object.keys(bs), STAGES); assert.equal(bs["Found"].length, 1); assert.equal(bs["Won/Closed"][0].id, "c");
  assert.deepEqual(await p.counts(), { "Found": 1, "Email 1 Sent": 1, "Follow-Up Ready": 0, "Replied": 0, "Won/Closed": 1, total: 3, won: 1, closed: 1 });
  assert.equal((await p.setNote("a", "x".repeat(3000))).note.length, 2000);
  await p.remove("a"); assert.equal(await p.get("a"), null);
  await p.clear(); assert.equal((await p.all()).length, 0);
});
test("records are copies: changing a returned record doesn't change storage", async () => {
  const { p } = mk(); await p.upsertFound({ id: "k", name: "K" });
  const r = await p.get("k"); r.stage = "Replied"; assert.equal((await p.get("k")).stage, "Found");
});
test("dueText", () => {
  assert.equal(dueText({ stage: "Email 1 Sent", nextFollowUpAt: new Date(T0 + 2 * D).toISOString() }, T0), "Follow up in 2 days");
  assert.equal(dueText({ stage: "Email 1 Sent", nextFollowUpAt: new Date(T0 + D).toISOString() }, T0), "Follow up in 1 day");
  assert.equal(dueText({ stage: "Follow-Up Ready", nextFollowUpAt: new Date(T0 - 3 * D).toISOString(), stageAt: "" }, T0), "Follow-up ready, 3 days waiting");
  assert.equal(dueText({ stage: "Found" }), ""); assert.equal(dueText(null), "");
});
test("status mapping round-trips with the app's status list", () => {
  for (const s of ["New", "Emailed", "Replied", "Won", "Not interested", "Unsubscribed"]) { const m = stageForStatus(s); assert.equal(statusForStage(m.stage, m.outcome), s, s); }
  assert.deepEqual(stageForStatus("Meeting"), { stage: "Replied" }); assert.equal(stageForStatus("Called").stage, "Email 1 Sent"); assert.equal(stageForStatus("???"), null);
  assert.equal(statusForStage("Follow-Up Ready"), "Emailed");
});

// ---------------------------------------------------------------- BYOK AI
const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m }; };
// built at run time so no key-shaped string sits in the repo (Netlify secrets scanning fails the build on one)
const GKEY = ["AI", "za", "SyA1234567890abcdefghijklmnop"].join(""), QKEY = ["gsk", "_", "abcdefghijklmnopqrstuvwxyz123456"].join("");
test("keys: validated, stored per account and provider, in browser storage only", () => {
  const st = memStorage(), a = keyStore(st, "acct1"), b = keyStore(st, "acct2");
  assert.equal(a.set("gemini", "not a key"), false); assert.equal(a.set("gemini", GKEY), true); assert.equal(a.set("groq", GKEY), false);
  assert.equal(a.get("gemini"), GKEY); assert.equal(b.get("gemini"), "", "another account can't see it");
  assert.equal(a.set("nope", GKEY), false); assert.equal(a.get("nope"), "");
  a.set("groq", QKEY); assert.equal(a.pick("groq"), "groq"); assert.equal(a.pick("gemini"), "gemini"); a.clear("gemini"); assert.equal(a.pick("gemini"), "groq");
  a.clear("groq"); assert.equal(a.pick(), null);
  assert.equal(maskKey(GKEY).includes("1234567890abcdef"), false); assert.equal(maskKey("abc"), "••••");
  assert.equal(validKey("groq", QKEY), true); assert.equal(validKey("gemini", ""), false);
  const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("x"); } };
  const k = keyStore(broken, "a"); assert.equal(k.get("gemini"), ""); assert.equal(k.set("gemini", GKEY), false); k.clear("gemini");
});
test("requests go straight to Google / Groq with the key in a header, never in the URL", () => {
  const g = buildRequest("gemini", GKEY, { system: "S", prompt: "P" });
  assert.match(g.url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-[^/]+:generateContent$/);
  assert.equal(g.init.headers["x-goog-api-key"], GKEY); assert.ok(!g.url.includes(GKEY));
  const gb = JSON.parse(g.init.body); assert.equal(gb.systemInstruction.parts[0].text, "S"); assert.equal(gb.contents[0].parts[0].text, "P");
  const q = buildRequest("groq", QKEY, { prompt: "P", model: "custom-model" });
  assert.equal(q.url, "https://api.groq.com/openai/v1/chat/completions"); assert.equal(q.init.headers.authorization, "Bearer " + QKEY);
  const qb = JSON.parse(q.init.body); assert.equal(qb.model, "custom-model"); assert.deepEqual(qb.messages, [{ role: "user", content: "P" }]);
  assert.throws(() => buildRequest("x", "k", {}), /Unknown/);
  assert.ok(Object.values(PROVIDERS).every((p) => /^https:\/\//.test(p.url("m"))));
});
test("responses are parsed for both providers, and bad shapes give empty text", () => {
  assert.equal(parseResponse("gemini", { candidates: [{ content: { parts: [{ text: "Hello " }, { text: "there" }] } }] }), "Hello there");
  assert.equal(parseResponse("groq", { choices: [{ message: { content: " Hi " } }] }), "Hi");
  for (const bad of [null, {}, { candidates: [] }, { choices: [] }, { choices: [{}] }]) { assert.equal(parseResponse("gemini", bad), ""); assert.equal(parseResponse("groq", bad), ""); }
});
const resp = (status, body) => ({ ok: status < 300, status, json: async () => body });
test("ask: success, no key, bad key shape, provider errors, network failure", async () => {
  let seen; const f = async (u, i) => { seen = { u, i }; return resp(200, { choices: [{ message: { content: "Nice site." } }] }); };
  assert.deepEqual(await ask({ provider: "groq", key: QKEY, prompt: "p", fetcher: f }), { ok: true, text: "Nice site." });
  assert.equal(seen.i.headers.authorization, "Bearer " + QKEY);
  assert.match((await ask({ provider: "groq", key: "", prompt: "p", fetcher: f })).error, /Add your Groq key/);
  assert.match((await ask({ provider: "zzz", key: "x", fetcher: f })).error, /Pick Gemini or Groq/);
  for (const [s, re] of [[401, /didn't accept the key/], [403, /didn't accept the key/], [429, /free limit/], [500, /trouble/], [400, /refused/], [418, /couldn't answer \(418\)/]]) {
    const r = await ask({ provider: "gemini", key: GKEY, prompt: "p", fetcher: async () => resp(s, {}) }); assert.equal(r.ok, false); assert.equal(r.status, s); assert.match(r.error, re);
    assert.ok(!r.error.includes(GKEY), "errors never repeat the key");
  }
  assert.match((await ask({ provider: "groq", key: QKEY, prompt: "p", fetcher: async () => { throw new Error("offline"); } })).error, /Couldn't reach/);
  assert.match((await ask({ provider: "groq", key: QKEY, prompt: "p", fetcher: async () => resp(200, { choices: [] }) })).error, /nothing usable/);
  assert.equal(friendlyError(500, "zzz").includes("AI service"), true);
});
test("opener prompt carries only public facts and forbids inventing", () => {
  const { system, prompt } = openerPrompt({ lead: { name: "Joe's Plumbing", catLabel: "Plumber", city: "Guelph", province: "ON", website: "https://joes.ca", email: "secret@joes.ca", phone: "519" }, hook: "your phone number can't be tapped on mobile", profile: { name: "Michael", business: "TLCC" } });
  assert.match(prompt, /Joe's Plumbing/); assert.match(prompt, /Guelph, ON/); assert.match(prompt, /can't be tapped/);
  assert.ok(!/secret@joes\.ca|519/.test(prompt), "no contact details are sent to the AI");
  assert.match(system, /Never invent/); assert.match(system, /sentence only/);
  assert.match(openerPrompt({}).prompt, /\(none\)/);
});
test("cleanLine turns model output into one safe plain sentence", () => {
  assert.equal(cleanLine('"I noticed your site doesn\'t show a phone number on mobile."'), "I noticed your site doesn't show a phone number on mobile.");
  assert.equal(cleanLine("Hi Joe, I came across your plumbing site while searching Guelph. Want a quote? Call now!"), "I came across your plumbing site while searching Guelph.");
  assert.equal(cleanLine("**Great** site, see https://evil.example/x for <b>more</b> details today."), "Great site, see for more details today.");
  assert.equal(cleanLine("Your gallery loads slowly on phones!"), "Your gallery loads slowly on phones.");
  assert.equal(cleanLine("ok"), ""); assert.equal(cleanLine(""), ""); assert.equal(cleanLine(null), "");
  const long = cleanLine("Your site " + "has a very long description and ".repeat(30) + "ends here."); assert.ok(long.length <= 241 && long.endsWith("."));
  assert.ok(!/<|>|https?:/.test(cleanLine("<script>alert(1)</script> Nice work on the kitchen renovation page.")));
});
test("draftOpener end to end with a fake provider", async () => {
  const f = async () => resp(200, { candidates: [{ content: { parts: [{ text: '"I saw your kitchen photos and loved the cabinets."' }] } }] });
  const r = await draftOpener({ provider: "gemini", key: GKEY, lead: { name: "Cabinet Co" }, fetcher: f });
  assert.deepEqual(r, { ok: true, line: "I saw your kitchen photos and loved the cabinets." });
  const junk = await draftOpener({ provider: "gemini", key: GKEY, lead: {}, fetcher: async () => resp(200, { candidates: [{ content: { parts: [{ text: "ok" }] } }] }) });
  assert.equal(junk.ok, false); assert.match(junk.error, /wasn't usable/);
  assert.equal((await draftOpener({ provider: "gemini", key: "", lead: {} })).ok, false);
});
test("the AI module can't reach the server or other sites", () => {
  const src = fs.readFileSync(new URL("../public/js/byok-ai.js", import.meta.url), "utf8");
  const urls = [...src.matchAll(/https:\/\/[a-z.]+/g)].map((m) => m[0]).filter((u) => !/aistudio|console\.groq/.test(u));
  assert.deepEqual([...new Set(urls)].sort(), ["https://api.groq.com", "https://generativelanguage.googleapis.com"]);
  assert.ok(!/\/api\/ll-/.test(src));
});

// ---------------------------------------------------------------- Hot Lead link (LazyLeads side)
const SEC = "test-secret-test-secret-12345";
test("partner link: signs a code for the one website, keeps the rest of the link", () => {
  const base = "https://hindsited.com/?scan=" + encodeURIComponent("https://www.joes.ca/");
  const out = withPartner(base, { to: "Me@Example.com", biz: "Joe's", secret: SEC, now: T0 });
  const u = new URL(out); assert.equal(u.searchParams.get("scan"), "https://www.joes.ca/");
  const [v, body] = u.searchParams.get("lp").split("."); assert.equal(v, "v1");
  const p = JSON.parse(Buffer.from(body, "base64url").toString()); assert.deepEqual(p, { to: "me@example.com", biz: "Joe's", h: "joes.ca", t: T0 });
});
test("partner link: no secret / bad email / bad link = link unchanged", () => {
  const base = "https://hindsited.com/?scan=" + encodeURIComponent("https://joes.ca/");
  assert.equal(withPartner(base, { to: "me@example.com", secret: "" }), base);
  assert.equal(withPartner(base, { to: "nope", secret: SEC }), base);
  assert.equal(withPartner("not a url", { to: "me@example.com", secret: SEC }), "not a url");
  assert.equal(withPartner("https://hindsited.com/", { to: "me@example.com", secret: SEC }), "https://hindsited.com/");
  assert.equal(signPartner({ to: "me@example.com", host: "a.com" }, "short"), "");
  assert.equal(isEmail("a@b.co"), true); assert.equal(isEmail("a b@c.com"), false);
});
test("partner link matches what HindSited accepts (when the HindSited checkout is next to this one)", async (t) => {
  const path = new URL("../../hindsited/netlify/lib/report-view-webhook.mjs", import.meta.url);
  if (!fs.existsSync(path)) return t.skip("HindSited repo not alongside");
  process.env.HS_LOCAL_BLOBS = "1"; globalThis.Netlify = { env: { get: (k) => process.env[k] } };
  const W = await import(path.href);
  const lp = new URL(withPartner("https://hindsited.com/?scan=" + encodeURIComponent("https://www.joes.ca/"), { to: "me@example.com", biz: "Joe's", secret: SEC, now: T0 })).searchParams.get("lp");
  assert.deepEqual(W.verifyPartner(lp, { host: "joes.ca", now: T0 + 1000, secret: SEC }), { to: "me@example.com", biz: "Joe's", host: "joes.ca" });
  assert.equal(W.verifyPartner(lp, { host: "other.ca", now: T0 + 1000, secret: SEC }), null);
});
test("partner link: a free-plan sender is marked inside the signed code, a paid sender is not", async (t) => {
  const base = "https://hindsited.com/?scan=" + encodeURIComponent("https://www.joes.ca/");
  const body = (o) => JSON.parse(Buffer.from(new URL(withPartner(base, { to: "me@example.com", biz: "Joe's", secret: SEC, now: T0, ...o })).searchParams.get("lp").split(".")[1], "base64url").toString());
  assert.deepEqual(body({ free: true }), { to: "me@example.com", biz: "Joe's", h: "joes.ca", t: T0, f: 1 });
  assert.deepEqual(body({ free: false }), { to: "me@example.com", biz: "Joe's", h: "joes.ca", t: T0 });
  assert.deepEqual(body({}), { to: "me@example.com", biz: "Joe's", h: "joes.ca", t: T0 });
  const path = new URL("../../hindsited/netlify/lib/report-view-webhook.mjs", import.meta.url);
  if (!fs.existsSync(path)) return t.skip("HindSited repo not alongside");
  process.env.HS_LOCAL_BLOBS = "1"; globalThis.Netlify = { env: { get: (k) => process.env[k] } };
  const W = await import(path.href), lpOf = (o) => new URL(withPartner(base, { to: "me@example.com", biz: "Joe's", secret: SEC, now: T0, ...o })).searchParams.get("lp");
  assert.deepEqual(W.verifyPartner(lpOf({ free: true }), { host: "joes.ca", now: T0 + 1000, secret: SEC }), { to: "me@example.com", biz: "Joe's", host: "joes.ca", free: true });
  assert.deepEqual(W.verifyPartner(lpOf({}), { host: "joes.ca", now: T0 + 1000, secret: SEC }), { to: "me@example.com", biz: "Joe's", host: "joes.ca" });
  // the mark is covered by the signature: removing it from a free code makes the code invalid, so nobody can strip or add it
  const [v, b, sig] = lpOf({ free: true }).split("."), swapped = Buffer.from(JSON.stringify({ to: "me@example.com", biz: "Joe's", h: "joes.ca", t: T0 })).toString("base64url");
  assert.equal(W.verifyPartner(`${v}.${swapped}.${sig}`, { host: "joes.ca", now: T0 + 1000, secret: SEC }), null);
});
test("fullScanLink can strip the code when the alert is switched off", () => {
  const a = { fullScanUrl: "https://hindsited.com/?scan=https%3A%2F%2Fjoes.ca%2F&lp=v1.abc.def" };
  assert.match(fullScanLink(a), /lp=v1\.abc\.def/); assert.ok(!/lp=/.test(fullScanLink(a, { partner: false })));
  assert.match(fullScanLink(a, { partner: false }), /scan=https%3A%2F%2Fjoes\.ca%2F/);
  assert.equal(fullScanLink({ fullScanUrl: "https://evil.example/?lp=1" }), "");
});
test("the email's report link carries the Hot Lead code only while the setting is on", () => {
  const audit = { reachable: true, fullScanUrl: "https://hindsited.com/?scan=https%3A%2F%2Fjoes.ca%2F&lp=v1.abc.def", topIssues: [{ rule: "no_phone_tap", category: "customers", severity: "high", plainEnglish: "Phone can't be tapped", emailHook: "your phone number can't be tapped on mobile, so visitors can't call" }] };
  assert.match(proofFromAudit(audit).link, /lp=/); assert.ok(!/lp=/.test(proofFromAudit(audit, { partner: false }).link));
  assert.equal(emptyProfile().notifyOpen, true); assert.equal(ownerProfile().notifyOpen, true);
});

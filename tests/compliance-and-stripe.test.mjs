// CASL vs CAN-SPAM rules (compliance.js) and CAD/USD Stripe handling (lib/stripe.mjs, ll-session, ll-stripe).
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { MODES, senderCountry, recipientCountry, effectiveMode, policyFor, gapAfter, nextEmailAt, subjectProblems, requiredFooter, footerNotices, footerProblems, discoveryFor, CONTACT_PATHS_BASIC, CONTACT_PATHS_EXTENDED, assessFor, suggestMode, optOutDeadline } from "../public/js/compliance.js";
import { consentRecord, unsubscribeRecord, CONSENT_HEAD, consentRow } from "../public/js/casl.js";
import { ownerProfile } from "../public/js/profile.js";
import sessionHandler from "../netlify/functions/ll-session.mjs";
import stripeHandler from "../netlify/functions/ll-stripe.mjs";
import { __setStore, createCode } from "../netlify/lib/access.mjs";
import { tierFromSession, currencyOf } from "../netlify/lib/stripe.mjs";

const NOW = new Date("2026-12-02T15:00:00Z");
const CA_ME = { ...ownerProfile(), address: "1 Example St, Guelph, ON N1H 1A1", attested: true };
const US_ME = { ...CA_ME, address: "10 Main St, Austin, TX 78701", senderCountry: "us", regionMode: "US_CANSPAM" };
const CA_LEAD = { id: "a", name: "Joe's Plumbing", website: "https://joes.ca/", country: "ca" };
const US_LEAD = { id: "b", name: "Sam's HVAC", website: "https://sams.com/", country: "us" };
const enrichFor = (host) => ({ status: "ok", kind: "site", site: `https://${host}/`, finalUrl: `https://${host}/`, emails: [{ email: `info@${host}`, domain: host, ownDomain: true, page: "/contact", role: "generic" }], signals: null });

// ---------------------------------------------------------------- which law applies
test("sender in Canada: CASL always applies, even to U.S. businesses", () => {
  assert.equal(effectiveMode({ profile: CA_ME, lead: CA_LEAD }).mode, "CA_CASL");
  const e = effectiveMode({ profile: { ...CA_ME, regionMode: "US_CANSPAM" }, lead: US_LEAD });
  assert.equal(e.mode, "CA_CASL"); assert.match(e.law, /CASL/); assert.match(e.law, /CAN-SPAM/);
});
test("sender in the U.S.: CAN-SPAM for U.S. businesses, CASL for Canadian ones", () => {
  assert.equal(effectiveMode({ profile: US_ME, lead: US_LEAD }).mode, "US_CANSPAM");
  assert.equal(effectiveMode({ profile: US_ME, lead: CA_LEAD }).mode, "CA_CASL");
  assert.equal(effectiveMode({ profile: { ...US_ME, regionMode: "CA_CASL" }, lead: US_LEAD }).mode, "CA_CASL"); // user chose the stricter rules
});
test("sender country: explicit choice wins, then the mailing address, else Canada", () => {
  assert.equal(senderCountry({ senderCountry: "us", address: "1 X St, Guelph ON N1H 1A1" }), "us");
  assert.equal(senderCountry({ address: "10 Main St, Austin, TX 78701" }), "us");
  assert.equal(senderCountry({ address: "1 Example St, Guelph, ON N1H 1A1" }), "ca");
  assert.equal(senderCountry({}), "ca"); assert.equal(senderCountry(null), "ca");
  assert.equal(recipientCountry({ country: "US" }), "us"); assert.equal(recipientCountry({}), "ca");
});

// ---------------------------------------------------------------- cadence caps
test("CASL: 2 emails, one 4-day gap, then stop", () => {
  const p = policyFor("CA_CASL", CA_ME);
  assert.equal(p.maxTouches, 2); assert.equal(gapAfter(p, 0), 0); assert.equal(gapAfter(p, 1), 4); assert.equal(gapAfter(p, 2), null);
});
test("CAN-SPAM: 3 emails by default (gaps 3, 5 days), 4 when chosen (3, 5, 7), junk choices fall back to 3", () => {
  const p3 = policyFor("US_CANSPAM", US_ME), p4 = policyFor("US_CANSPAM", { ...US_ME, usTouches: 4 });
  assert.deepEqual([p3.maxTouches, p3.gapsDays], [3, [3, 5]]);
  assert.deepEqual([p4.maxTouches, p4.gapsDays], [4, [3, 5, 7]]);
  assert.equal(gapAfter(p4, 1), 3); assert.equal(gapAfter(p4, 2), 5); assert.equal(gapAfter(p4, 3), 7); assert.equal(gapAfter(p4, 4), null);
  assert.equal(policyFor("US_CANSPAM", { ...US_ME, usTouches: 9 }).maxTouches, 3);
  assert.equal(policyFor("nonsense", US_ME).maxTouches, 2);
});
test("nextEmailAt: due now for a new lead, dated after an email, null when the sequence is done", () => {
  const p = policyFor("US_CANSPAM", US_ME);
  assert.ok(nextEmailAt(p, {}) <= NOW);
  assert.equal(nextEmailAt(p, { emailCount: 1, emailedAt: "2026-12-01T00:00:00Z" }).toISOString(), "2026-12-04T00:00:00.000Z");
  assert.equal(nextEmailAt(p, { emailCount: 2, emailedAt: "2026-12-01T00:00:00Z" }).toISOString(), "2026-12-06T00:00:00.000Z");
  assert.equal(nextEmailAt(p, { emailCount: 3, emailedAt: "2026-12-01T00:00:00Z" }), null);
});
test("assessFor enforces the cap and the wait for each law", () => {
  const base = (profile, lead, meta) => assessFor({ lead, enrich: enrichFor(new URL(lead.website).hostname), email: `info@${new URL(lead.website).hostname}`, profile, meta, suppression: [], now: NOW });
  // CASL: third email blocked
  assert.ok(base(CA_ME, CA_LEAD, { emailCount: 2, emailedAt: "2026-11-01T00:00:00Z" }).blockers.some((b) => b.id === "touches"));
  // CASL: follow-up 1 day later blocked, 5 days later fine
  assert.ok(base(CA_ME, CA_LEAD, { emailCount: 1, emailedAt: "2026-12-01T15:00:00Z", status: "Emailed" }).blockers.some((b) => b.id === "wait"));
  assert.ok(!base(CA_ME, CA_LEAD, { emailCount: 1, emailedAt: "2026-11-27T15:00:00Z", status: "Emailed" }).blockers.some((b) => b.id === "wait" || b.id === "touches"));
  // CAN-SPAM: 3rd email allowed after 5 days, 4th blocked (default 3)
  assert.ok(!base(US_ME, US_LEAD, { emailCount: 2, emailedAt: "2026-11-27T15:00:00Z", status: "Emailed" }).blockers.some((b) => b.id === "touches" || b.id === "wait"));
  assert.ok(base(US_ME, US_LEAD, { emailCount: 3, emailedAt: "2026-11-01T00:00:00Z", status: "Emailed" }).blockers.some((b) => b.id === "touches"));
  assert.ok(base(US_ME, US_LEAD, { emailCount: 2, emailedAt: "2026-12-01T15:00:00Z", status: "Emailed" }).blockers.some((b) => b.id === "wait"));
});
test("suppression and 'no unsolicited' signals block under both laws", () => {
  for (const [p, l] of [[CA_ME, CA_LEAD], [US_ME, US_LEAD]]) {
    const host = new URL(l.website).hostname, em = `info@${host}`;
    const a = assessFor({ lead: l, enrich: enrichFor(host), email: em, profile: p, suppression: [em], now: NOW });
    assert.ok(a.blockers.some((b) => b.id === "suppressed"));
    const e = { ...enrichFor(host), signals: { noSolicit: true } };
    assert.ok(assessFor({ lead: l, enrich: e, email: em, profile: p, suppression: [], now: NOW }).blockers.some((b) => b.id === "nosolicit"));
  }
});
test("CASL notes role relevance on a person-style work address but never blocks it; CAN-SPAM adds nothing", () => {
  const en = { ...enrichFor("joes.ca"), emails: [{ email: "joe@joes.ca", domain: "joes.ca", ownDomain: true, page: "/about", role: "personal" }] };
  const ca = assessFor({ lead: CA_LEAD, enrich: en, email: "joe@joes.ca", profile: CA_ME, suppression: [], now: NOW });
  assert.ok(!ca.blockers.some((b) => b.id === "role") && ca.warnings.some((b) => b.id === "role") && ca.allowed);
  assert.ok(!assessFor({ lead: CA_LEAD, enrich: en, email: "joe@joes.ca", profile: CA_ME, meta: { roleOk: { "joe@joes.ca": true } }, suppression: [], now: NOW }).warnings.some((b) => b.id === "role"));
  const en2 = { ...enrichFor("sams.com"), emails: [{ email: "sam@sams.com", domain: "sams.com", ownDomain: true, page: "/about", role: "personal" }] };
  assert.ok(!assessFor({ lead: US_LEAD, enrich: en2, email: "sam@sams.com", profile: US_ME, suppression: [], now: NOW }).blockers.some((b) => b.id === "role"));
});

// ---------------------------------------------------------------- subject + footer
test("subject lines: fake threads and billing/prize wording are blocked, shouting is a warning", () => {
  assert.ok(subjectProblems("").some((p) => p.id === "subject-empty" && p.level === "block"));
  assert.ok(subjectProblems("Re: your order").some((p) => p.id === "subject-fake-thread"));
  assert.ok(subjectProblems("Fwd: hello").some((p) => p.id === "subject-fake-thread"));
  assert.ok(subjectProblems("Invoice attached").some((p) => p.id === "subject-deceptive"));
  assert.ok(subjectProblems("You have won a refund").some((p) => p.id === "subject-deceptive"));
  assert.ok(subjectProblems("LIMITED TIME OFFER INSIDE").some((p) => p.level === "warn"));
  assert.deepEqual(subjectProblems("Something I noticed on joes.ca"), []);
});
test("footer: sender, address and opt-out always; 'commercial message' line for U.S. recipients", () => {
  const f = requiredFooter(CA_ME).join("\n");
  assert.ok(f.includes(CA_ME.address)); assert.match(f, /unsubscribe/i); assert.ok(!/commercial message/.test(f));
  assert.match(requiredFooter(US_ME, "US_CANSPAM").join("\n"), /commercial message/);
  assert.equal(footerNotices({ profile: US_ME, lead: CA_LEAD }).length, 0);
  assert.match(footerNotices({ profile: CA_ME, lead: US_LEAD })[0], /commercial message from/);
  const good = `Hi\n\n${CA_ME.name}, ${CA_ME.business}\n${CA_ME.address}\nReply "no thanks" or email ${CA_ME.email} with Unsubscribe.`;
  assert.deepEqual(footerProblems(good, CA_ME, { lead: CA_LEAD }), []);
  assert.deepEqual(footerProblems(good, CA_ME, { lead: US_LEAD }).map((p) => p.id), ["footer-ad"]);
  assert.deepEqual(footerProblems(good + "\nThis is a commercial message.", CA_ME, { lead: US_LEAD }), []);
  assert.deepEqual(footerProblems("Hi there, buy now.", CA_ME, { lead: CA_LEAD }).map((p) => p.id).sort(), ["footer-address", "footer-optout", "footer-sender"].sort());
});
test("assessFor folds subject and footer problems into the verdict", () => {
  const host = "sams.com", ctx = { lead: US_LEAD, enrich: enrichFor(host), email: `info@${host}`, profile: US_ME, suppression: [], now: NOW };
  assert.equal(assessFor({ ...ctx, subject: "Re: invoice", text: "hi" }).allowed, false);
  const text = `Hello\n${US_ME.name}, ${US_ME.business}\n${US_ME.address}\nReply "unsubscribe" to opt out.\nThis is a commercial message from ${US_ME.business}.`;
  const ok = assessFor({ ...ctx, subject: "Something I noticed on sams.com", text });
  assert.equal(ok.allowed, true); assert.equal(ok.mode, "US_CANSPAM"); assert.equal(ok.law, "CAN-SPAM");
});

// ---------------------------------------------------------------- discovery, suggestions, logs
test("U.S. mode searches more pages for a contact (leadership, press, newsroom)", () => {
  assert.equal(discoveryFor("CA_CASL"), "basic"); assert.equal(discoveryFor("US_CANSPAM"), "extended");
  for (const p of ["leadership", "press", "newsroom"]) { assert.ok(CONTACT_PATHS_EXTENDED.includes(p)); assert.ok(!CONTACT_PATHS_BASIC.includes(p)); }
  assert.ok(CONTACT_PATHS_BASIC.every((p) => CONTACT_PATHS_EXTENDED.includes(p)));
});
test("suggestMode only offers a switch that would change the rules", () => {
  assert.equal(suggestMode({ country: "us" }, US_ME), null);                    // U.S. sender already on CAN-SPAM
  assert.equal(suggestMode({ country: "us" }, { ...US_ME, regionMode: "CA_CASL" }).to, "US_CANSPAM");
  assert.equal(suggestMode({ country: "us" }, CA_ME).to, null);                 // Canadian sender: note only, no switch
  assert.match(suggestMode({ country: "us" }, CA_ME).text, /CASL/);
  assert.equal(suggestMode({ country: "ca" }, CA_ME), null);
});
test("consent and opt-out logs carry the law, country and the 10-business-day deadline", () => {
  assert.equal(CONSENT_HEAD.length, 12); assert.ok(CONSENT_HEAD.includes("Law") && CONSENT_HEAD.includes("Country"));
  const host = "sams.com", a = assessFor({ lead: US_LEAD, enrich: enrichFor(host), email: `info@${host}`, profile: US_ME, suppression: [], now: NOW });
  const rec = consentRecord({ lead: US_LEAD, enrich: enrichFor(host), email: `info@${host}`, assessment: a, subject: "Hi", profile: US_ME, now: NOW });
  assert.equal(rec.law, "CAN-SPAM"); assert.equal(rec.country, "US");
  assert.equal(consentRow(rec).length, CONSENT_HEAD.length);
  const un = unsubscribeRecord({ lead: US_LEAD, email: `info@${host}`, now: NOW, law: "CAN-SPAM", honourBy: optOutDeadline(NOW).toISOString().slice(0, 10) });
  assert.equal(un.law, "CAN-SPAM"); assert.equal(un.honourBy, "2026-12-16");        // Wed Dec 2 + 10 business days
  assert.equal(optOutDeadline(new Date("2026-12-04T10:00:00Z")).toISOString().slice(0, 10), "2026-12-18"); // Fri + 10 business days
});

// ---------------------------------------------------------------- Stripe: CAD and USD
class FakeStore { constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v ? JSON.parse(v) : null; }
  async setJSON(k, v) { this.m.set(k, JSON.stringify(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { blobs: [...this.m.keys()].map((key) => ({ key })) }; } }
const SECRET = "whsec_test_secret_value";
const sign = (raw, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${crypto.createHmac("sha256", SECRET).update(`${t}.${raw}`).digest("hex")}`;
const hook = (evt) => { const raw = JSON.stringify(evt); return stripeHandler(new Request("http://x/api/ll-stripe", { method: "POST", headers: { "stripe-signature": sign(raw) }, body: raw })); };
const paid = (code, extra = {}) => ({ type: "checkout.session.completed", data: { object: { payment_status: "paid", client_reference_id: code, customer: "cus_1", subscription: "sub_1", ...extra } } });
const session = async (code) => (await sessionHandler(new Request("http://x/api/ll-session", { method: "POST", headers: { "content-type": "application/json", "x-ll-code": code }, body: "{}" }))).json();

test("tier and currency are read from a Stripe session in CAD or USD; other currencies are refused", () => {
  assert.equal(tierFromSession({ metadata: { tier: "pro" }, currency: "usd" }), "pro");
  assert.equal(tierFromSession({ currency: "cad", amount_total: 1900 }), "starter");
  assert.equal(tierFromSession({ currency: "usd", amount_total: 3900 }), "pro");
  assert.equal(tierFromSession({ currency: "eur", amount_total: 1900 }), null);
  assert.equal(tierFromSession({ currency: "usd", amount_total: 1234 }), null);
  assert.equal(currencyOf({ currency: "USD" }), "usd"); assert.equal(currencyOf({ currency: "gbp" }), null); assert.equal(currencyOf({}), null);
});
test("USD payment upgrades the code, records USD and sets the scan quota; CAD does the same in CAD", async () => {
  __setStore(new FakeStore()); process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  const us = (await createCode({ tier: "free", limit: 5 })).code, ca = (await createCode({ tier: "free", limit: 5 })).code;
  const r1 = await (await hook(paid(us, { currency: "usd", amount_total: 3900, metadata: { tier: "pro" } }))).json();
  assert.deepEqual([r1.tier, r1.currency], ["pro", "usd"]);
  const s1 = await session(us); assert.equal(s1.tier, "pro"); assert.equal(s1.quota.limit, 150); assert.equal(s1.currency, "usd");
  const r2 = await (await hook(paid(ca, { currency: "cad", amount_total: 1900, metadata: {} }))).json();
  assert.deepEqual([r2.tier, r2.currency], ["starter", "cad"]);
  const s2 = await session(ca); assert.equal(s2.quota.limit, 50); assert.equal(s2.currency, "cad");
});
test("unsupported currency changes nothing; a missing currency is treated as CAD (older payments)", async () => {
  __setStore(new FakeStore()); process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  const c = (await createCode({ tier: "free" })).code;
  assert.equal((await (await hook(paid(c, { currency: "eur", amount_total: 1900 }))).json()).ignored, "unknown plan");
  assert.equal((await session(c)).tier, "free");
  const r = await (await hook(paid(c, { amount_total: 1900, metadata: { tier: "starter" } }))).json();
  assert.equal(r.currency, "cad");
});
test("a plan switch from CAD to USD updates the stored currency", async () => {
  __setStore(new FakeStore()); process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  const c = (await createCode({ tier: "free" })).code;
  await hook(paid(c, { currency: "cad", amount_total: 1900 }));
  await hook(paid(c, { currency: "usd", amount_total: 1900 }));
  assert.equal((await session(c)).currency, "usd");
});
test("session offers CAD links (new and legacy env names) and USD links, only if they are real Stripe URLs", async () => {
  __setStore(new FakeStore()); const c = (await createCode({ tier: "free" })).code;
  const keys = ["STRIPE_LINK_STARTER", "STRIPE_LINK_PRO", "STRIPE_LINK_STARTER_CA", "STRIPE_LINK_PRO_CA", "STRIPE_LINK_STARTER_US", "STRIPE_LINK_PRO_US"];
  keys.forEach((k) => delete process.env[k]);
  process.env.STRIPE_LINK_STARTER = "https://buy.stripe.com/test_legacy";           // old name still works for CAD
  process.env.STRIPE_LINK_STARTER_US = "https://buy.stripe.com/test_us_starter";
  process.env.STRIPE_LINK_PRO_US = "https://evil.example.com/x";                    // rejected
  let j = await session(c);
  assert.equal(j.plans.starter.url, "https://buy.stripe.com/test_legacy"); assert.equal(j.plans.starter.currency, "CAD");
  assert.deepEqual(Object.keys(j.plansUSD), ["starter"]); assert.equal(j.plansUSD.starter.currency, "USD"); assert.equal(j.plansUSD.starter.scans, 50);
  process.env.STRIPE_LINK_STARTER_CA = "https://buy.stripe.com/test_ca_starter";    // new name wins over the legacy one
  j = await session(c); assert.equal(j.plans.starter.url, "https://buy.stripe.com/test_ca_starter");
  keys.forEach((k) => delete process.env[k]);
});

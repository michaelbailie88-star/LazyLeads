// Proof-first outreach (email-composer.js) and CRM CSV exports (crm-export.js).
import test from "node:test";
import assert from "node:assert/strict";
import { pickTopIssue, proofFromAudit, composeLinks, composeOutreach, shortenBody, gmailUrl, outlookUrl, LINK_BUDGET, OPTIONAL_SECTIONS } from "../public/js/email-composer.js";
import { cell, toCsv, splitName, exportCsv, PRESETS } from "../public/js/crm-export.js";
import { ownerProfile, emptyProfile } from "../public/js/profile.js";
import { scoreLead } from "../public/js/score.js";

const NOW = new Date("2026-12-02T15:00:00Z");
const OWNER = { ...ownerProfile(), address: "1 Example St, Guelph, ON N1H 1A1", attested: true };
const ISSUES = [
  { rule: "no_dmarc", category: "email", severity: "medium", plainEnglish: "Your email domain has no DMARC protection", emailHook: "Your email domain (joes.ca) has no DMARC record, which makes it easier for someone to send email that pretends to come from you." },
  { rule: "old_copyright", category: "mistakes", severity: "medium", plainEnglish: "Your footer says the site is out of date", emailHook: "The footer on joes.ca still says © 2019, which can make visitors wonder if the business is still active." },
  { rule: "placeholder_contact", category: "mistakes", severity: "high", plainEnglish: "A fake phone number or email is on your site", emailHook: "Your homepage shows '123-456-7890' as contact info, which looks like template placeholder text, so anyone who tries it can't reach you." },
  { rule: "no_https", category: "trust", severity: "high", plainEnglish: "Your site isn't secure", emailHook: "joes.ca loads without a secure connection, so phones and browsers label it \"Not secure\" before visitors see anything." },
];
const AUDIT = { reachable: true, topIssues: ISSUES, mobileSpeedScore: 38, issueCount: 5, checkedAt: "2026-12-02T13:00:00.000Z", fullScanUrl: "https://hindsited.com/?scan=https%3A%2F%2Fjoes.ca%2F" };
const LEAD = { id: "n42", name: "Joe's Plumbing", catId: "plumber", catLabel: "Plumbers", city: "Guelph", province: "ON", website: "https://joes.ca/", phone: "+1 (519) 822-4410", street: "12 Main St", postcode: "N1H 1A1" };
const ENRICH = { status: "ok", kind: "site", site: "https://joes.ca/", finalUrl: "https://joes.ca/", emails: [{ email: "info@joes.ca", domain: "joes.ca", ownDomain: true, page: "/contact" }], phones: [], socials: {}, people: [{ name: "Joe Van Der Berg", confidence: "high" }], signals: null };
const scored = () => scoreLead(LEAD, ENRICH, { now: NOW });

// ---------------------------------------------------------------- picking the proof
test("pickTopIssue: high before medium, customer-visible before Google before email DNS", () => {
  assert.equal(pickTopIssue(ISSUES).rule, "placeholder_contact");
});
test("pickTopIssue: ranking details", () => {
  // both high: 'mistakes' (customer-visible) outranks 'trust'
  const a = pickTopIssue([ISSUES[3], ISSUES[2]]);
  assert.equal(a.rule, "placeholder_contact");
  // email DNS is never the website hook unless asked for (the IT/security pitch in Prompt 4)
  assert.equal(pickTopIssue([ISSUES[0]]), null);
  assert.equal(pickTopIssue([ISSUES[0]], { allowEmailDns: true }).rule, "no_dmarc");
  // transient "site didn't load" and hook-less issues are never used
  assert.equal(pickTopIssue([{ rule: "site_down", category: "broken", severity: "high", emailHook: "When I tried to open joes.ca, it didn't load." }, { rule: "x", severity: "high", emailHook: "" }]), null);
  assert.equal(pickTopIssue(undefined), null);
});
test("proofFromAudit: hook + HindSited link; nothing for unreachable sites or foreign links", () => {
  const p = proofFromAudit(AUDIT);
  assert.equal(p.rule, "placeholder_contact");
  assert.equal(p.link, AUDIT.fullScanUrl);
  assert.equal(proofFromAudit({ ...AUDIT, reachable: false }), null);
  assert.equal(proofFromAudit(null), null);
  assert.equal(proofFromAudit({ ...AUDIT, fullScanUrl: "https://evil.example/x" }).link, "");
});

// ---------------------------------------------------------------- the email
test("composeOutreach: the #1 finding is woven into the email with the HindSited link, and the compliance lines stay", () => {
  const r = composeOutreach({ lead: LEAD, enrich: ENRICH, scored: scored(), profile: OWNER, to: ["info@joes.ca"], now: NOW, audit: AUDIT });
  assert.equal(r.subject, "Something I noticed on joes.ca");
  assert.equal(r.proof.rule, "placeholder_contact");
  assert.ok(r.text.includes("One thing stood out: your homepage shows '123-456-7890' as contact info"), r.text);
  assert.ok(r.text.includes("Here's the full report on joes.ca: " + AUDIT.fullScanUrl));
  assert.ok(r.html.includes("One thing stood out: your homepage shows &#39;123-456-7890&#39;"));
  assert.ok(r.html.includes(AUDIT.fullScanUrl.replace(/&/g, "&amp;")));
  for (const must of ['reply "no thanks"', "mailto:thelazycreatorco@gmail.com?subject=Unsubscribe", "1 Example St, Guelph, ON N1H 1A1", "The Lazy Creator Company"]) assert.ok(r.text.includes(must), must);
  assert.ok(r.links.gmail.fits && r.links.outlook.fits && r.links.outlookPersonal.fits);
});
test("composeOutreach: a saved report link wins, a custom subject is kept, proper nouns keep their capital", () => {
  const r = composeOutreach({ lead: LEAD, enrich: ENRICH, scored: scored(), profile: { ...OWNER, subject: "Hello from Guelph" }, to: ["info@joes.ca"], now: NOW, reportUrl: "https://hindsited.com/r/abc",
    audit: { ...AUDIT, topIssues: [{ rule: "slow_mobile", category: "speed", severity: "high", plainEnglish: "Slow", emailHook: "Google's own speed test gives your homepage 38/100 on phones, and slow pages lose visitors before they load." }] } });
  assert.equal(r.subject, "Hello from Guelph");
  assert.ok(r.text.includes("One thing stood out: Google's own speed test"));
  assert.ok(r.text.includes("https://hindsited.com/r/abc") && !r.text.includes("?scan="));
});
test("composeOutreach: no audit, or an offer that isn't about websites, means no website hook", () => {
  const none = composeOutreach({ lead: LEAD, enrich: ENRICH, scored: scored(), profile: OWNER, to: ["info@joes.ca"], now: NOW, audit: null });
  assert.equal(none.proof, null); assert.ok(!none.text.includes("One thing stood out"));
  const photo = { ...emptyProfile(), name: "Ana Diaz", business: "Diaz Studio", email: "ana@diaz.ca", address: "9 King St W, Toronto, ON M5H 1A1", attested: true, offerId: "photo" };
  const r = composeOutreach({ lead: LEAD, enrich: ENRICH, scored: scored(), profile: photo, to: ["info@joes.ca"], now: NOW, audit: AUDIT });
  assert.equal(r.proof, null); assert.ok(!r.text.includes("HindSited"));
});
test("composeOutreach: subject override is cleaned of line breaks (no header injection)", () => {
  const r = composeOutreach({ lead: LEAD, enrich: ENRICH, scored: scored(), profile: OWNER, to: ["info@joes.ca"], now: NOW, audit: AUDIT, subjectOverride: "Hi\r\nBcc: x@y.z" });
  assert.equal(r.subject, "Hi Bcc: x@y.z");
  assert.ok(!decodeURIComponent(r.links.gmail.url).includes("\r\nBcc"));
});

// ---------------------------------------------------------------- compose links
test("Gmail and Outlook links are fully URL-encoded", () => {
  const to = "o'neil+shop@joes.ca", subj = "Q&A: 100% #1 ünïcode 🔧", body = "Line 1\nLine 2 & more = ok?\n\n— Mike";
  const g = gmailUrl(to, subj, body), o = outlookUrl(to, subj, body), p = outlookUrl(to, subj, body, { personal: true });
  assert.ok(g.startsWith("https://mail.google.com/mail/?view=cm&fs=1&to="));
  assert.ok(o.startsWith("https://outlook.office.com/mail/deeplink/compose?to="));
  assert.ok(p.startsWith("https://outlook.live.com/mail/0/deeplink/compose?to="));
  for (const u of [g, o, p]) {
    const q = new URL(u).searchParams;
    assert.equal(q.get("to"), to);
    assert.equal(q.get(u.includes("google") ? "su" : "subject"), subj);
    assert.equal(q.get("body"), body);
    assert.ok(!/[\s&#](?![a-z]+=)/.test(u.split("?")[1].replace(/&(to|su|subject|body|view|fs)=/g, "")), "no raw spaces, & or # inside values");
  }
});
test("long emails: optional sections drop first, the opt-out and address never do", () => {
  const filler = Array.from({ length: 110 }, (_, i) => `- Project ${i}: https://example.com/a-very-long-portfolio-path/${i}`).join("\n");
  const text = ["Hi there,", "Intro paragraph.", "What's holding it back:\n- One\n- Two", "What you get:\n- A\n- B", "A few things I've built:\n" + filler, "Case studies:\n" + filler,
    "Thanks for your time,", "Mike\nThe Lazy Creator Company\n1 Example St, Guelph, ON N1H 1A1", 'Your business email address is published on joes.ca.\nIf you\'d rather not hear from me, just reply "no thanks" and I\'ll remove you right away.'].join("\n\n");
  const L = composeLinks({ to: "info@joes.ca", subject: "Hi", text }).gmail;
  assert.ok(L.fits && L.url.length <= LINK_BUDGET, String(L.url.length));
  assert.deepEqual(L.trimmed, ["Case studies", "A few things I've built"]);
  const body = new URL(L.url).searchParams.get("body");
  for (const must of ['reply "no thanks"', "1 Example St, Guelph", "What's holding it back:", "Intro paragraph."]) assert.ok(body.includes(must), must);
});
test("if even the required lines don't fit, the link is marked as not fitting (the app then says Copy email)", () => {
  const huge = "x".repeat(LINK_BUDGET + 500);
  const L = composeLinks({ to: "a@b.ca", subject: "s", text: huge + "\n\nIf you'd rather not hear from me, reply no thanks." }).outlook;
  assert.equal(L.fits, false);
  assert.ok(decodeURIComponent(L.url).includes("reply no thanks"));
});
test("shortenBody leaves short emails alone", () => {
  const t = "Hi,\n\nShort.\n\nCase studies:\n- a";
  assert.deepEqual(shortenBody(t, 10000), { body: t, dropped: [] });
  assert.ok(OPTIONAL_SECTIONS.every((s) => s.endsWith(":")));
});

// ---------------------------------------------------------------- CSV
const parseCsv = (text) => { // minimal RFC 4180 reader for the tests
  assert.equal(text[0], "﻿"); const s = text.slice(1); const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < s.length; i++) { const c = s[i];
    if (q) { if (c === '"' && s[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(cur); cur = ""; } else if (c === "\r" && s[i + 1] === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; i++; } else cur += c; }
  return rows;
};
test("cell: RFC 4180 quoting, formula guard, phone numbers untouched", () => {
  assert.equal(cell('He said "hi", then left\nlater'), '"He said ""hi"", then left\nlater"');
  assert.equal(cell("=HYPERLINK(\"http://x\")"), '"\'=HYPERLINK(""http://x"")"');
  assert.equal(cell("@SUM(A1)"), "\"'@SUM(A1)\"");
  assert.equal(cell("-2+3+cmd|' /C calc'!A0"), "\"'-2+3+cmd|' /C calc'!A0\"");
  assert.equal(cell("+1 (519) 822-4410"), '"+1 (519) 822-4410"');
  assert.equal(cell("-3.5"), '"-3.5"');
  assert.equal(cell(null), '""'); assert.equal(cell(0), '"0"');
  assert.equal(toCsv(["a"], [["b"]]), '﻿"a"\r\n"b"\r\n');
});
test("splitName", () => {
  assert.deepEqual(splitName("Joe Van Der Berg"), { first: "Joe Van Der", last: "Berg" });
  assert.deepEqual(splitName("Cher"), { first: "Cher", last: "" });
  assert.deepEqual(splitName(""), { first: "", last: "" });
});

const tricky = { ...LEAD, name: 'Joe\'s "Best", Plumbing\nInc.', city: "Guelph, ON" };
const REC = (over = {}) => ({ lead: tricky, score: { total: 72, tier: "Hot" }, enrich: ENRICH, meta: { status: "Emailed", emailCount: 1, notes: "Call after 3, ask for Joe" }, audit: AUDIT,
  emails: ["info@joes.ca"], phone: "+1 (519) 822-4410", suppressed: false,
  log: [{ type: "email", email: "info@joes.ca", business: tricky.name, basis: "own-site", sourceUrl: "https://joes.ca/contact", sentAt: "2026-12-01T14:00:00.000Z", subject: "Something I noticed on joes.ca" }], ...over });

for (const id of Object.keys(PRESETS)) {
  test(`preset ${id}: every row has the header's width and tricky text survives a round trip`, () => {
    const out = exportCsv(id, [REC(), REC({ lead: { ...tricky, name: "Second Co" } })], { now: NOW });
    assert.match(out.filename, new RegExp(`^${PRESETS[id].file}-2026-12-02\\.csv$`));
    const rows = parseCsv(out.text);
    assert.deepEqual(rows[0], PRESETS[id].head);
    assert.equal(rows.length, 3);
    for (const r of rows) assert.equal(r.length, PRESETS[id].head.length);
    assert.ok(rows[1].includes(tricky.name), "business name with quotes, comma and line break intact");
    assert.ok(rows[1].includes("+1 (519) 822-4410"));
  });
}
test("full audit preset: consent source, timestamps, speed, top problem and report link", () => {
  const [head, row] = parseCsv(exportCsv("full", [REC()]).text);
  const v = (k) => row[head.indexOf(k)];
  assert.equal(v("Email source page"), "https://joes.ca/contact");
  assert.equal(v("Consent basis"), "own-site");
  assert.equal(v("First emailed"), "2026-12-01T14:00:00.000Z");
  assert.equal(v("Emails sent"), "1");
  assert.equal(v("HindSited mobile speed"), "38");
  assert.equal(v("HindSited top problem"), "Your email domain has no DMARC protection");
  assert.equal(v("HindSited full audit"), AUDIT.fullScanUrl);
  assert.equal(v("Outreach status"), "Emailed");
  assert.equal(v("Do not contact"), "No");
  // never emailed yet: the source page comes from where the address was found
  const [, row2] = parseCsv(exportCsv("full", [REC({ log: [], meta: {} })]).text);
  assert.equal(row2[head.indexOf("Email source page")], "https://joes.ca/contact");
  assert.equal(row2[head.indexOf("First emailed")], "");
});
test("hubspot preset: contact fields, HubSpot internal values, deals only once there's a conversation", () => {
  const [head, row] = parseCsv(exportCsv("hubspot", [REC()]).text);
  const v = (k) => row[head.indexOf(k)];
  assert.equal(v("Email"), "info@joes.ca"); assert.equal(v("First Name"), "Joe Van Der"); assert.equal(v("Last Name"), "Berg");
  assert.equal(v("Lifecycle Stage"), "lead"); assert.equal(v("Lead Status"), "ATTEMPTED_TO_CONTACT");
  assert.equal(v("Deal Name"), ""); assert.equal(v("Pipeline"), "");
  const [, won] = parseCsv(exportCsv("hubspot", [REC({ meta: { status: "Won", statusAt: "2026-12-01T10:00:00Z" } })]).text);
  assert.equal(won[head.indexOf("Deal Stage")], "closedwon"); assert.equal(won[head.indexOf("Pipeline")], "default"); assert.equal(won[head.indexOf("Close Date")], "2026-12-01");
  assert.match(won[head.indexOf("Deal Name")], / - website$/);
});
test("pipedrive and zoho presets", () => {
  const [ph, pr] = parseCsv(exportCsv("pipedrive", [REC()]).text);
  assert.equal(pr[ph.indexOf("Person email")], "info@joes.ca"); assert.equal(pr[ph.indexOf("Lead source")], "LazyLeads");
  assert.equal(pr[ph.indexOf("Labels")], "Emailed"); // top issue is medium, so not "Hot"
  assert.match(pr[ph.indexOf("Note")], /HindSited: Your email domain has no DMARC protection \| phone speed 38\/100 \| https:\/\/hindsited\.com/);
  const [zh, zr] = parseCsv(exportCsv("zoho", [REC({ enrich: { ...ENRICH, people: [] } })]).text);
  assert.equal(zr[zh.indexOf("Last Name")], tricky.name); // Zoho needs a last name: business name stands in
  assert.equal(zr[zh.indexOf("Lead Status")], "Attempted to Contact");
});
test("CRM presets leave out unsubscribed and do-not-contact people; the full audit keeps them, marked", () => {
  const recs = [REC(), REC({ meta: { status: "Unsubscribed" } }), REC({ suppressed: true })];
  for (const id of ["hubspot", "pipedrive", "zoho"]) { const o = exportCsv(id, recs); assert.equal(o.count, 1, id); assert.equal(o.skipped, 2, id); }
  const full = exportCsv("full", recs);
  assert.equal(full.count, 3);
  const rows = parseCsv(full.text); const i = rows[0].indexOf("Do not contact");
  assert.deepEqual(rows.slice(1).map((r) => r[i]), ["No", "Yes", "Yes"]);
  assert.throws(() => exportCsv("nope", recs), /Unknown export/);
});

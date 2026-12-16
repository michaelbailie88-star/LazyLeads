// The rival line in the outreach email (counts only, never names).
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

const mail = (rival, audit = AUDIT) => composeOutreach({ lead: LEAD, enrich: ENRICH, scored: scored(), profile: OWNER, to: ["info@joes.ca"], now: NOW, audit, rival });
test("worse than every rival: says most issues, counts only", () => {
  const r = mail({ n: 3, worse: 3 });
  assert.match(r.text, /same free check on 3 other plumbers nearby too\. Yours showed the most issues of the 4\./);
  assert.match(r.html, /most issues of the 4/);
});
test("worse than some: says how many", () => { assert.match(mail({ n: 3, worse: 2 }).text, /Yours showed more issues than 2 of them\./); });
test("not worse than any rival: no line (never flatters or invents)", () => { assert.doesNotMatch(mail({ n: 3, worse: 0 }).text, /same free check on/); });
test("no comparison or too few rivals: no line", () => { assert.doesNotMatch(mail(null).text, /same free check on/); assert.doesNotMatch(mail({ n: 1, worse: 1 }).text, /same free check on/); });
test("no proof hook (no audit): no line", () => { assert.doesNotMatch(mail({ n: 3, worse: 3 }, null).text, /same free check on/); });

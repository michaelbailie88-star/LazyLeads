import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { visibleText, extractEmails, cleanEmail, extractPhones, extractSocials, classifySocial, extractPeople, validPersonName, analyzeSite, discoverContactPages, robotsBlocksAll, classifyHost } from "../netlify/lib/extract.mjs";
const good = fs.readFileSync(new URL("./fixtures/site-good.html", import.meta.url), "utf8");
const bad = fs.readFileSync(new URL("./fixtures/site-bad.html", import.meta.url), "utf8");
const NOW = new Date("2026-12-01T12:00:00Z");

test("emails: mailto, plain text, obfuscated; junk rejected; never invented", () => {
  const e1 = extractEmails(good, visibleText(good)).map((e) => e.email);
  assert.deepEqual(e1, ["info@smithsplumbing.ca"]);
  const e2 = extractEmails(bad, visibleText(bad)).map((e) => e.email);
  assert.deepEqual(e2, ["jj@jjelectric.ca"]);
  for (const j of ["logo@2x.png", "user@example.com", "name@domain.com", "abc@sentry.io", "a@b", "noreply@shop.ca", "x@wixpress.com", "hello@@x.ca"]) assert.equal(cleanEmail(j), null, j);
  assert.equal(cleanEmail("mailto:Info@Shop.CA?subject=x"), "info@shop.ca");
  assert.deepEqual(extractEmails("<p>no contact here</p>", "no contact here"), []);
});
test("phones: tel link + text, fax excluded, de-duplicated and formatted", () => {
  const p = extractPhones(good, visibleText(good)).map((x) => x.phone);
  assert.deepEqual(p, ["+1 (519) 555-0123"]);
  assert.deepEqual(extractPhones(bad, visibleText(bad)).map((x) => x.phone), ["+1 (905) 555-0188"]);
  assert.deepEqual(extractPhones("<p>id 1234567890123 and 12345</p>", "id 1234567890123 and 12345"), []);
});
test("socials: profiles kept, share links and post links dropped", () => {
  const s = extractSocials(good);
  assert.deepEqual(s, { facebook: "https://facebook.com/smithsplumbing", instagram: "https://instagram.com/smithsplumbing" });
  assert.equal(classifySocial("https://www.facebook.com/sharer/sharer.php?u=1"), null);
  assert.equal(classifySocial("https://twitter.com/intent/tweet?text=1"), null);
  assert.equal(classifySocial("https://www.linkedin.com/company/acme-co/")?.url, "https://linkedin.com/company/acme-co");
  assert.equal(classifySocial("https://youtube.com/watch?v=1"), null);
});
test("people: structured data and labelled text, with junk names rejected", () => {
  const p = extractPeople(good, visibleText(good));
  assert.equal(p[0].name, "Bob Smith"); assert.equal(p[0].role, "Owner"); assert.equal(p[0].confidence, "high");
  assert.equal(p.filter((x) => x.name === "Bob Smith").length, 1);
  for (const n of ["Privacy Policy", "Our Team", "Contact Us", "Learn More", "Free Quote"]) assert.equal(validPersonName(n), false, n);
  const t = extractPeople("", "Founded by Maria Lopez in 2009.\nPresident: Dave O'Neil\nMeet Our Team");
  assert.deepEqual(t.map((x) => x.name).sort(), ["Dave O'Neil", "Maria Lopez"]);
});
test("signals: good site vs neglected site", () => {
  const g = analyzeSite(good, visibleText(good), { finalUrl: "https://smithsplumbing.ca/", fetchMs: 700, now: NOW });
  assert.equal(g.https, true); assert.equal(g.viewport, true); assert.equal(g.hasForm, true); assert.equal(g.telLink, true); assert.equal(g.builder, "WordPress"); assert.equal(g.localBusinessSchema, true); assert.equal(g.copyrightYear, 2026);
  const b = analyzeSite(bad, visibleText(bad), { finalUrl: "http://jjelectric.ca/", fetchMs: 4000, now: NOW });
  assert.equal(b.https, false); assert.equal(b.viewport, false); assert.equal(b.legacy, true); assert.equal(b.copyrightYear, 2013); assert.equal(b.copyrightAge, 13); assert.equal(b.hasForm, false); assert.equal(b.telLink, false); assert.equal(b.descriptionLen, 0);
  const parked = analyzeSite("<title>Buy this domain</title><body>This domain is for sale</body>", "This domain is for sale", { finalUrl: "https://x.ca/" });
  assert.equal(parked.parked, true);
  const soon = analyzeSite("<title>Coming soon</title><body>Website coming soon</body>", "Website coming soon", { finalUrl: "https://x.ca/" });
  assert.equal(soon.placeholder, true); assert.equal(soon.parked, false);
  assert.equal(analyzeSite("<body>No solicitation please. No sales calls.</body>", "No solicitation please. No sales calls.", {}).noSolicit, true);
});
test("contact pages discovered on the same site only", () => {
  const pages = discoverContactPages(good + '<a href="https://other.com/contact">x</a>', "https://smithsplumbing.ca/");
  assert.deepEqual(pages, ["https://smithsplumbing.ca/contact-us", "https://smithsplumbing.ca/about"]);
});
test("robots: only blanket disallow blocks", () => {
  assert.equal(robotsBlocksAll("User-agent: *\nDisallow: /"), true);
  assert.equal(robotsBlocksAll("User-agent: *\nDisallow: /admin"), false);
  assert.equal(robotsBlocksAll("User-agent: Googlebot\nDisallow: /"), false);
  assert.equal(robotsBlocksAll("User-agent: *\nDisallow: /\nAllow: /contact"), false);
});
test("host classes", () => {
  assert.equal(classifyHost("facebook.com"), "social"); assert.equal(classifyHost("m.facebook.com"), "social"); assert.equal(classifyHost("yelp.ca"), "directory");
  assert.equal(classifyHost("acme.business.site"), "dead-builder"); assert.equal(classifyHost("smithsplumbing.ca"), "site"); assert.equal(classifyHost("notfacebook.com"), "site");
});

import { looksLikePerson as _lkp } from "../netlify/lib/extract.mjs";
test("only real person mailboxes are 'personal'", () => {
  for (const l of ["waterloo", "frontdesk", "dentalcare", "smiletown", "guelph", "customer.care", "jsmith", "info"]) assert.equal(_lkp(l), false, l);
  for (const l of ["john.smith", "mary-jones", "sarah", "bob"]) assert.equal(_lkp(l), true, l);
});

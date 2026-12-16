// Builds a tailored outreach email (designed HTML + plain text) from the sender's profile and what was found on the business.
// Every dynamic value is HTML-escaped. Nothing guesses at facts: if a thing wasn't found, it isn't claimed.
import { siteFindings, hostOf } from "./score.js";
import { HINDSITED } from "./config.js";
import { effective } from "./profile.js";
import { basisSentence } from "./casl.js";
import { esc, fill, lc, textOn, hexOk, catPhrase as catPhraseOf } from "./util.js";

export { esc };
export const hindsitedLink = (siteUrl) => `${HINDSITED}/?scan=${encodeURIComponent(siteUrl)}`;

export function greetingName(enrich) {
  const p = enrich && enrich.people && enrich.people.find((x) => x.confidence === "high" || x.confidence === "medium");
  return p ? p.name.split(/\s+/)[0] : "";
}

const FONT = "Arial,Helvetica,sans-serif";
// Returns { subject, text, html, to, findings, reason, proofUsed }
// proof (optional, from email-composer.js): { hook, link } - one real HindSited finding about their homepage and the link to their free report.
// It is only used when the sender's offer is about websites (offer.scan), so the email stays relevant to what they sell.
// notices (optional, from compliance.js): extra footer lines a law needs, e.g. CAN-SPAM's "this is a commercial message" for U.S. businesses.
export function buildEmail({ lead, enrich, scored, profile, reportUrl = "", personalLine = "", basis = null, to = null, now = new Date(), proof = null, notices = [], followUp = null, rival = null, shot = null }) {
  const eff = effective(profile);
  const track = scored.track;
  const siteUrl = (enrich && (enrich.finalUrl || enrich.site)) || lead.website || "";
  const host = hostOf(siteUrl);
  const first = greetingName(enrich);
  const hello = first ? `Hi ${first},` : "Hi there,";
  const catPhrase = catPhraseOf(lead.catLabel); // the label as the user sees it, never shortened: "bakeries & pastry shops" (token {categories})
  const category = (lead.catLabel ? catPhrase : "local").replace(/ies$/, "y").replace(/([^s])s$/, "$1"); // singular, for the {category} token in offer text
  const exactCity = lead.city && !lead.cityNear ? lead.city : "", where = exactCity ? ` in ${exactCity}` : "";
  const vars = { business: lead.name, city: exactCity || "your area", category, categories: catPhrase, host: host || "your site", me: profile.name, mybiz: profile.business, first: first || "there" };
  const T = (s) => fill(s, vars);
  const addr = to || [...new Set([...(((enrich && enrich.emails) || []).map((e) => e.email)), lead.email].filter(Boolean))];
  const accent = hexOk(profile.accent) ? profile.accent : "#0b1020", onAccent = textOn(accent);
  const useScan = eff.offer.scan && track === "B" && !!enrich && !!enrich.signals;
  const fnd = useScan ? siteFindings(enrich.signals, { host, now }) : { issues: [], good: [] };
  const fu = followUp && Number(followUp.step) >= 1 ? followUp : null; // a nudge after an earlier email: short, no lists, same sender details and opt-out
  const topIssues = fu ? [] : fnd.issues.slice(0, 4), works = fu ? [] : fnd.good.slice(0, 3);
  const noSite = eff.offer.scan && track === "A";
  const hook = eff.offer.scan && !noSite && proof && typeof proof.hook === "string" ? proof.hook.trim() : "";
  const proofLink = hook && proof.link && /^https:\/\//i.test(proof.link) ? proof.link : "";
  const link = (useScan || hook) && siteUrl ? (reportUrl || proofLink || hindsitedLink(siteUrl)) : "";

  let subject, paras = [];
  if (noSite) subject = T(eff.offer.subjectNoSite);
  else if (hook && host && !(profile.subject && profile.subject.trim())) subject = `Something I noticed on ${host}`;
  else if (useScan && topIssues.length) subject = `Quick look at ${host}: ${topIssues.length} thing${topIssues.length > 1 ? "s" : ""} worth fixing`;
  else subject = T(profile.subject && profile.subject.trim() ? profile.subject : eff.offer.subject);

  if (useScan || hook) paras.push(`I took a look at ${host} while researching ${catPhrase}${where}, and ran it through a free website check (it's called HindSited).`);
  if (hook) paras.push(`One thing stood out: ${hook.replace(/^(Your|There's|There|The|On|When|Something|One|It)\b/, (w) => w.toLowerCase())}`);
  if (hook && !fu && rival && rival.n >= 2 && rival.worse > 0) paras.push(`I ran the same free check on ${rival.n} other ${catPhrase} nearby too. ${rival.worse === rival.n ? `Yours showed the most issues of the ${rival.n + 1}.` : `Yours showed more issues than ${rival.worse} of them.`}`);
  else if (noSite) paras.push(`I came across ${lead.name}${where} while looking at ${catPhrase} in the area, and I couldn't find a website of your own for it${(lead.facebook || lead.instagram || (enrich && enrich.socials && Object.keys(enrich.socials).length)) ? ", only a social page" : ""}.`);
  else paras.push(`I came across ${lead.name}${where} while looking at ${catPhrase} in the area.`);
  (noSite ? eff.pitchNoSite : eff.pitch).forEach((p) => paras.push(T(p)));
  if (useScan && !topIssues.length && !hook) paras.splice(1, 0, "Honestly, the site passes the basics. If you ever want it refreshed or want a second pair of eyes on it, I'm happy to help.");
  const bullets = fu ? [] : eff.bullets.map(T);

  if (fu) {
    const d = Math.round(Number(fu.daysAgo)), ago = d >= 1 ? `${d} day${d === 1 ? "" : "s"} ago` : "recently";
    const topic = hook && host ? `your website (${host})` : noSite ? `a website for ${lead.name}` : lead.name;
    paras = [`I emailed you ${ago} about ${topic}. Inboxes get busy, so I'm following up ${fu.last ? "one last time" : "once"} in case it got buried.`];
    if (hook && host) paras.push(`The thing I noticed on ${host}: ${hook.replace(/^(Your|There's|There|The|On|When|Something|One|It)\b/, (w) => w.toLowerCase())}`);
    paras.push(fu.last ? "This is my last note, so I won't keep filling your inbox. If the timing is ever right, just reply and I'll pick it up from there. No reply needed otherwise." : "If it's worth a quick look, just reply. If not, no worries at all.");
    subject = `Following up: ${subject}`;
  }

  const reason = basisSentence(basis || { type: "own-site", host: host || "your website" }, lead, eff.offer.label);
  const unsubMail = `mailto:${profile.email}?subject=${encodeURIComponent("Unsubscribe")}`;
  const unsubLine = `If you'd rather not hear from me, just reply "no thanks" (or use this link: ${unsubMail}) and I'll remove you right away.`;
  const sig = [profile.name, profile.business, profile.website, profile.email, profile.phone, profile.address].filter(Boolean);
  const cta = profile.ctaUrl && profile.ctaUrl.trim() ? profile.ctaUrl.trim() : `mailto:${profile.email}?subject=${encodeURIComponent("Re: " + subject)}`;
  const ctaLabel = (profile.ctaLabel || "Reply to this email").slice(0, 40);
  const work = fu ? [] : (profile.work || []).filter((w) => w.url), cases = fu ? [] : (profile.cases || []).filter((w) => w.url);

  // ---------------- plain text
  const t = [hello, ""];
  if (personalLine.trim()) t.push(personalLine.trim(), "");
  paras.forEach((p) => t.push(p, ""));
  if (works.length) { t.push("What's working:"); works.forEach((g) => t.push("- " + g.customer)); t.push(""); }
  if (topIssues.length) { t.push("What's holding it back:"); topIssues.forEach((i) => t.push("- " + i.customer)); t.push(""); }
  if (bullets.length) { t.push("What you get:"); bullets.forEach((b) => t.push("- " + b)); t.push(""); }
  if (link) t.push(`Here's the full report on ${host}: ${link}`, "");
  if (work.length) { t.push("A few things I've built:"); work.forEach((s) => t.push(`- ${s.name}: ${s.url}${s.blurb ? " (" + s.blurb + ")" : ""}`)); t.push(""); }
  if (cases.length) { t.push("Case studies:"); cases.forEach((s) => t.push(`- ${s.name}: ${s.url}`)); t.push(""); }
  t.push("Thanks for your time,", "", ...sig, "");
  if (reason) t.push(reason);
  (notices || []).forEach((n) => t.push(n));
  t.push(unsubLine);
  const text = t.join("\n");

  // ---------------- designed HTML (table layout, inline styles: pastes cleanly into Gmail)
  const P = (s) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#1f2937">${esc(s)}</p>`;
  const H = (s) => `<p style="margin:18px 0 6px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#475569">${esc(s)}</p>`;
  const UL = (title, items, color) => items.length ? `<p style="margin:18px 0 6px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:${color}">${esc(title)}</p><ul style="margin:0 0 14px;padding-left:20px">${items.map((b) => `<li style="margin:0 0 7px;font-size:15px;line-height:1.55;color:#1f2937">${esc(b)}</li>`).join("")}</ul>` : "";
  // phone picture of their homepage (an email can't draw on an image, so the red label sits beside it). Plain-text version has none.
  const shotOk = shot && typeof shot.url === "string" && /^https:\/\/[^\s"'<>]+$/i.test(shot.url) && !fu;
  const SHOT = shotOk ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 18px"><tr>
<td width="150" valign="top" style="padding:0 18px 0 0"><a href="${esc(link || shot.url)}" style="text-decoration:none"><img src="${esc(shot.url)}" width="150" alt="${esc(host ? host + " on a phone" : "Your homepage on a phone")}" style="display:block;width:150px;max-width:150px;height:auto;border:1px solid #cbd5e1;border-radius:14px"></a></td>
<td valign="top" style="font-family:${FONT};font-size:13px;line-height:1.5;color:#475569"><p style="margin:2px 0 8px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#475569">${esc(host ? host : "Your site")} on a phone</p><p style="margin:0 0 10px">This is how your homepage looks on a customer's phone today.</p>${shot.label ? `<p style="margin:0"><span style="display:inline-block;background:#fee2e2;color:#b91c1c;border:1px solid #fecaca;border-radius:999px;padding:4px 10px;font-size:12px;font-weight:700">${esc(shot.label)}</span></p>` : ""}</td></tr></table>` : "";
  const btn = (href, label, solid = true) => `<a href="${esc(href)}" style="display:inline-block;${solid ? `background:${accent};color:${onAccent};` : `background:#ffffff;color:${accent};border:2px solid ${accent};`}text-decoration:none;font-weight:700;font-size:15px;padding:${solid ? "13px 24px" : "11px 22px"};border-radius:8px">${esc(label)}</a>`;
  const logo = profile.logoUrl && /^https:\/\//i.test(profile.logoUrl) ? `<img src="${esc(profile.logoUrl)}" alt="${esc(profile.business)}" height="36" style="display:block;height:36px;max-width:220px;border:0">` : `<span style="color:${onAccent};font-size:18px;font-weight:800;letter-spacing:-.01em">${esc(profile.business)}</span>`;
  const html = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 0"><tr><td align="center">
<table role="presentation" width="620" cellpadding="0" cellspacing="0" style="max-width:620px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;font-family:${FONT}">
<tr><td style="background:${accent};padding:20px 28px">${logo}${profile.tagline ? `<br><span style="color:${onAccent};opacity:.8;font-size:12px">${esc(profile.tagline)}</span>` : ""}</td></tr>
<tr><td style="padding:26px 28px 8px">
${P(hello)}${personalLine.trim() ? P(personalLine.trim()) : ""}${(() => { let at = paras.length; paras.forEach((x, i) => { if (/^(One thing stood out|I ran the same free check)/.test(x)) at = i + 1; }); return paras.map((x, i) => P(x) + (i + 1 === at ? SHOT : "")).join(""); })()}
${UL("What's working", works.map((g) => g.customer), "#047857")}${UL("What's holding it back", topIssues.map((i) => i.customer), "#b45309")}${UL("What you get", bullets, "#334155")}
<p style="margin:18px 0 18px">${link ? btn(link, "See the full report on " + host) + "&nbsp;&nbsp;" + btn(cta, ctaLabel, false) : btn(cta, ctaLabel)}</p>
</td></tr>
${work.length || cases.length ? `<tr><td style="padding:6px 28px 4px">${work.length ? H("A few things I've built") + work.map((s) => `<p style="margin:0 0 7px;font-size:14px;line-height:1.5;color:#1f2937"><a href="${esc(s.url)}" style="color:${accent};font-weight:700;text-decoration:none">${esc(s.name)}</a>${s.blurb ? ` <span style="color:#64748b">- ${esc(s.blurb)}</span>` : ""}</p>`).join("") : ""}${cases.length ? H("Case studies") + `<p style="margin:0 0 14px;font-size:14px;line-height:1.9;color:#1f2937">${cases.map((s) => `<a href="${esc(s.url)}" style="color:${accent};text-decoration:none">${esc(s.name)}</a>`).join(" &nbsp;·&nbsp; ")}</p>` : ""}</td></tr>` : ""}
<tr><td style="padding:8px 28px 22px"><p style="margin:0 0 14px;font-size:15px;color:#1f2937">Thanks for your time,</p><p style="margin:0;font-size:14px;line-height:1.6;color:#1f2937"><strong>${esc(profile.name)}</strong><br>${sig.slice(1).map(esc).join("<br>")}</p></td></tr>
<tr><td style="background:#f8fafc;padding:14px 28px;border-top:1px solid #e5e7eb"><p style="margin:0;font-size:12px;line-height:1.55;color:#64748b">${reason ? esc(reason) + " " : ""}${(notices || []).map((n) => esc(n) + " ").join("")}If you'd rather not hear from me, just reply "no thanks" or <a href="${esc(unsubMail)}" style="color:#64748b">unsubscribe here</a>, and I'll remove you right away.</p></td></tr>
</table></td></tr></table>`;

  return { subject, text, html, to: addr, findings: fnd, reason, noScanData: eff.offer.scan && track === "B" && !useScan && !hook, proofUsed: !!hook, shotUsed: shotOk };
}

export function gmailComposeUrl(to, subject, body) {
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.slice(0, 1800))}`;
}

export function callScript({ lead, scored, enrich, profile }) {
  const who = (enrich && enrich.people && enrich.people[0] && enrich.people[0].name) || "";
  const eff = effective(profile);
  const lines = [`Hi, is this ${who ? who.split(" ")[0] : "the owner of " + lead.name}? Hi, it's ${profile.name} from ${profile.business}. I'll be quick. Do you have 30 seconds?`];
  if (eff.offer.scan && scored.track === "A") lines.push(`I was looking for ${lead.name} online and couldn't find a website for it. ${eff.offer.callPitch}. Do you have anything set up for customers who search for you?`);
  else if (eff.offer.scan && enrich && enrich.signals) lines.push(`I ran ${hostOf(lead.website)} through a free website check and found a few things that are probably costing you customers. Can I send you the short report?`);
  else lines.push(`${eff.offer.callPitch}, and I think it could help ${lead.name}. Can I send you a short email with the details?`);
  lines.push("Whatever they say: ask for the best email to send it to, thank them, and note it on the card.");
  lines.push('If it\'s a no: "No problem at all, thanks for your time." Then mark them Not interested.');
  return lines;
}

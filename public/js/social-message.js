// Builds a tailored Facebook or Instagram message from the sender's profile and what was found on the business.
// Same rules as the email: nothing is claimed that wasn't found, the sender is identified, and there is an opt-out line.
// Two versions: "full" (everything, for Messenger and for a second message) and "short" (a compact first message that still carries
// the sender's name, business, contact details, address and opt-out, and fits Instagram's 1,000-character limit).
import { effective, profileProblems } from "./profile.js";
import { hostOf } from "./score.js";
import { fill, lc, catPhrase } from "./util.js";
import { greetingName } from "./email.js";
import { presenceOf } from "./presence.js";

export const NETWORKS = { facebook: { label: "Facebook", limit: 5000 }, instagram: { label: "Instagram", limit: 1000 } };
export const SHORT_MAX = 950;
const messengerUrl = (u) => { const m = /^https:\/\/facebook\.com\/([A-Za-z0-9.\-]+)$/.exec(u || ""); return m && m[1] !== "profile.php" ? `https://m.me/${m[1]}` : u; };

export function buildSocialMessage({ lead, enrich = null, profile, network, personalLine = "", proof = null, followUp = null }) {
  const net = NETWORKS[network]; if (!net) throw new Error("Unknown network");
  const pres = presenceOf(lead, enrich), url = network === "facebook" ? pres.fb : pres.ig;
  const eff = effective(profile), first = greetingName(enrich), hello = first ? `Hi ${first},` : "Hi there,";
  const category = lc(lead.catLabel || "local").replace(/ies$/, "y").replace(/([^s])s$/, "$1"), exactCity = lead.city && !lead.cityNear ? lead.city : "", where = exactCity ? ` in ${exactCity}` : "";
  const categories = catPhrase(lead.catLabel); // the label as listed, never shortened ("bakeries & pastry shops")
  const vars = { business: lead.name, city: exactCity || "your area", category, categories, host: "", me: profile.name, mybiz: profile.business, first: first || "there" };
  const T = (s) => fill(s, vars);
  const noSite = !pres.web, siteAngle = eff.offer.scan && noSite;
  const siteUrl = (enrich && (enrich.finalUrl || enrich.site)) || (pres.web ? lead.website : "") || "", host = hostOf(siteUrl);
  const hook = eff.offer.scan && pres.web && proof && typeof proof.hook === "string" ? proof.hook.trim() : "";
  const pages = pres.fb && pres.ig ? "your Facebook and Instagram pages" : `your ${net.label} page`;
  const intro = hook && host
    ? [`I took a look at ${host} while researching ${categories}${where}, and ran it through a free website check (it's called HindSited).`, `One thing stood out: ${hook.replace(/^(Your|There's|There|The|On|When|Something|One|It)\b/, (w) => w.toLowerCase())}`]
    : siteAngle ? [`I came across ${lead.name}${where} on ${net.label} while looking at ${categories} in the area, and I couldn't find a website of your own, just ${pages}.`]
    : [`I came across ${lead.name}${where} on ${net.label} while looking at ${categories} in the area.`];
  const working = siteAngle ? `Having ${pages} up is a good start: it gives customers somewhere to find you.` : "";
  const missing = siteAngle ? `What's missing is a home of your own online. People who search Google or don't use ${net.label} won't find your hours, services or a way to contact you, and you don't control the page the way you would your own site.` : "";
  const pitch = (siteAngle ? eff.pitchNoSite : eff.pitch).map(T), bullets = eff.bullets.map(T);
  const work = (profile.work || []).filter((w) => w.url), cases = (profile.cases || []).filter((w) => w.url);
  const sig = [profile.name, profile.business, profile.website, profile.email, profile.phone, profile.address].filter(Boolean);
  const reason = `I'm messaging you here because ${lead.name} has a public ${net.label} page for the business.`;
  const optOut = `If you'd rather not hear from me, just reply "no thanks" and I won't message you again.`;

  const f = [hello, ""]; if (personalLine.trim()) f.push(personalLine.trim(), "");
  intro.forEach((p) => f.push(p, "")); if (working) f.push(working, ""); if (missing) f.push(missing, "");
  pitch.forEach((p) => f.push(p, ""));
  if (hook && host && proof.link && /^https:\/\//i.test(proof.link)) f.push(`Here's the full report on ${host}: ${proof.link}`, "");
  if (bullets.length) { f.push("What you get:"); bullets.forEach((b) => f.push("- " + b)); f.push(""); }
  if (work.length) { f.push("A few things I've built:"); work.forEach((s) => f.push(`- ${s.name}: ${s.url}${s.blurb ? " (" + s.blurb + ")" : ""}`)); f.push(""); }
  if (cases.length) { f.push("Case studies:"); cases.forEach((s) => f.push(`- ${s.name}: ${s.url}`)); f.push(""); }
  f.push("Thanks for your time,", "", ...sig, "", reason, optOut);
  const full = f.join("\n");

  // short first message: trimmed in steps until it fits, but never the sender details or the opt-out
  const tail = `${[profile.name, profile.business].filter(Boolean).join(", ")} · ${[profile.email, profile.phone].filter(Boolean).join(" · ")}${profile.address ? "\n" + profile.address : ""}`;
  const stop = `Not interested? Reply "no thanks" and I won't message again.`;
  const ask = T(`${eff.offer.callPitch}. Would you be open to a quick idea for {business}? I can send a couple of examples of my work.`);
  const first1 = (s) => (/^[^.!?]*[.!?]/.exec(s) || [s])[0];
  const build = (parts) => parts.filter(Boolean).join("\n\n");
  const variants = [
    [hello + (personalLine.trim() ? " " + personalLine.trim() : ""), intro[0], ask, tail, stop],
    [hello, intro[0], ask, tail, stop],
    [hello, first1(intro[0]), ask, tail, stop],
  ];
  let short = build(variants[variants.length - 1]);
  for (const v of variants) { const t = build(v); if (t.length <= SHORT_MAX) { short = t; break; } }
  // a nudge after an earlier message here: one compact version (sender, contact details, address and opt-out stay in)
  const fu = followUp && Number(followUp.step) >= 1 ? followUp : null;
  if (fu) {
    const d = Math.round(Number(fu.daysAgo)), ago = d >= 1 ? `${d} day${d === 1 ? "" : "s"} ago` : "recently";
    const nudge = `I messaged you here ${ago} about ${lead.name}. Following up ${fu.last ? "one last time" : "once"} in case it got buried. ${fu.last ? "No reply needed if it's not for you, and I won't message again." : "Happy to send a couple of examples if you're curious."}`;
    const msg = build([hello + (personalLine.trim() ? " " + personalLine.trim() : ""), nudge, tail, stop]);
    return { network, label: net.label, limit: net.limit, profileUrl: url, openUrl: network === "facebook" ? messengerUrl(url) : url, full: msg, short: msg, reason, followUp: true };
  }
  return { network, label: net.label, limit: net.limit, profileUrl: url, openUrl: network === "facebook" ? messengerUrl(url) : url, full, short, reason };
}

// Can this message go out? Same spirit as the email checks: identity complete, not on a do-not-contact list, and a limit on touches.
// meta.social[network] = { count, at } is kept per lead. suppress = the do-not-contact list; targets = the lead's host and emails.
export function assessSocial({ lead, enrich = null, profile, meta = {}, suppress = [], targets = [], network, policy = { maxTouches: 2, gapsDays: [4] }, now = new Date() }) {
  const net = NETWORKS[network], pres = presenceOf(lead, enrich), url = network === "facebook" ? pres.fb : pres.ig, checks = [], block = (text) => checks.push({ level: "block", text }), warn = (text) => checks.push({ level: "warn", text });
  if (!net) { block("Unknown network."); return { allowed: false, checks }; }
  if (!url) block(`No ${net.label} page saved for this business. Paste it on the Contact tab.`);
  const pr = profileProblems(profile); if (pr.length) block("Finish your sender profile first: " + pr.join(" "));
  const list = new Set((suppress || []).map((x) => String(x).toLowerCase()));
  if (["Unsubscribed", "Not interested"].includes(meta.status)) block(`They said no (${meta.status.toLowerCase()}). Don't message them.`);
  else if ((url && list.has(url.toLowerCase())) || (targets || []).some((t) => t && list.has(String(t).toLowerCase()))) block("They're on your do-not-contact list.");
  const sent = (meta.social && meta.social[network]) || { count: 0 };
  if (sent.count >= policy.maxTouches) block(`You've already sent ${sent.count} ${net.label} message${sent.count === 1 ? "" : "s"} to them. That's your limit.`);
  else if (sent.count > 0 && sent.at) { const wait = (policy.gapsDays || [])[sent.count - 1] || 0, days = (now - new Date(sent.at)) / 86400000; if (wait && days < wait) warn(`Last ${net.label} message was ${Math.floor(days)} day${Math.floor(days) === 1 ? "" : "s"} ago. Wait about ${wait} days before a follow-up.`); }
  return { allowed: !checks.some((c) => c.level === "block"), checks };
}

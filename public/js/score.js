// LazyLeads scoring engine. Pure functions, no network, fully explainable: every point comes with a reason.
//
// Logic most lead tools don't have:
//  1. TRACKS    - no-website leads (A) and has-a-website leads (B) are scored on different evidence.
//  2. HONESTY   - "no website" from map data is UNCONFIRMED until you confirm it (a map often just lacks the field),
//                 and a site that fails to load for us is "check by hand", never silently treated as dead.
//  3. TIMING    - pitch trades BEFORE their busy season (they have time and need leads); in peak they're too busy.
//  4. CHAIN/FRANCHISE FILTER - brand tags, a Canadian chain list, and "same name in 3+ places" all drop a lead to skip.
//  5. OWNER-OPERATED SIGNAL - possessive names, family names, personal mail domains and named owners raise the value.
//  6. REACHABILITY - published email beats a map-tagged email beats phone beats social DM; nothing is ever guessed.
//  7. DO-NOT-CONTACT - sites that say "no solicitation" and anything on your own list are skipped.
import { categoryById, CHAINS } from "./categories.js";
import { normName } from "./osm.js";

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ---------------------------------------------------------------- host helpers (mirror of the server's classifier)
const SOCIAL_HOSTS = /(^|\.)(facebook\.com|fb\.com|fb\.me|instagram\.com|twitter\.com|x\.com|linkedin\.com|tiktok\.com|youtube\.com|pinterest\.com|snapchat\.com|threads\.net)$/i;
const DIRECTORY_HOSTS = /(^|\.)(yelp\.(com|ca)|yellowpages\.(ca|com)|411\.ca|mapquest\.com|tripadvisor\.[a-z.]+|linktr\.ee|linktree\.com|g\.page|goo\.gl|homestars\.com|houzz\.[a-z.]+|bbb\.org|canpages\.ca|opentable\.[a-z.]+|ubereats\.com|doordash\.com|skipthedishes\.com|booksy\.com|fresha\.com|vagaro\.com)$/i;
const FREE_SUB = /(wixsite\.com|weebly\.com|godaddysites\.com|business\.site|blogspot\.com|wordpress\.com|webs\.com|jimdosite\.com|square\.site|mystrikingly\.com|carrd\.co|sites\.google\.com|netlify\.app|vercel\.app|github\.io|yolasite\.com)$/i;
export const hostOf = (url) => { try { return new URL(/^https?:\/\//i.test(url) ? url : "https://" + url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
export function hostKind(host) {
  if (!host) return "none";
  if (/(^|\.)business\.site$/.test(host)) return "dead-builder";
  if (SOCIAL_HOSTS.test(host)) return "social";
  if (DIRECTORY_HOSTS.test(host)) return "directory";
  return "site";
}

// ---------------------------------------------------------------- chains / multi-location
const CHAIN_NORM = CHAINS.map((c) => normName(c)).filter(Boolean);
export function isChainName(name) {
  const n = " " + normName(name) + " ";
  const tokens = normName(name).split(" ").filter(Boolean);
  for (const c of CHAIN_NORM) {
    if (!n.includes(" " + c + " ")) continue;
    const single = !c.includes(" ");
    if (single && tokens.length > 2) continue; // "Bell Plumbing & Heating" is not Bell Canada
    return true;
  }
  return false;
}
export function markMultiLocation(leads) {
  const seen = new Map();
  for (const l of leads) {
    const k = normName(l.name);
    if (!seen.has(k)) seen.set(k, new Set());
    seen.get(k).add(l.lat != null ? l.lat.toFixed(3) + "," + l.lon.toFixed(3) : l.id);
  }
  for (const l of leads) { const c = seen.get(normName(l.name)); l.multi = c && c.size >= 3 ? c.size : 0; }
  return leads;
}

// ---------------------------------------------------------------- season timing
const inRange = (m, [s, e]) => (s <= e ? m >= s && m <= e : m >= s || m <= e);
export function seasonInfo(cat, date = new Date()) {
  const m = date.getMonth() + 1;
  if (!cat || !cat.peaks || !cat.peaks.length) return { state: "neutral", points: 5, label: "No strong season. Any month works." };
  if (cat.peaks.some((r) => inRange(m, r))) return { state: "busy", points: 2, label: `In their busy season now (${cat.peakNote}). They're likely too busy to talk, so pitch just before the next one.` };
  const until = Math.min(...cat.peaks.map(([s]) => (s - m + 12) % 12));
  const startName = MONTHS[(m - 1 + until) % 12];
  if (until >= 1 && until <= 3) return { state: "pre", points: 10, label: `Best window: their busy season starts in ~${until} month${until > 1 ? "s" : ""} (${startName}). They want leads and have time for a site.`, monthsUntil: until };
  if (until <= 5) return { state: "near", points: 6, label: `Season starts in ~${until} months (${startName}). A good time to start the conversation.`, monthsUntil: until };
  return { state: "off", points: 4, label: `Off-season (next peak: ${cat.peakNote}). Quiet time, but less urgency.`, monthsUntil: until };
}

// ---------------------------------------------------------------- what a site does well / badly (shared with the email builder)
export function siteFindings(sig, { host = "", now = new Date() } = {}) {
  const issues = [], good = [];
  if (!sig) return { issues, good };
  const bad = (id, pts, short, customer) => issues.push({ id, pts, short, customer });
  const ok = (id, customer) => good.push({ id, customer });
  if (!sig.https) bad("no_https", 10, "No HTTPS (shows \"Not secure\")", "The site loads without the padlock, so browsers label it \"Not secure\" when people visit.");
  else ok("https", "It's served securely (HTTPS), so visitors don't get a browser warning.");
  if (!sig.viewport) bad("not_mobile", 12, "Not set up for phones", "It isn't set up for phones, so on a phone people have to pinch and zoom to read it.");
  else ok("mobile", "It's set up to display properly on phones.");
  if (sig.freeSubdomain) bad("free_subdomain", 10, "Free-builder web address", `It lives on a free builder address (${host}) instead of your own domain, which looks less established.`);
  const age = sig.copyrightAge;
  const cy = sig.copyrightYear || (age != null ? now.getFullYear() - age : "an older year");
  if (age != null && age >= 3) bad("dated", age >= 6 ? 12 : 8, `Looks dated (© ${cy})`, `The footer still says © ${cy}, which tells visitors the site hasn't been looked after in a while.`);
  else if (age != null && age <= 1) ok("fresh", "The footer is up to date, so it looks actively looked after.");
  else if (age === 2) bad("dated", 3, `Footer says © ${cy}`, `The footer still says © ${cy}.`);
  if (sig.descriptionLen < 30) bad("no_desc", 4, "No search description", "There's no description set for Google, so search results show a random snippet of the page.");
  else if (sig.descriptionLen >= 50) ok("desc", "It has a proper search description for Google.");
  if (sig.titleLen < 10) bad("title", 3, "Weak page title", "The page title is missing or too short to tell Google (or a customer) what you do and where.");
  if (!sig.h1) bad("h1", 2, "No main heading", "The home page has no main heading, which makes it harder for Google to tell what the page is about.");
  if (!sig.hasForm && !sig.telLink) bad("contact", 8, "No form or tap-to-call", "There's no contact form or tap-to-call button, so someone on their phone can't reach you in one tap.");
  else { if (sig.telLink) ok("tel", "You have a tap-to-call number, so phone visitors can ring you in one tap."); if (sig.hasForm) ok("form", "There's a contact form, so visitors can reach you without picking up the phone."); }
  if (sig.fetchMs > 3000) bad("slow", 6, "Slow to load", "It was slow to load when I checked, and most visitors leave a slow site.");
  else if (sig.fetchMs > 1800) bad("slow", 3, "A bit slow", "It was a little slow to load when I checked.");
  else if (sig.fetchMs && sig.fetchMs < 1200) ok("fast", "It loads quickly.");
  if (sig.legacy) bad("legacy", 10, "Old-style build", "It's built in an older style that doesn't hold up on modern phones and browsers.");
  if (sig.thin) bad("thin", 10, "Almost no content", "There's very little on the page, so there isn't much to tell a customer why to choose you.");
  if (sig.reviewProof === false && !sig.thin && !sig.parked && !sig.placeholder) bad("no_reviews", 5, "No reviews shown on their site", "I couldn't find any customer reviews or testimonials on your home page, so someone choosing between you and a competitor has nothing to go on.");
  else if (sig.reviewProof === true) ok("reviews", "You show customer reviews on your site, which helps new customers trust you.");
  if (!sig.localBusinessSchema) bad("schema", 2, "No local-business markup", "Google isn't told your address, hours and services in a form it can use.");
  else ok("schema", "It tells Google your business details in a form it can use.");
  issues.sort((a, b) => b.pts - a.pts);
  return { issues, good };
}

// ---------------------------------------------------------------- the score
export const TIER_CUTS = { hot: 70, warm: 52, cool: 34 };
const VALUE_BASE = [0, 6, 9, 12, 15, 18];
const FREE_MAIL = /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|aol|rogers|bell|sympatico|telus|shaw|videotron|cogeco|eastlink|sasktel|mts)\.(com|ca|net)$/i;

export function ownerOperated(lead, enrich) {
  if (isChainName(lead.name) || lead.brand || lead.multi >= 3) return false;
  if (lead.operator) return true;
  if (/['’]s\b|\b(sons?|bros\.?|brothers|family)\b/i.test(lead.name)) return true;
  if (enrich && enrich.people && enrich.people.length) return true;
  const mails = [lead.email, ...((enrich && enrich.emails) || []).map((e) => e.email)].filter(Boolean);
  return mails.some((e) => FREE_MAIL.test(e.split("@")[1] || ""));
}

export function scoreLead(lead, enrich, ctx = {}) {
  const now = ctx.now || new Date();
  const meta = ctx.meta || {};
  const cat = categoryById(lead.catId);
  const reasons = [], flags = [];
  const R = (k, text, pts) => reasons.push({ k, text, pts });

  const site = (enrich && (enrich.finalUrl || enrich.site)) || lead.website || "";
  const host = hostOf(site);
  const hk = hostKind(host);
  const st = enrich && enrich.status;
  const sig = enrich && enrich.signals;
  const chain = isChainName(lead.name) || !!lead.brand;
  const multi = lead.multi >= 3;
  const people = (enrich && enrich.people) || [];
  const socials = { ...(lead.facebook ? { facebook: lead.facebook } : {}), ...(lead.instagram ? { instagram: lead.instagram } : {}), ...((enrich && enrich.socials) || {}) };

  // ---- track
  let track, trackLabel, need = 0;
  const noSite = !lead.website;
  const socialOnly = (!noSite && hk !== "site") || (enrich && ["social_only", "directory", "dead_builder"].includes(enrich.kind));
  const dead = st === "dead_dns" || (sig && sig.parked);
  const placeholder = sig && sig.placeholder;
  const unverified = enrich && ["unreachable", "http_error", "refused", "blocked_host", "robots_blocked", "error", "bad_url"].includes(st);
  if (noSite) {
    track = "A";
    if (meta.noSiteConfirmed) { need = 36; trackLabel = "No website (confirmed)"; R("need", "Confirmed: no website of their own", 36); }
    else { need = 24; trackLabel = "No website listed (unconfirmed)"; R("need", "No website in the map data. Unconfirmed: the map may just be missing it. Search for one and tick \"confirmed\" to score it fully.", 24); }
    if (socials.facebook || socials.instagram) { need += 4; R("need", "They keep a social page but have no site, so they care about being found online", 4); }
  } else if (socialOnly) {
    track = "A"; trackLabel = "Social / directory page only"; need = 38; R("need", enrich && enrich.note ? enrich.note : "Their \"website\" is a social or directory page, not a site of their own", 38);
  } else if (dead) {
    track = "A"; trackLabel = st === "dead_dns" ? "Website address is dead" : "Website is parked / for sale"; need = 40; R("need", st === "dead_dns" ? "The web address no longer exists, so customers hit a dead end" : "The site is a parked or for-sale page", 40);
  } else if (placeholder) {
    track = "A"; trackLabel = "Placeholder site"; need = 34; R("need", "The site is just a \"coming soon / under construction\" page", 34);
  } else {
    track = "B";
    if (!enrich) { trackLabel = "Has a website (not scanned yet)"; need = 14; R("need", "Not scanned yet. Open the card to read their site.", 14); }
    else if (st === "ssl_error") { trackLabel = "Website has a security error"; need = 28; R("need", "Browsers show a security warning on their site (invalid or expired certificate)", 28); }
    else if (unverified) { trackLabel = "Website wouldn't load for us"; need = 16; R("need", st === "robots_blocked" ? "The site asks bots not to read it. Check it by hand." : "Their site didn't load for us. Check it by hand: it may be down, which would make them a hot lead.", 16); flags.push("Check the site by hand"); }
    else if (sig) {
      trackLabel = "Has a website";
      const { issues } = siteFindings(sig, { host, now });
      let sum = 0;
      for (const i of issues) { sum += i.pts; R("need", i.short, i.pts); }
      need = Math.min(45, sum);
      if (!issues.length) R("need", "Their site passes the basic checks, so there's little to pitch", 0);
      if (sum > 45) R("need", "Capped at 45 (plenty to fix)", 0);
    }
  }

  // ---- general offers (not website-related): website flaws are irrelevant, so score on fit instead
  if (ctx.general) {
    for (let i = reasons.length - 1; i >= 0; i--) if (reasons[i].k === "need") reasons.splice(i, 1);
    const own0 = ownerOperated(lead, enrich);
    track = "B"; trackLabel = "Local business"; need = 20; R("need", "A local business of the kind you can serve directly", 20);
    if (own0) { need += 12; R("need", "Looks owner-operated: you'd talk to the person who decides", 12); }
    if (noSite || socialOnly) { need += 5; R("need", "Small operation with a light online footprint, so likely short on spare time", 5); }
    need = Math.min(45, need);
  }

  // ---- value
  const owner = ownerOperated(lead, enrich);
  const tier = cat ? cat.tier : 3;
  let value = VALUE_BASE[Math.max(1, Math.min(5, tier))];
  R("value", cat ? `${cat.label}: typical client value ${tier} of 5` : "Business type not rated: average client value assumed", value);
  if (owner) { value = Math.min(20, value + 3); R("value", "Looks owner-operated (family/personal name, personal email, or a named owner), so you'd deal with the decision-maker", 3); }
  value = Math.min(20, value);

  // ---- timing
  const season = seasonInfo(cat, now);
  R("timing", season.label, season.points);

  // ---- reach
  const emails = (enrich && enrich.emails) || [];
  const own = emails.find((e) => e.ownDomain);
  let reach = 0;
  if (own) { reach += 14; R("reach", `Published email on their own site: ${own.email}`, 14); }
  else if (emails.length) { reach += 12; R("reach", `Email published on their site: ${emails[0].email}`, 12); }
  else if (lead.email) { reach += 10; R("reach", `Email listed in the map data: ${lead.email}`, 10); }
  const phone = lead.phone || (enrich && enrich.phones && enrich.phones[0] && enrich.phones[0].phone) || "";
  if (phone) { reach += 8; R("reach", "Has a phone number", 8); }
  if (people.length) { reach += 3; R("reach", `Named person found: ${people[0].name}${people[0].role ? " (" + people[0].role + ")" : ""}`, 3); }
  const social = socials.facebook || socials.instagram || socials.linkedin;
  if (!reach && social) { reach += 4; R("reach", "Only reachable by social DM so far", 4); }
  reach = Math.min(25, reach);

  let total = need + value + season.points + reach;
  let tierLabel;

  // ---- hard rules that override the arithmetic
  const dnc = ctx.dnc && (ctx.dnc.has(normName(lead.name)) || (host && ctx.dnc.has(host)));
  if (chain) { total = Math.min(total, 12); flags.push("Chain / franchise: skip"); }
  if (multi && !chain) { total = Math.min(total, 28); flags.push(`Same name in ${lead.multi} places: likely a franchise or multi-location`); }
  if (sig && sig.noSolicit) { total = Math.min(total, 10); flags.push("Their site says no solicitation: do not pitch"); }
  if (dnc) { total = Math.min(total, 5); flags.push("On your do-not-contact list"); }
  if (!emails.length && !lead.email && !phone && !social) { total = Math.min(total, 30); flags.push("No way to reach them yet"); }
  total = Math.max(0, Math.min(100, Math.round(total)));
  const skip = chain || dnc || (sig && sig.noSolicit);
  tierLabel = skip ? "skip" : total >= TIER_CUTS.hot ? "hot" : total >= TIER_CUTS.warm ? "warm" : total >= TIER_CUTS.cool ? "cool" : "low";

  // ---- what to do
  let angle;
  if (ctx.general) angle = "Direct pitch";
  else if (track === "A") angle = "No-website pitch";
  else if (!enrich) angle = "Scan with HindSited first";
  else if (need >= 14) angle = "HindSited report pitch";
  else angle = "Low priority: site looks healthy";
  let bestMove;
  if (emails.length || lead.email) bestMove = { kind: "email", label: "Email first" };
  else if (phone) bestMove = { kind: "call", label: "Call first" };
  else if (social) bestMove = { kind: "social", label: "Message them on social" };
  else bestMove = { kind: "research", label: "Find a contact by hand" };

  return { total, parts: { need, value, timing: season.points, reach }, track, trackLabel, tier: tierLabel, reasons, flags, angle, bestMove, season, owner, chain };
}

export const TIER_ORDER = { hot: 0, warm: 1, cool: 2, low: 3, skip: 4 };
// The score is out of 100: these are the most each part can add, and the totals where a lead becomes hot / warm / cool.
export const SCORE_WEIGHTS = { need: 45, value: 20, timing: 10, reach: 25 };

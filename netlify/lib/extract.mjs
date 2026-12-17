// Pure parsing of a business website's HTML. No network. Everything returned is
// something the page actually published; nothing is guessed or constructed.

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", commat: "@", period: ".", lpar: "(", rpar: ")", ndash: "-", mdash: "-", copy: "(c)" };
export function decodeEntities(s) {
  return String(s || "")
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => { const c = parseInt(h, 16); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ""; })
    .replace(/&#(\d+);?/g, (_, d) => { const c = parseInt(d, 10); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ""; })
    .replace(/&([a-z]+);/gi, (m, n) => (ENT[n.toLowerCase()] !== undefined ? ENT[n.toLowerCase()] : m));
}

export function visibleText(html) {
  return decodeEntities(
    String(html || "")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/address|\/footer|\/header)\b[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  ).replace(/[ \t\f\v ]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ----------------------------------------------------------------- emails
const JUNK_DOMAINS = new Set(["example.com", "example.org", "domain.com", "email.com", "yourdomain.com", "yoursite.com", "mysite.com", "sentry.io", "wixpress.com", "sentry-next.wixpress.com", "schema.org", "w3.org", "google.com", "facebook.com", "wordpress.org", "wordpress.com", "wp.com", "gravatar.com", "cloudflare.com", "godaddy.com", "squarespace.com", "wix.com", "shopify.com", "yourcompany.com", "company.com", "test.com", "sample.com"]);
const JUNK_LOCAL = new Set(["name", "email", "yourname", "your-name", "youremail", "user", "username", "test", "example", "someone", "firstname", "lastname", "first.last", "john.doe", "jane.doe", "you", "your.email", "name.surname", "johndoe", "janedoe", "noreply", "no-reply", "donotreply", "do-not-reply", "mailer-daemon", "postmaster", "webmaster", "abuse", "privacy", "unsubscribe"]);
const BAD_TLD = /\.(png|jpe?g|gif|svg|webp|avif|css|js|json|woff2?|ttf|ico|pdf|zip|mp4|html?)$/i;
const FREE_MAIL = /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|aol|rogers|bell|sympatico|telus|shaw|videotron|cogeco|eastlink|sasktel|mts|xplornet)\.(com|ca|net)$/i;
import { looksLikePerson } from "../../public/js/person.js";
export { looksLikePerson };
const ROLE_LOCAL = /^(info|contact|hello|hi|office|sales|admin|enquiries|inquiries|service|services|support|bookings?|reception|team|mail|general|orders?)$/i;

function deobfuscate(t) {
  return t
    .replace(/\s*[\[\(\{]\s*at\s*[\]\)\}]\s*/gi, "@")
    .replace(/\s+at\s+(?=[a-z0-9-]+\s*(?:\[dot\]|\(dot\)|\.)\s*[a-z]{2,})/gi, "@")
    .replace(/\s*[\[\(\{]\s*dot\s*[\]\)\}]\s*/gi, ".");
}
export function cleanEmail(raw) {
  let e = String(raw || "").trim().toLowerCase().replace(/^mailto:/, "").replace(/[<>"'`,;:)\]}]+$/g, "").replace(/^[<(\["'`]+/, "");
  e = e.split("?")[0];
  if (!/^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}$/.test(e)) return null;
  if (e.length > 80 || BAD_TLD.test(e) || /@\d+x\./.test(e) || e.includes("..")) return null;
  const [local, domain] = e.split("@");
  if (JUNK_DOMAINS.has(domain) || JUNK_LOCAL.has(local) || /^[0-9a-f]{16,}$/.test(local)) return null;
  if (/(sentry|wixpress|cloudfront|amazonaws|googleusercontent)\./.test(domain)) return null;
  return e;
}
export function extractEmails(html, text, page = "/") {
  const found = new Map();
  const add = (raw, via) => { const e = cleanEmail(raw); if (e && !found.has(e)) found.set(e, { email: e, via, page }); };
  const decodedHtml = decodeEntities(html);
  for (const m of decodedHtml.matchAll(/mailto:([^"'\s<>]+)/gi)) {
    let v = m[1]; try { v = decodeURIComponent(v); } catch { /* keep raw */ }
    for (const part of v.split(/[,;]/)) add(part, "mailto");
  }
  const hay = deobfuscate(text) + "\n" + deobfuscate(decodedHtml.replace(/<[^>]+>/g, " "));
  for (const m of hay.matchAll(/[a-z0-9][a-z0-9._%+'-]{0,60}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}/gi)) add(m[0], "text");
  return [...found.values()].map((x) => {
    const [local, domain] = x.email.split("@");
    return { ...x, role: !ROLE_LOCAL.test(local) && looksLikePerson(local) ? "personal" : "role", freeMail: FREE_MAIL.test(domain), domain };
  });
}

// ----------------------------------------------------------------- phones
export function formatPhone(a, b, c) { return `+1 (${a}) ${b}-${c}`; }
export function extractPhones(html, text, page = "/") {
  const found = new Map();
  const add = (a, b, c, via, ctx) => {
    if (/fax/i.test(ctx || "")) return;
    const key = a + b + c;
    if (!found.has(key)) found.set(key, { phone: formatPhone(a, b, c), via, page });
  };
  for (const m of decodeEntities(html).matchAll(/href=["']tel:([^"']+)["']/gi)) {
    const d = m[1].replace(/[^\d]/g, "").replace(/^1(?=\d{10}$)/, "");
    if (/^[2-9]\d{2}[2-9]\d{2}\d{4}$/.test(d)) add(d.slice(0, 3), d.slice(3, 6), d.slice(6), "tel-link", "");
  }
  const re = /(?<![\d.])(?:\+?1[\s.-]?)?\(?([2-9]\d{2})\)?[\s.-]?([2-9]\d{2})[\s.-]?(\d{4})(?![\d])/g;
  for (const m of text.matchAll(re)) add(m[1], m[2], m[3], "text", text.slice(Math.max(0, m.index - 12), m.index));
  return [...found.values()].slice(0, 5);
}

// ----------------------------------------------------------------- socials
const SKIP_SEG = {
  facebook: new Set(["sharer", "sharer.php", "share.php", "share", "dialog", "plugins", "tr", "login", "login.php", "policies", "privacy", "help", "watch", "events", "groups", "hashtag", "photo", "photo.php", "permalink.php", "story.php", "reel", "reels", "l.php"]),
  instagram: new Set(["p", "reel", "reels", "explore", "accounts", "stories", "tv", "direct"]),
  twitter: new Set(["intent", "share", "home", "search", "hashtag", "i", "login", "tweet"]),
  linkedin: new Set(["sharearticle", "shareArticle", "share", "feed", "login", "signup", "pub", "jobs"]),
  tiktok: new Set(["embed", "discover", "tag", "video"]),
  pinterest: new Set(["pin", "pin-builder", "ideas", "search", "login"]),
  youtube: new Set(["watch", "embed", "results", "playlist", "shorts", "feed", "redirect", "iframe_api", "s"]),
};
export function classifySocial(href) {
  let u; try { u = new URL(href); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|web|en-gb|en-ca)\./, "");
  const segs = u.pathname.split("/").filter(Boolean);
  const first = (segs[0] || "").toLowerCase();
  const clean = (p) => `https://${p}${u.pathname.replace(/\/+$/, "")}`;
  if ((host === "facebook.com" || host === "fb.com" || host === "fb.me") && segs.length) {
    if (SKIP_SEG.facebook.has(first)) return null;
    if (first === "pages" || first === "people") return { platform: "facebook", url: `https://facebook.com${u.pathname.replace(/\/+$/, "")}` };
    if (first === "profile.php") return u.searchParams.get("id") ? { platform: "facebook", url: `https://facebook.com/profile.php?id=${u.searchParams.get("id")}` } : null;
    return { platform: "facebook", url: `https://facebook.com/${segs[0]}` };
  }
  if (host === "instagram.com" && segs.length && !SKIP_SEG.instagram.has(first)) return { platform: "instagram", url: `https://instagram.com/${segs[0]}` };
  if ((host === "twitter.com" || host === "x.com") && segs.length && !SKIP_SEG.twitter.has(first)) return { platform: "twitter", url: `https://x.com/${segs[0]}` };
  if (host === "linkedin.com" && segs.length >= 2 && ["company", "in", "school"].includes(first) && !SKIP_SEG.linkedin.has(first)) return { platform: "linkedin", url: `https://linkedin.com/${segs[0]}/${segs[1]}` };
  if (host === "tiktok.com" && segs.length && first.startsWith("@")) return { platform: "tiktok", url: `https://tiktok.com/${segs[0]}` };
  if (host === "youtube.com" && segs.length && !SKIP_SEG.youtube.has(first)) {
    if (first.startsWith("@") || ["channel", "c", "user"].includes(first)) return { platform: "youtube", url: `https://youtube.com/${segs.slice(0, first.startsWith("@") ? 1 : 2).join("/")}` };
    return null;
  }
  if (host === "pinterest.com" && segs.length && !SKIP_SEG.pinterest.has(first)) return { platform: "pinterest", url: `https://pinterest.com/${segs[0]}` };
  if (host === "g.page" || host === "maps.app.goo.gl" || host === "goo.gl" && first === "maps" || (/(^|\.)google\.[a-z.]+$/.test(host) && /^\/maps\//.test(u.pathname))) return { platform: "google", url: u.href };
  return null;
}
export function extractSocials(html) {
  const out = {};
  for (const m of decodeEntities(html).matchAll(/href=["']([^"']+)["']/gi)) {
    const c = classifySocial(m[1]);
    if (c && !out[c.platform]) out[c.platform] = c.url;
  }
  return out;
}

// ----------------------------------------------------------------- people
const NAME_TOKEN = "[A-Z][a-z]{1,20}(?:['’-][A-Z]?[a-z]{1,15})?";
const NAME_RE = `${NAME_TOKEN}(?:\\s+[A-Z]\\.)?(?:\\s+(?:Mc|Mac|O['’]|De|Di|Van|Vander|Le|La)?${NAME_TOKEN}){1,2}`;
const ROLE_RE = "(?:Co-?\\s?Founder|Founder|Owner(?:\\s*(?:&|and)\\s*Operator)?|Owner-Operator|Proprietor|President|Principal|Managing Director|Director|CEO|General Manager|Manager|Operator|Master (?:Plumber|Electrician|Carpenter)|Head Chef|Chef|Dentist|Doctor|Dr\\.|Lawyer|Broker|Realtor)";
const NOT_NAME = new Set(["Our", "Team", "The", "Us", "Your", "Contact", "Services", "About", "Home", "Privacy", "Policy", "Terms", "Conditions", "Read", "More", "Learn", "Get", "Free", "Quote", "Call", "Now", "Today", "Meet", "Business", "Company", "Group", "Inc", "Ltd", "Limited", "Corporation", "Canada", "Ontario", "Quebec", "Alberta", "Toronto", "Guelph", "Hours", "Open", "Closed", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "Click", "Here", "Book", "Online", "Customer", "Customers", "Family", "Local", "Quality", "Professional", "Expert", "Licensed", "Insured", "Residential", "Commercial", "Heating", "Cooling", "Plumbing", "Electric", "Roofing", "Repair", "Installation", "Maintenance", "Emergency", "Service", "Welcome", "Hello", "Location", "Locations", "Address", "Phone", "Email", "Facebook", "Instagram", "Rights", "Reserved", "Copyright", "Design", "Designed", "Website", "Web", "Digital", "Marketing", "Gallery", "Reviews", "Blog", "News", "Careers", "Hiring", "Shop", "Store", "Menu", "Cart", "Account", "Login", "Sign", "Subscribe", "Newsletter", "Follow", "Share", "Tweet", "Pin", "Like", "Post", "Posted", "By", "Admin", "Staff", "Member", "Members", "Years", "Year", "Experience", "Since", "Established", "Proudly", "Serving", "Family-Owned", "Owned", "Operated", "Locally"]);
export function validPersonName(n) {
  const toks = n.replace(/[.,]/g, " ").split(/\s+/).filter(Boolean);
  if (toks.length < 2 || toks.length > 4 || n.length > 40) return false;
  return !toks.some((t) => NOT_NAME.has(t) || NOT_NAME.has(t.replace(/\.$/, "")));
}
function walkLd(node, out, depth = 0) {
  if (!node || depth > 6) return;
  if (Array.isArray(node)) { node.forEach((n) => walkLd(n, out, depth + 1)); return; }
  if (typeof node !== "object") return;
  const types = [].concat(node["@type"] || []).map(String);
  if (types.includes("Person") && typeof node.name === "string") out.push({ name: node.name.trim(), role: typeof node.jobTitle === "string" ? node.jobTitle.trim() : "", via: "structured-data", confidence: "high" });
  for (const k of ["founder", "founders", "employee", "employees", "member", "owner", "contactPoint", "@graph", "mainEntity", "provider", "publisher"]) if (node[k]) walkLd(node[k], out, depth + 1);
}
export function extractPeople(html, text, page = "/") {
  const out = [];
  for (const m of String(html || "").matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walkLd(JSON.parse(m[1].trim()), out); } catch { /* ignore bad JSON-LD */ }
  }
  const lines = String(text || "").split("\n").slice(0, 400);
  const patterns = [
    [new RegExp(`\\b(${ROLE_RE})\\s*[:\\-–—|,]\\s*(${NAME_RE})\\b`, "g"), 2, 1],
    [new RegExp(`\\b(${NAME_RE})\\s*[,\\-–—|(]\\s*(${ROLE_RE})\\b`, "g"), 1, 2],
    [new RegExp(`\\b(?:Founded|Owned|Operated|Run|Started|Established)\\s+by\\s+(${NAME_RE})\\b`, "g"), 1, null],
    [new RegExp(`\\b(?:I['’]m|I am|My name is|Hi,? I['’]m)\\s+(${NAME_RE})\\b`, "g"), 1, null],
  ];
  for (const line of lines) {
    if (line.length > 220) continue;
    for (const [re, ni, ri] of patterns) {
      re.lastIndex = 0;
      for (const m of line.matchAll(re)) {
        const name = m[ni].trim();
        if (!validPersonName(name)) continue;
        out.push({ name, role: ri ? m[ri].replace(/\s+/g, " ").trim() : "", via: "page-text", confidence: ri ? "medium" : "low" });
      }
    }
  }
  const seen = new Set(); const res = [];
  for (const p of out) {
    if (!validPersonName(p.name) && p.via !== "structured-data") continue;
    const k = p.name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k); res.push({ ...p, page });
  }
  return res.slice(0, 5);
}

// ----------------------------------------------------------------- site signals
const PARKED = /(domain (name )?(is )?for sale|this domain (may be|is) for sale|buy this domain|parked (free|domain)|domain parking|parking page|sedoparking|hugedomains|afternic|dan\.com\/buy|account suspended|site (not|isn['’]t) (published|available)|default web ?(server )?page|apache2? (ubuntu )?default|welcome to nginx|index of \/|this site can['’]t be reached|website (has )?expired|domain (has )?expired)/i;
const PLACEHOLDER = /(coming soon|under construction|site is under development|website (is )?(coming|under)|launching soon|be right back|check back soon)/i;
const FREE_SUBDOMAIN = /(wixsite\.com|weebly\.com|godaddysites\.com|business\.site|blogspot\.com|wordpress\.com|webs\.com|jimdosite\.com|square\.site|mystrikingly\.com|carrd\.co|sites\.google\.com|netlify\.app|vercel\.app|github\.io|myportfolio\.com|yolasite\.com|webnode\.[a-z]+)$/i;
export function hostIsFreeSubdomain(host) { return FREE_SUBDOMAIN.test(host || ""); }
const DIRECTORY_HOSTS = /(^|\.)(yelp\.(com|ca)|yellowpages\.(ca|com)|411\.ca|mapquest\.com|tripadvisor\.[a-z.]+|linktr\.ee|linktree\.com|bing\.com|google\.[a-z.]+|g\.page|goo\.gl|maps\.app\.goo\.gl|homestars\.com|houzz\.[a-z.]+|bbb\.org|canpages\.ca|ca\.indeed\.com|glassdoor\.[a-z.]+|trustpilot\.com|opentable\.[a-z.]+|ubereats\.com|doordash\.com|skipthedishes\.com|booksy\.com|fresha\.com|vagaro\.com)$/i;
const SOCIAL_HOSTS = /(^|\.)(facebook\.com|fb\.com|fb\.me|instagram\.com|twitter\.com|x\.com|linkedin\.com|tiktok\.com|youtube\.com|pinterest\.com|snapchat\.com|threads\.net)$/i;
export function classifyHost(host) {
  const h = String(host || "").toLowerCase();
  if (SOCIAL_HOSTS.test(h)) return "social";
  if (DIRECTORY_HOSTS.test(h)) return "directory";
  if (/(^|\.)business\.site$/.test(h)) return "dead-builder"; // Google's free sites were shut down
  return "site";
}
const BUILDERS = [
  ["Wix", /wixstatic\.com|static\.parastorage\.com|wix\.com\/|X-Wix/i], ["Squarespace", /squarespace\.com|static1\.squarespace|squarespace-cdn/i], ["WordPress", /wp-content|wp-includes|wp-json/i],
  ["Shopify", /cdn\.shopify\.com|shopify\.com\/s\/|Shopify\.theme/i], ["Weebly", /weebly\.com|editmysite\.com/i], ["GoDaddy Builder", /img1\.wsimg\.com|godaddysites|websitebuilder\.godaddy/i],
  ["Webflow", /webflow\.com|assets-global\.website-files|data-wf-page/i], ["Jimdo", /jimdo(site|cdn)?\.com/i], ["Duda", /multiscreensite\.com|dudaone|duda\.co/i], ["Site123", /site123\.(me|com)/i], ["Google Sites", /sites\.google\.com/i],
];
export function detectBuilder(html, generator) {
  const g = String(generator || "");
  for (const [name] of BUILDERS) if (g && g.toLowerCase().includes(name.toLowerCase().split(" ")[0])) return name;
  for (const [name, re] of BUILDERS) if (re.test(g) || re.test(html)) return name;
  return "";
}
function metaContent(html, name) {
  const re = new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*>`, "i");
  const tag = (html.match(re) || [])[0];
  if (!tag) return "";
  const c = tag.match(/content=["']([^"']*)["']/i);
  return c ? decodeEntities(c[1]).trim() : "";
}
// Does the home page show customer reviews anywhere? Reads only what the page itself shows: rating markup, a link to a review
// site, a review widget, or a testimonials / reviews heading. It cannot see a Google rating, so "none found" means "none on their site".
export function reviewSignals(html, text) {
  const kinds = [];
  if (/"@type"\s*:\s*"(?:AggregateRating|Review)"|itemprop=["'](?:ratingValue|reviewRating|aggregateRating)["']/i.test(html)) kinds.push("markup");
  if (/href=["'][^"']*(?:g\.page\/r\/|writereview|yelp\.(?:com|ca)\/biz|tripadvisor\.[a-z.]+\/(?:Restaurant|Hotel|Attraction)_Review|homestars\.com|trustpilot\.com|bbb\.org\/[^"']*profile)/i.test(html)) kinds.push("link");
  if (/elfsight|trustindex|birdeye|podium\.com|reviewsonmywebsite|shapo\.io|embedsocial|grade\.us|reviews\.io|yotpo|google-reviews|googlereviews|featurable/i.test(html)) kinds.push("widget");
  if (/\b(?:testimonials?|customer reviews?|client reviews?|google reviews?|what (?:our )?(?:customers|clients|people|patients) (?:say|are saying)|reviews from our|our reviews|five[- ]star|5[- ]star)\b|\u2605{3,}|\u2B50/i.test(text)) kinds.push("text");
  return kinds;
}
export function analyzeSite(html, text, { finalUrl = "", fetchMs = 0, now = new Date() } = {}) {
  const lower = html.toLowerCase();
  const title = decodeEntities(((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "")).replace(/\s+/g, " ").trim();
  const description = metaContent(html, "description");
  const generator = metaContent(html, "generator");
  const viewport = /<meta[^>]+name=["']viewport["']/i.test(html);
  const h1 = /<h1[\s>]/i.test(html);
  const years = [];
  for (const m of text.matchAll(/(?:©|\(c\)|copyright)\s*(?:20\d{2}|19\d{2})?\s*[-–—]?\s*(20\d{2}|19\d{2})/gi)) years.push(parseInt(m[1], 10));
  for (const m of html.matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–—]\s*)?(20\d{2}|19\d{2})/gi)) years.push(parseInt(m[1], 10));
  const maxY = now.getFullYear() + 1;
  const valid = years.filter((y) => y >= 1995 && y <= maxY);
  const copyrightYear = valid.length ? Math.max(...valid) : null;
  const hasForm = /<form[\s\S]{0,4000}?(<textarea|type=["']email["']|name=["'](email|message|phone)["'])/i.test(html);
  const telLink = /href=["']tel:/i.test(html);
  const emailLink = /href=["']mailto:/i.test(html);
  const ldTypes = [...html.matchAll(/"@type"\s*:\s*"([^"]+)"/g)].map((m) => m[1]);
  const localBusinessSchema = ldTypes.some((t) => /LocalBusiness|Plumber|Electrician|HVACBusiness|RoofingContractor|GeneralContractor|Restaurant|Dentist|Store|AutoRepair|HomeAndConstructionBusiness|ProfessionalService|BeautySalon|HealthAndBeautyBusiness|LegalService|Organization/i.test(t));
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)];
  const noAlt = imgs.filter((m) => !/\balt=["'][^"']+["']/i.test(m[0])).length;
  const legacy = /<frameset|<marquee|<blink|swfobject|\.swf["']|<font\s|<center>|bgcolor=/i.test(html) || (lower.match(/<table/g) || []).length >= 6 && !viewport;
  const parked = PARKED.test(title + " " + text.slice(0, 1500));
  const placeholder = !parked && PLACEHOLDER.test(title + " " + text.slice(0, 800)) && text.length < 1500;
  const thin = text.replace(/\s+/g, " ").length < 250;
  const noSolicit = /(no\s+(unsolicited|soliciting|solicitation|sales\s+calls|salespeople)|do\s+not\s+(email|contact|call)\s+(us\s+)?(with|about)\s+(offers?|services?|sales)|unsolicited\s+(emails?|offers?|proposals?)\s+(will\s+be\s+)?(ignored|deleted|not\s+(accepted|welcome)))/i.test(text);
  const https = /^https:/i.test(finalUrl);
  const reviewKinds = reviewSignals(html, text);
  return {
    https, title, titleLen: title.length, description, descriptionLen: description.length, generator, builder: detectBuilder(html, generator),
    viewport, h1, copyrightYear, copyrightAge: copyrightYear ? Math.max(0, now.getFullYear() - copyrightYear) : null,
    hasForm, telLink, emailLink, localBusinessSchema, reviewProof: reviewKinds.length > 0, reviewKinds, images: imgs.length, imagesNoAlt: noAlt, legacy, parked, placeholder, thin, noSolicit,
    fetchMs, textLength: text.length,
  };
}

// internal pages worth fetching for contact details and people
// extended (U.S. mode): also leadership, press and newsroom pages, and read up to 5 pages instead of 3.
export function discoverContactPages(html, baseUrl, { extended = false } = {}) {
  let base; try { base = new URL(baseUrl); } catch { return []; }
  const bare = (h) => h.replace(/^www\./, "");
  const scored = new Map();
  for (const m of decodeEntities(html).matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi)) {
    let u; try { u = new URL(m[1], base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || bare(u.hostname) !== bare(base.hostname)) continue;
    if (/\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|mp4|mp3)$/i.test(u.pathname)) continue;
    const path = u.pathname.toLowerCase();
    const label = m[2].replace(/<[^>]+>/g, " ").toLowerCase();
    let s = 0;
    if (/contact/.test(path) || /contact/.test(label)) s = 5;
    else if (/(about|our-story|who-we-are|meet|team|staff|people|owner|our-company|company)/.test(path) || /(about|our story|meet|team)/.test(label)) s = 3;
    else if (/(location|find-us|visit|hours)/.test(path)) s = 2;
    else if (extended && (/(leadership|management|executives?|founders?|press|media|newsroom)/.test(path) || /(leadership|our leaders|press|newsroom)/.test(label))) s = 3;
    if (!s || u.pathname === "/" || u.pathname === base.pathname) continue;
    u.hash = ""; u.search = "";
    const k = u.href;
    if (!scored.has(k) || scored.get(k) < s) scored.set(k, s);
  }
  return [...scored.entries()].sort((a, b) => b[1] - a[1]).slice(0, extended ? 5 : 3).map(([u]) => u);
}

// robots.txt: only the blanket "everyone is disallowed" case is honoured here
export function robotsBlocksAll(txt) {
  const lines = String(txt || "").split(/\r?\n/).map((l) => l.replace(/#.*$/, "").trim()).filter(Boolean);
  let inStar = false, sawAgentLine = false, disallowAll = false, allowAny = false;
  for (const l of lines) {
    const m = l.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === "user-agent") { if (sawAgentLine && !inStar) { /* new group */ } inStar = v === "*"; sawAgentLine = true; continue; }
    if (!inStar) continue;
    if (k === "disallow" && v === "/") disallowAll = true;
    if (k === "allow" && v && v !== "") allowAny = true;
  }
  return disallowAll && !allowAny;
}

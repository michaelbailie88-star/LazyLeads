// Pure: read a business's OWN website HTML and work out its brand and contact details for sender setup.
// Only reports what the page publishes. Nothing is guessed.
import { decodeEntities, visibleText } from "./extract.mjs";

const attr = (tag, name) => { const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag); return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? "") : ""; };
const tags = (html, name) => [...String(html || "").matchAll(new RegExp(`<${name}\\b[^>]*>`, "gi"))].map((m) => m[0]);
const meta = (html, key) => { for (const t of tags(html, "meta")) { const k = (attr(t, "property") || attr(t, "name")).toLowerCase(); if (k === key) return attr(t, "content").trim(); } return ""; };
const clean = (s) => decodeEntities(String(s || "")).replace(/\s+/g, " ").trim();

// ---------- colours
const hex6 = (h) => { h = String(h).replace("#", "").toLowerCase(); if (h.length === 3) h = h.split("").map((c) => c + c).join(""); return /^[0-9a-f]{6}$/.test(h) ? "#" + h : null; };
export function hsl(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return { s, l };
}
const usable = (hex) => { if (!hex) return false; const { s, l } = hsl(hex); return s >= 0.28 && l >= 0.12 && l <= 0.78; }; // a real brand colour: not grey, white, black or pastel
export function pickAccent(html, css = "") {
  const all = String(html || "") + "\n" + css;
  const tc = hex6(meta(html, "theme-color")), tile = hex6(meta(html, "msapplication-tilecolor"));
  if (usable(tc)) return { accent: tc, via: "theme-color" };
  if (usable(tile)) return { accent: tile, via: "tile colour" };
  for (const m of all.matchAll(/--([a-z0-9-]*(?:primary|brand|accent|main|theme)[a-z0-9-]*)\s*:\s*(#[0-9a-f]{3,8})\b/gi)) { const c = hex6(m[2].slice(0, 7)); if (usable(c)) return { accent: c, via: "site colour variable" }; }
  const freq = new Map();
  for (const m of all.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) { const c = hex6(m[1]); if (usable(c)) freq.set(c, (freq.get(c) || 0) + 1); }
  const top = [...freq.entries()].sort((a, b) => b[1] - a[1]);
  if (top.length) return { accent: top[0][0], via: "most-used colour", palette: top.slice(0, 5).map((x) => x[0]) };
  return { accent: null, via: "" };
}

// ---------- logo
const rank = (u) => (/\.(png|webp)(\?|$)/i.test(u) ? 0 : /\.(jpe?g)(\?|$)/i.test(u) ? 1 : 2);
function abs(u, base) { try { const x = new URL(u, base); if (x.protocol === "http:") x.protocol = "https:"; return x.protocol === "https:" ? x.href : ""; } catch { return ""; } }
export function pickLogo(html, base) {
  const cands = [];
  for (const m of String(html || "").matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const walk = (o) => { if (!o || typeof o !== "object") return; if (o.logo) { const l = typeof o.logo === "string" ? o.logo : o.logo.url || o.logo.contentUrl; if (l) cands.push({ u: l, w: 0 }); } for (const v of Object.values(o)) walk(v); }; walk(JSON.parse(m[1])); } catch { /* ignore bad JSON-LD */ }
  }
  for (const t of tags(html, "img")) {
    const src = attr(t, "data-src") || attr(t, "src"); if (!src || /^data:/.test(src)) continue;
    if (/logo/i.test(src + " " + attr(t, "alt") + " " + attr(t, "class") + " " + attr(t, "id"))) cands.push({ u: src, w: 1 });
  }
  for (const t of tags(html, "link")) { if (/apple-touch-icon/i.test(attr(t, "rel"))) { const sz = parseInt(attr(t, "sizes"), 10) || 100; cands.push({ u: attr(t, "href"), w: sz >= 120 ? 2 : 3 }); } }
  const og = meta(html, "og:image"); if (og) cands.push({ u: og, w: 4 });
  const seen = new Set(), list = [];
  for (const c of cands) { const u = abs(c.u, base); if (!u || seen.has(u)) continue; seen.add(u); list.push({ u, w: c.w, svg: /\.svg(\?|$)/i.test(u) }); }
  const ok = list.filter((x) => !x.svg); // Gmail and most inboxes don't display SVG
  ok.sort((a, b) => a.w - b.w || rank(a.u) - rank(b.u));
  return { logoUrl: ok[0] ? ok[0].u : "", svgOnly: !ok.length && list.some((x) => x.svg) };
}

// ---------- name, tagline, address
export function pickName(html, host) {
  let ld = "";
  for (const m of String(html || "").matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { const walk = (o) => { if (!o || typeof o !== "object" || ld) return; if (typeof o.name === "string" && /Organization|LocalBusiness|Store|Restaurant|ProfessionalService|Corporation/i.test(JSON.stringify(o["@type"] || ""))) { ld = o.name; return; } for (const v of Object.values(o)) walk(v); }; walk(JSON.parse(m[1])); } catch { /* ignore */ } }
  const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html || ""); const title = t ? clean(t[1]) : "";
  const parts = title.split(/\s+[|\-–—:·•]\s+/).map((x) => x.trim()).filter(Boolean);
  const fromTitle = parts.length > 1 ? (parts.find((p) => host && p.toLowerCase().replace(/[^a-z0-9]/g, "").includes(host.split(".")[0].replace(/[^a-z0-9]/g, "").slice(0, 6))) || parts[parts.length - 1]) : parts[0] || "";
  const name = clean(ld || meta(html, "og:site_name") || meta(html, "application-name") || fromTitle);
  return name.length >= 2 && name.length <= 60 ? name : "";
}
export function pickTagline(html) {
  const d = clean(meta(html, "og:description") || meta(html, "description")); if (!d) return "";
  const first = d.split(/(?<=[.!?])\s/)[0]; return (first.length > 150 ? first.slice(0, 147).replace(/\s\S*$/, "") + "…" : first);
}
const PROV = "AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT";
export function pickAddress(html, text) {
  for (const m of String(html || "").matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { let out = ""; const walk = (o) => { if (!o || typeof o !== "object" || out) return; if (o.streetAddress) { out = [o.streetAddress, o.addressLocality, [o.addressRegion, o.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", "); return; } for (const v of Object.values(o)) walk(v); }; walk(JSON.parse(m[1])); if (out) return clean(out); } catch { /* ignore */ }
  }
  const re = new RegExp(`(\\d{1,6}[A-Za-z]?\\s+[^\\n,|]{3,45}),?\\s+(?:(?:Unit|Suite|Ste|#)\\s*[\\w-]+,?\\s+)?([A-Za-z][A-Za-z .'-]{2,30}),?\\s+(${PROV})\\.?,?\\s+([A-Z]\\d[A-Z])\\s?(\\d[A-Z]\\d)`);
  const m = re.exec(String(text || "")); return m ? `${clean(m[1])}, ${clean(m[2])}, ${m[3]} ${m[4]} ${m[5]}` : "";
}
const OFFER_WORDS = [["web", /web ?(site)? (design|development|developer)|website|web studio|wordpress|shopify (expert|developer)/i], ["marketing", /seo|digital marketing|social media (management|marketing)|advertising agency|google ads/i], ["photo", /photograph|videograph|video production|headshots?/i], ["books", /bookkeep|accounting|payroll|tax (prep|return)/i], ["services", /cleaning|janitorial|landscap|lawn care|snow removal|property (management|maintenance)/i]];
export function guessOffer(text) { const t = String(text || "").slice(0, 6000); let best = "", n = 0; for (const [id, re] of OFFER_WORDS) { const c = (t.match(new RegExp(re.source, "gi")) || []).length; if (c > n) { n = c; best = id; } } return n >= 2 ? best : ""; }

// Assemble from home HTML (+ optional CSS and the contact details already extracted by the caller).
export function extractBrand({ html, css = "", finalUrl, contact = {} }) {
  const host = (() => { try { return new URL(finalUrl).hostname.replace(/^www\./, ""); } catch { return ""; } })();
  const text = visibleText(html);
  const { accent, via, palette } = pickAccent(html, css);
  const { logoUrl, svgOnly } = pickLogo(html, finalUrl);
  const address = pickAddress(html, text);
  const person = (contact.people || []).find((p) => p.confidence === "high") || null;
  return {
    status: "ok", website: (() => { try { return new URL(finalUrl).origin; } catch { return ""; } })(),
    business: pickName(html, host), tagline: pickTagline(html), logoUrl, logoNote: !logoUrl && svgOnly ? "Their logo is an SVG, which most inboxes can't show. Upload a PNG somewhere and paste its link." : "",
    accent: accent || "", accentVia: via, palette: palette || [], address, offerId: guessOffer(text),
    email: (contact.emails || [])[0] ? contact.emails[0].email : "", phone: (contact.phones || [])[0] ? contact.phones[0].phone : "",
    name: person ? person.name : "", socials: contact.socials || {},
  };
}

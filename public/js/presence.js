// Online presence of a business: website, Facebook, Instagram. Pure functions, no DOM.
// A "website" that is really a Facebook or Instagram page is a social-only business, not a site.
const FB = /(^|\.)(facebook|fb)\.com$/i, IG = /(^|\.)instagram\.com$/i;
const host = (u) => { try { return new URL(/^https?:\/\//i.test(u) ? u : "https://" + u).hostname.replace(/^www\./i, ""); } catch { return ""; } };
// Accepts a full link or a bare handle; returns a clean https link or "" if it isn't a page link for that network.
export function socialUrl(kind, text) {
  const t = String(text || "").trim(); if (!t) return "";
  const dom = kind === "facebook" ? "facebook.com" : "instagram.com", re = kind === "facebook" ? FB : IG;
  if (/^https?:\/\//i.test(t) || /^(www\.)?[a-z0-9.-]+\.[a-z]{2,}\//i.test(t)) {
    const h = host(t); if (!re.test(h)) return "";
    try { const u = new URL(/^https?:\/\//i.test(t) ? t : "https://" + t); const p = u.pathname.replace(/\/+$/, ""); if (!p || p === "/") return ""; if (kind === "facebook" && /^\/(search|sharer|login|groups\/?$|watch|marketplace)/i.test(p)) return ""; return `https://${dom}${p}${kind === "facebook" && /^\/profile\.php$/i.test(p) ? u.search : ""}`; } catch { return ""; }
  }
  const handle = t.replace(/^@/, ""); return /^[A-Za-z0-9._-]{2,60}$/.test(handle) ? `https://${dom}/${handle}` : "";
}
export function presenceOf(lead, enrich) {
  const l = lead || {}, soc = Object.assign({}, enrich && enrich.socials);
  let fb = socialUrl("facebook", l.facebook || soc.facebook), ig = socialUrl("instagram", l.instagram || soc.instagram), web = !!String(l.website || "").trim();
  if (web) { const h = host(l.website); if (FB.test(h)) { web = false; fb = fb || socialUrl("facebook", l.website) || l.website; } else if (IG.test(h)) { web = false; ig = ig || socialUrl("instagram", l.website) || l.website; } }
  const other = Object.keys(soc).filter((k) => k !== "facebook" && k !== "instagram" && soc[k]).length;
  const kind = web ? "site" : fb && ig ? "both" : fb ? "fb" : ig ? "ig" : "none";
  return { web, fb, ig, other, kind, group: web ? "site" : kind === "none" ? "none" : "social" };
}
export const PRESENCE_FILTERS = [["", "All"], ["nosite", "No website"], ["social", "No website, social only"], ["none", "Nothing online"], ["site", "Has a website"], ["find", "No Facebook or Instagram found yet"]];
export function matchesPresence(p, f) { return !f || (f === "nosite" ? !p.web : f === "social" ? p.group === "social" : f === "none" ? p.group === "none" : f === "site" ? p.web : f === "find" ? !p.fb && !p.ig : true); }
export function tally(list) {
  const t = { total: 0, site: 0, nosite: 0, social: 0, none: 0, fb: 0, ig: 0, both: 0, fbOnly: 0, igOnly: 0, anyFb: 0, anyIg: 0, find: 0 };
  for (const p of list) {
    t.total++; if (p.web) t.site++; else t.nosite++; if (p.group === "social") t.social++; if (p.group === "none") t.none++;
    if (p.kind === "both") t.both++; if (p.kind === "fb") t.fbOnly++; if (p.kind === "ig") t.igOnly++; if (!p.fb && !p.ig) t.find++; if (p.fb) t.anyFb++; if (p.ig) t.anyIg++;
  }
  return t;
}

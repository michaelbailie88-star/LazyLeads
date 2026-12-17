// LazyLeads - read the sender's OWN website to fill in their profile (logo, colours, contact, address). Needs a valid key or code; costs no scans.
import { normalizeUrl, safeFetch } from "../lib/guard.mjs";
import { authorize } from "../lib/access.mjs";
import { visibleText, extractEmails, extractPhones, extractSocials, extractPeople, discoverContactPages, classifySocial, decodeEntities } from "../lib/extract.mjs";
import { extractBrand, pickName, pickTagline } from "../lib/brand.mjs";

const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

// The sites this site links to as its own work: other websites linked from the home page, in page order, one per site.
// Only sites that actually load are kept; the name and one-line description come from each site's own page.
// Social networks, hosting/platform/ad/booking sites and anything on the same site are never listed.
const NOT_WORK = ["google.com","googleapis.com","gstatic.com","googletagmanager.com","facebook.com","instagram.com","linkedin.com","tiktok.com","youtube.com","youtu.be","twitter.com","x.com","pinterest.com","snapchat.com","wa.me","whatsapp.com","github.com","netlify.com","vercel.com","wix.com","squarespace.com","wordpress.org","wordpress.com","shopify.com","godaddy.com","cloudflare.com","stripe.com","paypal.com","calendly.com","apple.com","microsoft.com","amazon.com","w3.org","schema.org","mailchimp.com","brevo.com","substack.com","medium.com","linktr.ee","linktree.com","canva.com","figma.com","typekit.net","jsdelivr.net","unpkg.com","cdnjs.com","bit.ly"];
const notWork = (host) => NOT_WORK.some((d) => host === d || host.endsWith("." + d));
export const WORK_MAX = 8;
export function workCandidates(html, finalUrl) {
  let base; try { base = new URL(finalUrl); } catch { return []; }
  const own = base.hostname.replace(/^www\./, "").toLowerCase(), seen = new Set(), out = [];
  for (const m of decodeEntities(html).matchAll(/<a\b[^>]*\shref=["']([^"'#][^"']*)["']/gi)) {
    let u; try { u = new URL(m[1].trim(), base); } catch { continue; }
    if (u.protocol !== "https:" && u.protocol !== "http:") continue;
    const host = u.hostname.replace(/^www\./, "").toLowerCase();
    if (!host.includes(".") || host === own || host.endsWith("." + own) || own.endsWith("." + host) || notWork(host) || classifySocial(u.href) || seen.has(host)) continue;
    seen.add(host); out.push(`${u.protocol}//${u.hostname}`);
    if (out.length >= WORK_MAX) break;
  }
  return out;
}
async function findWork(html, finalUrl, fetcher, allowPrivate) {
  const got = await Promise.allSettled(workCandidates(html, finalUrl).map((u) => fetcher(new URL(u), { timeoutMs: 3000, maxBytes: 200000, allowPrivate })));
  const out = [];
  for (const r of got) {
    if (r.status !== "fulfilled" || !r.value || r.value.status >= 400 || !r.value.body) continue;
    let fu; try { fu = new URL(r.value.finalUrl); } catch { continue; }
    const host = fu.hostname.replace(/^www\./, "");
    const name = pickName(r.value.body, host) || host.split(".")[0].replace(/^./, (c) => c.toUpperCase());
    out.push({ name, url: fu.origin, blurb: pickTagline(r.value.body) });
  }
  return out;
}

export async function brand(rawUrl, { fetcher = safeFetch, allowPrivate = false } = {}) {
  let url; try { url = normalizeUrl(rawUrl); } catch { return { status: "bad_url" }; }
  let home;
  try { home = await fetcher(url, { timeoutMs: 6500, maxBytes: 700000, allowPrivate }); }
  catch (e) { return { status: "unreachable", note: String((e && e.message) || "").slice(0, 100) }; }
  if (home.status >= 400) return { status: "http_error", httpStatus: home.status };
  const html = home.body || "", finalUrl = home.finalUrl, finalHost = new URL(finalUrl).hostname.replace(/^www\./, "");
  // up to 2 same-site stylesheets (colour variables live there) and up to 2 contact/about pages
  const sheets = [...html.matchAll(/<link\b[^>]*rel=["']?stylesheet[^>]*>/gi)].map((m) => /href=["']([^"']+)["']/i.exec(m[0])).filter(Boolean).map((m) => { try { return new URL(m[1], finalUrl); } catch { return null; } }).filter((u) => u && u.protocol.startsWith("http") && u.hostname.replace(/^www\./, "") === finalHost).slice(0, 2);
  const extra = discoverContactPages(html, finalUrl).slice(0, 2);
  const [css, pages, work] = await Promise.all([
    Promise.allSettled(sheets.map((u) => fetcher(u, { timeoutMs: 3500, maxBytes: 200000, allowPrivate }))),
    Promise.allSettled(extra.map((u) => fetcher(u, { timeoutMs: 3500, maxBytes: 300000, allowPrivate }))),
    findWork(html, finalUrl, fetcher, allowPrivate).catch(() => []),
  ]);
  const cssText = css.map((r) => (r.status === "fulfilled" && r.value.status < 400 ? r.value.body : "")).join("\n");
  const docs = [{ page: "/", html, text: visibleText(html) }];
  pages.forEach((r) => { if (r.status === "fulfilled" && r.value.status < 400 && r.value.body) { const u = new URL(r.value.finalUrl); if (u.hostname.replace(/^www\./, "") === finalHost) docs.push({ page: u.pathname, html: r.value.body, text: visibleText(r.value.body) }); } });
  const emails = new Map(), phones = new Map(), people = new Map(); let socials = {};
  for (const d of docs) {
    for (const e of extractEmails(d.html, d.text, d.page)) if (!emails.has(e.email)) emails.set(e.email, { ...e, ownDomain: e.domain === finalHost || finalHost.endsWith("." + e.domain) || e.domain.endsWith("." + finalHost) });
    for (const p of extractPhones(d.html, d.text, d.page)) if (!phones.has(p.phone)) phones.set(p.phone, p);
    for (const p of extractPeople(d.html, d.text, d.page)) if (!people.has(p.name.toLowerCase())) people.set(p.name.toLowerCase(), p);
    socials = { ...extractSocials(d.html), ...socials };
  }
  const em = [...emails.values()].sort((a, b) => (a.ownDomain ? 0 : 1) - (b.ownDomain ? 0 : 1));
  const bigText = docs.map((d) => d.text).join("\n");
  const out = extractBrand({ html, css: cssText, finalUrl, contact: { emails: em, phones: [...phones.values()], people: [...people.values()], socials } });
  if (!out.address) { const { pickAddress } = await import("../lib/brand.mjs"); out.address = pickAddress("", bigText); }
  out.work = work;
  return out;
}

export default async (req) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  const auth = await authorize(req);
  if (!auth.ok) return J({ error: auth.error }, auth.status);
  let b; try { b = await req.json(); } catch { return J({ error: "Bad request." }, 400); }
  try { return J(await brand(b && b.url)); } catch { return J({ status: "error", error: "Could not read that site." }, 502); }
};
export const config = { path: "/api/ll-brand", method: "POST" };

// LazyLeads - read the sender's OWN website to fill in their profile (logo, colours, contact, address). Needs a valid key or code; costs no scans.
import { normalizeUrl, safeFetch } from "../lib/guard.mjs";
import { authorize } from "../lib/access.mjs";
import { visibleText, extractEmails, extractPhones, extractSocials, extractPeople, discoverContactPages } from "../lib/extract.mjs";
import { extractBrand } from "../lib/brand.mjs";

const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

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
  const [css, pages] = await Promise.all([
    Promise.allSettled(sheets.map((u) => fetcher(u, { timeoutMs: 3500, maxBytes: 200000, allowPrivate }))),
    Promise.allSettled(extra.map((u) => fetcher(u, { timeoutMs: 3500, maxBytes: 300000, allowPrivate }))),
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

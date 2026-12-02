// LazyLeads - enrich one business website with its PUBLISHED contact details and quality signals.
// Access: the owner key (x-ll-key) or an invite code (x-ll-code) with a monthly scan quota.
// Reads only what the site publishes. Never guesses or builds email addresses.
import { normalizeUrl, safeFetch } from "../lib/guard.mjs";
import { authorize, quotaLeft, recordUse } from "../lib/access.mjs";
import {
  visibleText, extractEmails, extractPhones, extractSocials, extractPeople, analyzeSite,
  discoverContactPages, robotsBlocksAll, classifyHost, classifySocial, hostIsFreeSubdomain,
} from "../lib/extract.mjs";

const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function errKind(e) {
  const code = String((e && e.code) || ""), msg = String((e && e.message) || "");
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" && /ENOTFOUND/.test(msg)) return "dead_dns";
  if (code === "EBLOCKED") return "blocked_host";
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|EPROTO|ERR_SSL|DEPTH_ZERO/i.test(code + msg)) return "ssl_error";
  if (code === "ECONNREFUSED") return "refused";
  if (code === "ETIMEDOUT" || code === "ECONNRESET" || code === "EAI_AGAIN" || /timeout/i.test(msg)) return "unreachable";
  return "unreachable";
}

export async function enrich(rawUrl, { fetcher = safeFetch, now = new Date(), allowPrivate = false, extended = false } = {}) {
  const started = Date.now();
  const left = () => Math.max(1500, 8500 - (Date.now() - started));
  let url;
  try { url = normalizeUrl(rawUrl); } catch { return { status: "bad_url" }; }
  const host = url.hostname.replace(/^www\./, "");
  const kind = classifyHost(host);
  if (kind === "social" || kind === "directory" || kind === "dead-builder") {
    const c = classifySocial(url.href);
    return { status: "ok", kind: kind === "dead-builder" ? "dead_builder" : kind === "social" ? "social_only" : "directory", site: url.href, socials: c ? { [c.platform]: c.url } : {}, emails: [], phones: [], people: [], signals: null, note: kind === "social" ? "Their \"website\" is a social page" : kind === "directory" ? "Listed on a directory, not a website of their own" : "Google's free business sites were discontinued" };
  }

  // robots.txt (polite): skip crawling if the site disallows everyone
  try {
    const rb = await fetcher(new URL("/robots.txt", url), { timeoutMs: 2500, maxBytes: 40000, allowPrivate });
    if (rb.status === 200 && robotsBlocksAll(rb.body)) return { status: "robots_blocked", kind: "site", site: url.href, emails: [], phones: [], socials: {}, people: [], signals: null, note: "Site asks bots not to crawl; check it by hand" };
  } catch { /* no robots.txt or unreachable; the homepage fetch will tell us */ }

  let home;
  try { home = await fetcher(url, { timeoutMs: Math.min(6500, left()), maxBytes: 600000, allowPrivate }); }
  catch (e) { return { status: errKind(e), kind: "site", site: url.href, emails: [], phones: [], socials: {}, people: [], signals: null, note: String(e && e.message || "").slice(0, 120) }; }
  if (home.status >= 400) return { status: "http_error", httpStatus: home.status, kind: "site", site: url.href, finalUrl: home.finalUrl, emails: [], phones: [], socials: {}, people: [], signals: null };

  const html = home.body || "";
  const text = visibleText(html);
  const finalUrl = home.finalUrl;
  const finalHost = new URL(finalUrl).hostname.replace(/^www\./, "");
  // redirected to a social / directory page => effectively no website of their own
  const finalKind = classifyHost(finalHost);
  if (finalKind !== "site") {
    const c = classifySocial(finalUrl);
    return { status: "ok", kind: finalKind === "social" ? "social_only" : "directory", site: url.href, finalUrl, socials: c ? { [c.platform]: c.url } : {}, emails: [], phones: [], people: [], signals: null, note: "The site just redirects to a social/directory page" };
  }

  const signals = analyzeSite(html, text, { finalUrl, fetchMs: home.fetchMs, now });
  signals.freeSubdomain = hostIsFreeSubdomain(finalHost);
  signals.redirected = home.hops > 0;

  const pages = [{ page: "/", html, text }];
  const extra = discoverContactPages(html, finalUrl, { extended });
  const budget = left();
  if (extra.length && budget > 2000) {
    const results = await Promise.allSettled(extra.map((u) => fetcher(u, { timeoutMs: Math.min(4000, budget - 500), maxBytes: 400000, allowPrivate })));
    results.forEach((r, i) => {
      if (r.status === "fulfilled" && r.value.status < 400 && r.value.body) {
        const u = new URL(r.value.finalUrl);
        if (u.hostname.replace(/^www\./, "") === finalHost) pages.push({ page: u.pathname || "/", html: r.value.body, text: visibleText(r.value.body) });
      }
    });
  }

  const emails = new Map(), phones = new Map(), people = new Map(); let socials = {};
  for (const p of pages) {
    for (const e of extractEmails(p.html, p.text, p.page)) if (!emails.has(e.email)) emails.set(e.email, e);
    for (const ph of extractPhones(p.html, p.text, p.page)) if (!phones.has(ph.phone)) phones.set(ph.phone, ph);
    for (const pe of extractPeople(p.html, p.text, p.page)) if (!people.has(pe.name.toLowerCase())) people.set(pe.name.toLowerCase(), pe);
    socials = { ...extractSocials(p.html), ...socials };
  }
  // prefer emails on the business's own domain, then role mailboxes, then the rest
  const sorted = [...emails.values()].sort((a, b) => {
    const own = (e) => (e.domain === finalHost || finalHost.endsWith("." + e.domain) || e.domain.endsWith("." + finalHost) ? 0 : 1);
    return own(a) - own(b) || (a.role === "role" ? 0 : 1) - (b.role === "role" ? 0 : 1);
  }).slice(0, 6).map((e) => ({ ...e, ownDomain: e.domain === finalHost || finalHost.endsWith("." + e.domain) || e.domain.endsWith("." + finalHost) }));

  return {
    status: "ok", kind: "site", site: url.href, finalUrl, emails: sorted, phones: [...phones.values()].slice(0, 4), socials, people: [...people.values()].slice(0, 5),
    signals, pagesRead: pages.map((p) => p.page), tookMs: Date.now() - started,
  };
}

export default async (req) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  const auth = await authorize(req);
  if (!auth.ok) return J({ error: auth.error }, auth.status);
  if (quotaLeft(auth) <= 0) return J({ error: "You've used all your scans for this month.", quota: auth.quota }, 429);
  let body; try { body = await req.json(); } catch { return J({ error: "Bad request." }, 400); }
  try {
    const out = await enrich(body && body.url, { extended: !!body && body.discovery === "extended" });
    let host = ""; try { host = normalizeUrl(body && body.url).hostname; } catch { /* bad_url: nothing is charged */ }
    if (auth.role === "user" && out.status !== "bad_url" && out.status !== "blocked_host") out.quota = await recordUse(auth, 1, new Date(), host).catch(() => auth.quota);
    else if (auth.role === "user") out.quota = auth.quota;
    return J(out);
  } catch (e) { return J({ status: "error", error: "Could not check that site." }, 502); }
};

export const config = { path: "/api/ll-enrich", method: "POST" };

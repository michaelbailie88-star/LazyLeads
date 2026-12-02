// SaaS / startup lead provider. Free, key-less public APIs only: Hacker News (Algolia) and GitHub search.
// Pure parsers + URL builders (unit-tested offline) and one search() that takes an injectable fetcher.
const HN = "https://hn.algolia.com/api/v1/search";
const GH = "https://api.github.com/search/repositories";

// Hosts that are a profile, post or repo rather than the company's own website.
const NOT_A_SITE = /(^|\.)(github\.com|gitlab\.com|twitter\.com|x\.com|youtube\.com|youtu\.be|medium\.com|substack\.com|reddit\.com|linkedin\.com|facebook\.com|instagram\.com|notion\.site|vercel\.app|netlify\.app|github\.io|pages\.dev|herokuapp\.com|apps\.apple\.com|play\.google\.com|chrome\.google\.com|npmjs\.com|pypi\.org|arxiv\.org|wikipedia\.org)$/i;

export function hostOf(u) { try { return new URL(/^https?:\/\//i.test(u) ? u : "https://" + u).hostname.replace(/^www\./i, "").toLowerCase(); } catch { return ""; } }
export function siteOf(u) { const h = hostOf(u); return h ? "https://" + h : ""; }
export const isOwnSite = (u) => { const h = hostOf(u); return !!h && !NOT_A_SITE.test(h); };

const clamp = (n, lo, hi, d) => { n = Number(n); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.trunc(n))) : d; };
const q = (s) => encodeURIComponent(String(s || "").trim().slice(0, 120));

export function hnUrl(query, { perPage = 50, page = 0 } = {}) {
  return `${HN}?query=${q(query)}&tags=show_hn&hitsPerPage=${clamp(perPage, 1, 100, 50)}&page=${clamp(page, 0, 20, 0)}`;
}
export function githubUrl(query, { perPage = 30, page = 1 } = {}) {
  return `${GH}?q=${q(query)}+in:name,description,topics&sort=stars&order=desc&per_page=${clamp(perPage, 1, 100, 30)}&page=${clamp(page, 1, 20, 1)}`;
}

// "Show HN: Acme – invoicing for freelancers" -> { name: "Acme", tagline: "invoicing for freelancers" }
export function splitTitle(title) {
  const t = String(title || "").replace(/^\s*show hn:\s*/i, "").trim();
  const m = t.match(/^(.{1,60}?)(?:\s+[-–—|]\s+|:\s+|\s+(?:is|to)\s+)(.+)$/);
  return m ? { name: m[1].replace(/^["'“]|["'”]$/g, "").trim(), tagline: m[2].trim() } : { name: t.slice(0, 60), tagline: "" };
}

const base = (o) => ({
  catId: "saas", catLabel: "SaaS / software", lat: null, lon: null, phone: "", email: "", facebook: "", instagram: "",
  street: "", city: "", cityNear: false, province: "", postcode: "", country: "", hours: "", brand: "", operator: "",
  vertical: "saas", signals: {}, ...o,
});

export function parseHn(json) {
  const out = [];
  for (const h of (json && json.hits) || []) {
    if (!h || !h.url || !h.title || !isOwnSite(h.url)) continue;
    const { name, tagline } = splitTitle(h.title);
    if (!name) continue;
    out.push(base({
      id: "h" + h.objectID, name, website: siteOf(h.url), tagline, source: "Hacker News",
      sourceUrl: `https://news.ycombinator.com/item?id=${h.objectID}`,
      signals: { hnPoints: h.points || 0, hnComments: h.num_comments || 0, launchedAt: h.created_at || "" },
    }));
  }
  return out;
}

export function parseGithub(json) {
  const out = [];
  for (const r of (json && json.items) || []) {
    if (!r || r.fork || r.archived || !r.homepage || !isOwnSite(r.homepage)) continue;
    out.push(base({
      id: "g" + r.id, name: r.name, website: siteOf(r.homepage), tagline: r.description || "", source: "GitHub",
      sourceUrl: r.html_url, operator: (r.owner && r.owner.login) || "",
      signals: { ghStars: r.stargazers_count || 0, ghForks: r.forks_count || 0, ghTopics: r.topics || [], lastPush: r.pushed_at || "", ghOwnerType: (r.owner && r.owner.type) || "" },
    }));
  }
  return out;
}

// Same company found twice (HN launch + its GitHub repo) collapses to one lead; the strongest facts win.
export function mergeSaas(lists) {
  const byHost = new Map();
  for (const l of lists.flat()) {
    const k = hostOf(l.website);
    if (!k) continue;
    const prev = byHost.get(k);
    if (!prev) { byHost.set(k, { ...l, signals: { ...l.signals }, sources: [l.source] }); continue; }
    for (const f of Object.keys(l)) if (f !== "signals" && f !== "id" && !prev[f] && l[f]) prev[f] = l[f];
    prev.signals = { ...prev.signals, ...l.signals };
    if (!prev.sources.includes(l.source)) prev.sources.push(l.source);
    prev.source = prev.sources.join(" + ");
  }
  return [...byHost.values()];
}

// Newer, more-talked-about, actively maintained = warmer lead.
export function traction(l, now = Date.now()) {
  const s = l.signals || {};
  let n = Math.min(40, Math.log10(1 + (s.hnPoints || 0)) * 15) + Math.min(30, Math.log10(1 + (s.ghStars || 0)) * 10);
  const age = (t) => { const ms = Date.parse(t); return Number.isFinite(ms) ? (now - ms) / 864e5 : null; };
  const push = age(s.lastPush), launch = age(s.launchedAt);
  if (push != null) n += push <= 90 ? 20 : push <= 365 ? 10 : 0;
  if (launch != null) n += launch <= 180 ? 10 : 0;
  return Math.round(n);
}

export async function searchSaas(query, { fetcher = fetch, sources = ["hn", "github"], perPage, now = Date.now(), signal } = {}) {
  if (!String(query || "").trim()) return { leads: [], errors: ["Type what kind of software company to look for."] };
  const jobs = [];
  const get = async (name, url, parse) => { const r = await fetcher(url, { headers: { Accept: "application/json" }, signal }); if (!r.ok) throw new Error(`${name} returned ${r.status}`); return parse(await r.json()); };
  if (sources.includes("hn")) jobs.push(["Hacker News", get("Hacker News", hnUrl(query, { perPage }), parseHn)]);
  if (sources.includes("github")) jobs.push(["GitHub", get("GitHub", githubUrl(query, { perPage }), parseGithub)]);
  const res = await Promise.allSettled(jobs.map((j) => j[1]));
  const errors = [], lists = [];
  res.forEach((r, i) => r.status === "fulfilled" ? lists.push(r.value) : errors.push(`${jobs[i][0]}: ${r.reason && r.reason.message || "failed"}`));
  const leads = mergeSaas(lists).map((l) => ({ ...l, traction: traction(l, now) })).sort((a, b) => b.traction - a.traction || a.name.localeCompare(b.name));
  return { leads, errors };
}

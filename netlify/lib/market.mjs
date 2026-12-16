// Market reports: anonymous totals from the HindSited checks that LazyLeads users run, grouped by city and type of business.
// What is kept: counts only, plus a one-way fingerprint of each website address so the same site is never counted twice.
// What is never kept: business names, addresses, website addresses, emails, who ran the check, or any individual result.
// A market is public only once it has MIN_SITES distinct websites, so no thin numbers go out.
import crypto from "node:crypto";

export const MIN_SITES = 100;
const MAX_SEEN = 4000;       // stop counting a market past this many sites (keeps the record small)
const MIN_RULE_SITES = 10;   // a "most common problem" must be seen on at least this many sites
let override = null;
export const __setMarketStore = (s) => { override = s; }; // tests only
async function store() {
  if (override) return override;
  const { getStore } = await import("@netlify/blobs");
  return getStore({ name: "ll-market", consistency: "strong" });
}

const slug = (s) => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
export const marketKey = (o) => { const { city, region, cat } = o || {}; const c = slug(city), k = slug(cat); return c && k ? [slug(region) || "xx", c, k].join("/") : ""; };
const fp = (host) => crypto.createHash("sha256").update("ll-market:" + String(host).toLowerCase().replace(/^www\./, "")).digest("hex").slice(0, 16);
const clean = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
// a problem description is kept only if it is generic: no web addresses, no digits, no business-looking names
const genericLabel = (s) => { const t = clean(s, 90); return t && !/[0-9@]|\.[a-z]{2,}|https?:/i.test(t) ? t : ""; };

export function newMarket({ city, region, cat }, now = new Date()) {
  return { city: clean(city, 60), region: clean(region, 30), catLabel: clean(cat, 60), sites: 0, seen: [], high: 0, three: 0, issueSum: 0, speedN: 0, speedLow: 0, rules: {}, first: now.toISOString(), updated: now.toISOString() };
}

// Adds one checked website to a market. Pure. Returns false if it was already counted, unreachable or unreadable.
export function addSite(m, host, audit, now = new Date()) {
  if (!host || !audit || audit.reachable === false || !Number.isFinite(audit.issueCount)) return false;
  const id = fp(host);
  if (m.seen.includes(id) || m.seen.length >= MAX_SEEN) return false;
  m.seen.push(id); m.sites++;
  const top = Array.isArray(audit.topIssues) ? audit.topIssues : [];
  if (top.some((i) => i && i.severity === "high")) m.high++;
  if (audit.issueCount >= 3) m.three++;
  m.issueSum += audit.issueCount;
  if (Number.isFinite(audit.mobileSpeedScore) && !audit.speedPending) { m.speedN++; if (audit.mobileSpeedScore < 50) m.speedLow++; }
  for (const rule of new Set(top.map((i) => i && i.rule).filter(Boolean))) {
    const r = (m.rules[rule] = m.rules[rule] || { n: 0, label: "" });
    r.n++;
    if (!r.label) { const i = top.find((x) => x && x.rule === rule); r.label = genericLabel(i && i.plainEnglish); }
  }
  m.updated = now.toISOString();
  return true;
}

const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
// What the public page may see. Never includes the fingerprints.
export function publicView(m) {
  const common = Object.values(m.rules).filter((r) => r.n >= MIN_RULE_SITES && r.label).sort((a, b) => b.n - a.n).slice(0, 3).map((r) => ({ label: r.label, pct: pct(r.n, m.sites) }));
  return {
    city: m.city, region: m.region, category: m.catLabel, sites: m.sites,
    pctSeriousProblem: pct(m.high, m.sites), pctThreePlus: pct(m.three, m.sites),
    avgIssues: m.sites ? Math.round((m.issueSum / m.sites) * 10) / 10 : null,
    pctSlowOnPhones: m.speedN >= 30 ? pct(m.speedLow, m.speedN) : null,
    common, month: String(m.updated).slice(0, 7),
  };
}

// Called after a successful HindSited check. Never throws: a problem here must not break the check.
export async function recordMarket(info, host, audit, now = new Date()) {
  try {
    const key = marketKey(info || {}); if (!key || !host) return false;
    const s = await store(), cur = (await s.get(key, { type: "json" }).catch(() => null)) || newMarket(info, now);
    if (!addSite(cur, host, audit, now)) return false;
    await s.setJSON(key, cur); return true;
  } catch { return false; }
}

export async function listMarkets({ all = false } = {}) {
  const s = await store(), { blobs } = await s.list();
  const out = [];
  for (const b of blobs || []) {
    const m = await s.get(b.key, { type: "json" }).catch(() => null);
    if (m && (all || m.sites >= MIN_SITES)) out.push({ key: b.key, ...publicView(m), published: m.sites >= MIN_SITES, needs: Math.max(0, MIN_SITES - m.sites) });
  }
  return out.sort((a, b) => b.sites - a.sites);
}

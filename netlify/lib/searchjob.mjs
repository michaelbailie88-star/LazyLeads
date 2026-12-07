// Server-side search for the free plan. The server runs the map search, ranks it, and keeps the businesses a free
// account hasn't unlocked on the server: only the open share (OPEN_SHARE) ever reaches the browser. Paid plans unlock the rest.
import { overpassTiled, nominatimFallback, fetchTowns, bigTowns, parseElements } from "../../public/js/osm.js";
import { markMultiLocation, scoreLead, TIER_ORDER } from "../../public/js/score.js";
import { categoryById } from "../../public/js/categories.js";

export const OPEN_SHARE = 0.65;
const UA = "LazyLeads/1.0 (+https://lazyleads.net; thelazycreatorco@gmail.com)";
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

let jobOverride = null;
export const __setJobStore = (s) => { jobOverride = s; }; // tests only
export async function jobStore() {
  if (jobOverride) return jobOverride;
  const { getStore } = await import("@netlify/blobs");
  return getStore({ name: "ll-jobs", consistency: "strong" });
}
export const jobKey = (code) => "job:" + code;

// Only plain values from the browser are used; nothing is passed through untouched.
export function cleanRequest(b) {
  if (!b || typeof b !== "object") return null;
  const p = b.place || {}, lat = num(p.lat), lon = num(p.lon);
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const place = { label: String(p.label || "").slice(0, 160), osmType: String(p.osmType || "").slice(0, 12), osmId: num(p.osmId), lat, lon,
    province: String(p.province || "").slice(0, 8), country: String(p.country || "").slice(0, 4), city: String(p.city || "").slice(0, 80),
    bbox: Array.isArray(p.bbox) && p.bbox.length === 4 && p.bbox.every((x) => num(x) != null) ? p.bbox.map(Number) : null,
    area: num(p.area) };
  const pl = b.plan || {}, cats = (Array.isArray(pl.cats) ? pl.cats : []).map(String).filter((id) => categoryById(id)).slice(0, 60);
  const terms = (Array.isArray(pl.terms) ? pl.terms : []).map((t) => String(t).slice(0, 40)).filter(Boolean).slice(0, 10);
  const plan = { cats, terms, broad: !!pl.broad, label: String(pl.label || "businesses").slice(0, 120), notes: [], groups: [] };
  if (!plan.cats.length && !plan.terms.length && !plan.broad) return null;
  const wide = !!b.wide, sc = b.sc === "city" ? "city" : String(Math.min(60, Math.max(2, Number(b.sc) || 12)));
  const scope = sc === "city" ? { mode: "area" } : { mode: "around", radiusKm: +sc };
  return { place, plan, scope, wide, sc, fp: String(b.fp || "").slice(0, 120) };
}
export const limitSec = (wide, sc) => (wide ? 90 : sc === "city" || +sc <= 10 ? 45 : 75);

const rankKey = (l) => { const s = scoreLead(l, null, { now: new Date(), meta: {}, dnc: new Set(), general: false }); return { t: TIER_ORDER[s.tier] ?? 9, n: s.total }; };
// Best-scoring share first; always at least one business open when anything was found.
export function splitOpen(leads, share = OPEN_SHARE) {
  const ranked = leads.map((l) => ({ l, k: rankKey(l) })).sort((a, b) => a.k.t - b.k.t || b.k.n - a.k.n).map((x) => x.l);
  const n = ranked.length ? Math.max(1, Math.ceil(ranked.length * share)) : 0;
  return { open: ranked.slice(0, n), locked: ranked.slice(n) };
}

export async function runSearch(req, { fetcher = fetch, onProgress } = {}) {
  const f = (u, o = {}) => fetcher(u, { ...o, headers: { "user-agent": UA, ...(o.headers || {}) } });
  const { place, plan, scope, wide, sc } = req, cityFallback = !wide && scope.mode === "area";
  const parsePlan = { ...plan, cats: plan.cats };
  let towns = [];
  const townsP = cityFallback ? Promise.resolve([]) : fetchTowns({ place, scope, wide }, { fetcher: f, rich: true }).then((t) => (towns = t)).catch(() => []);
  let seeds = [];
  if (wide && !cityFallback) { await Promise.race([townsP, new Promise((r) => setTimeout(r, 7000))]); seeds = bigTowns(towns, 12); }
  let res, backup = false;
  try {
    res = await overpassTiled({ place, plan: parsePlan, scope }, { fetcher: f, deadlineMs: limitSec(wide, sc) * 1000, ...(wide ? { cellKm: 1e6, maxDepth: 9, seeds } : {}),
      onProgress: (e) => { if (onProgress) onProgress(parseElements(e, { cats: plan.cats, place, cityFallback }).length); } });
  } catch { res = { elements: [], partial: true, failed: 1 }; }
  if (!res.elements.length) {
    backup = true;
    const fb = await nominatimFallback({ place, plan: parsePlan, scope }, { fetcher: f, onProgress: (e) => { if (onProgress) onProgress(parseElements(e, { cats: plan.cats, place, cityFallback }).length); } });
    res = { elements: fb.elements, partial: fb.partial, failed: fb.failed };
  }
  if (!cityFallback) await Promise.race([townsP, new Promise((r) => setTimeout(r, 6000))]);
  const leads = markMultiLocation(parseElements(res.elements, { cats: plan.cats, place, towns, cityFallback }));
  return { leads, partial: !!res.partial, backup };
}

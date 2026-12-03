// Free, key-less search over OpenStreetMap: Nominatim (place lookup) + Overpass (businesses).
// Both allow browser (CORS) requests, so searching costs nothing and needs no server.
import { socialUrl } from "./presence.js";
import { CATEGORIES, categoryById, provinceCode, provinceName, countryOf, regionName, regionCode } from "./categories.js";

export const NOMINATIM = "https://nominatim.openstreetmap.org/search";
// Public mirrors, tried in rotation. The third (a slower, Russia-hosted public mirror) only ever sees the map query itself
// (a bounding box and business tags), never anything about the user. It keeps searches working when the first two are down.
export const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];

// country: "ca" (default) or "us". A US ZIP code works as the place ("94103").
export function placeQuery(where, province, country = "ca") {
  const w = String(where || "").trim();
  const pn = province ? regionName(province, country) : "";
  return [w, pn, countryOf(country).name].filter(Boolean).join(", ");
}
export function nominatimUrl(where, province, country = "ca") {
  const p = new URLSearchParams({ q: placeQuery(where, province, country), format: "jsonv2", addressdetails: "1", limit: "6", countrycodes: countryOf(country).code, "accept-language": "en" });
  return `${NOMINATIM}?${p}`;
}
const stateOf = (r, country) => regionCode((r.address && (r.address["ISO3166-2-lvl4"] || r.address.state)) || "", country);
// Keep only genuine places inside the chosen country, best first. If a province/state was chosen, it must match.
export function pickPlaces(results, province, country = "ca") {
  const cc = countryOf(country).code;
  const want = province ? regionName(province, cc).toLowerCase() : "";
  const ok = (results || []).filter((r) => r && r.lat && r.lon && (!r.address || !r.address.country_code || r.address.country_code === cc) &&
    (!want || stateOf(r, cc) === String(province).toUpperCase() || String((r.address && r.address.state) || "").toLowerCase() === want || (want === "quebec" && /qu[eé]bec/i.test((r.address && r.address.state) || ""))));
  const rank = (r) => (r.osm_type === "relation" ? 2 : 0) + (/^(boundary|place)$/.test(r.category || r.class || "") ? 1 : 0);
  return ok.map((r, i) => ({ r, i })).sort((a, b) => rank(b.r) - rank(a.r) || a.i - b.i).map((x) => ({
    label: String(r_label(x.r)), osmType: x.r.osm_type, osmId: x.r.osm_id, lat: +x.r.lat, lon: +x.r.lon, province: stateOf(x.r, cc), country: cc, city: (x.r.address && (x.r.address.city || x.r.address.town || x.r.address.village || x.r.address.municipality || x.r.address.county)) || x.r.name || "",
    bbox: Array.isArray(x.r.boundingbox) && x.r.boundingbox.length === 4 ? x.r.boundingbox.map(Number) : null, // [south, north, west, east]
    area: x.r.osm_type === "relation" && /^(boundary|place)$/.test(x.r.category || x.r.class || "") ? 3600000000 + Number(x.r.osm_id) : null,
  }));
}
function r_label(r) { return String(r.display_name || "").split(",").slice(0, 3).join(",").trim(); }

const escRe = (s) => String(s).replace(/[\\"]/g, "\\$&");
const SAFE_TERM = (s) => String(s || "").replace(/[^\p{L}\p{N} &'\-]/gu, "").trim().slice(0, 40);
const EXCLUDE = '[!"highway"][!"railway"][!"waterway"][!"natural"][!"boundary"][!"landuse"][!"route"]';
const BIZ_KEYS = ["office", "craft", "shop", "amenity", "healthcare", "leisure", "tourism"];
const TAG_GUESS_KEYS = ["shop", "craft", "office", "amenity", "healthcare", "leisure", "tourism"];
const NOISE_AMENITY = "parking|parking_space|parking_entrance|bench|waste_basket|waste_disposal|toilets|bicycle_parking|shelter|drinking_water|post_box|vending_machine|atm|charging_station|fuel|school|kindergarten_building|bus_station|recycling|grave_yard|clock|hunting_stand|telephone|fire_station|police|courthouse|townhall|public_building|library|hospital|university|college_building|ev_charging";
// Overpass regex is POSIX-style: make \b portable.
export const portableRe = (re) => String(re).replace(/\\\//g, "/").replace(/\\b(?=\w)/g, "(^|[^a-zA-Z])").replace(/\\b/g, "($|[^a-zA-Z])");

// plan: output of intent.resolve(). scope: { mode: "area" | "around", radiusKm }.
export function buildQuery(opts) {
  const { lines, head, limit } = queryParts(opts);
  return `[out:json][timeout:90];\n${head}(\n  ${lines.join("\n  ")}\n);\nout center tags ${limit};`;
}
// Same query, cut into small independent pieces so they can run side by side and report as they land.
export function buildQueries(opts, perQuery = 1) {
  const { lines, head, limit } = queryParts(opts);
  const out = [];
  for (let i = 0; i < lines.length; i += perQuery) out.push(`[out:json][timeout:25];\n${head}(\n  ${lines.slice(i, i + perQuery).join("\n  ")}\n);\nout center tags ${limit};`);
  return out;
}
function queryParts({ place, plan, scope = {}, limit = 3000, S: opts_S }) {
  if (!plan) throw new Error("Nothing to search for.");
  const mode = scope.mode === "around" || !place.area ? "around" : "area";
  const radius = Math.round(Math.min(60, Math.max(2, scope.radiusKm || 12)) * 1000);
  const S = opts_S || (mode === "area" ? "(area.a)" : `(around:${radius},${place.lat.toFixed(5)},${place.lon.toFixed(5)})`);
  const cats = (plan.cats || []).map(categoryById).filter(Boolean);
  const lines = [];
  // tags, grouped by key so a 20-category group search stays one short clause per key
  const byKey = new Map();
  for (const c of cats) for (const [k, v] of c.tags) { if (!byKey.has(k)) byKey.set(k, new Set()); byKey.get(k).add(v); }
  for (const [k, vs] of byKey) lines.push(`nwr["${k}"~"^(${[...vs].join("|")})$"]["name"]${S};`);
  const nameRes = cats.map((c) => c.names).filter(Boolean);
  if (nameRes.length) {
    const re = escRe(portableRe(nameRes.map((n) => `(${n})`).join("|")));
    for (const k of BIZ_KEYS) lines.push(`nwr["name"~"${re}",i]["${k}"]${EXCLUDE}${S};`);
  }
  for (const raw of plan.terms || []) {
    const t = SAFE_TERM(raw); if (t.length < 2) continue;
    for (const k of BIZ_KEYS) lines.push(`nwr["name"~"${escRe(t)}",i]["${k}"]${EXCLUDE}${S};`);
    const slug = t.toLowerCase().replace(/[\s-]+/g, "_");
    if (/^[a-z_]{3,30}$/.test(slug)) for (const k of TAG_GUESS_KEYS) lines.push(`nwr["${k}"="${slug}"]["name"]${S};`); // "tattoo" -> shop=tattoo
  }
  if (plan.broad) {
    lines.push(`nwr["name"]["shop"]${S};`, `nwr["name"]["craft"]${S};`, `nwr["name"]["healthcare"]${S};`);
    lines.push(`nwr["name"]["office"]["office"!~"^(government|diplomatic|political_party|religion|research|educational_institution|ngo|association|foundation)$"]${S};`);
    lines.push(`nwr["name"]["amenity"]["amenity"!~"^(${NOISE_AMENITY})$"]${S};`);
    lines.push(`nwr["name"]["leisure"~"^(fitness_centre|sports_centre|spa|dance|bowling_alley|amusement_arcade|escape_game|miniature_golf|trampoline_park|yoga|golf_course|water_park)$"]${S};`);
    lines.push(`nwr["name"]["tourism"~"^(hotel|motel|guest_house|hostel|chalet|apartment|attraction|gallery|museum)$"]${S};`);
  }
  if (!lines.length) throw new Error("Nothing to search for.");
  const head = mode === "area" ? `area(${place.area})->.a;\n` : "";
  return { lines, head, limit };
}

const first = (v) => String(v || "").split(";")[0].trim();
function normSite(v) {
  let s = first(v);
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) s = "https://" + s.replace(/^\/\//, "");
  try { const u = new URL(s); return /\./.test(u.hostname) ? u.href : ""; } catch { return ""; }
}
function normSocial(v, base) {
  const s = first(v);
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z0-9._-]+$/i.test(s)) return base + s;
  return "";
}
export function fmtPhone(v) {
  const d = first(v).replace(/[^\d]/g, "").replace(/^1(?=\d{10}$)/, "");
  return /^\d{10}$/.test(d) ? `+1 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : first(v);
}

export function normName(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/['’`]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}

const humanize = (v) => String(v || "").replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const LABEL_KEYS = ["shop", "craft", "healthcare", "office", "amenity", "leisure", "tourism"];
const compiled = new Map();
const nameRe = (c) => { if (!c.names) return null; if (!compiled.has(c.id)) { try { compiled.set(c.id, new RegExp(c.names, "i")); } catch { compiled.set(c.id, null); } } return compiled.get(c.id); };
// Which of our categories is this OSM element? Tags first (most reliable), then names. Falls back to a readable tag label.
export function inferCategory(tags, hint = []) {
  const t = tags || {};
  const pool = hint.length ? [...hint.map(categoryById).filter(Boolean), ...CATEGORIES] : CATEGORIES;
  for (const c of pool) for (const [k, v] of c.tags) if (t[k] === v) return { id: c.id, label: c.label };
  const nm = t.name || "";
  for (const c of pool) { const re = nameRe(c); if (re && re.test(nm)) return { id: c.id, label: c.label }; }
  for (const k of LABEL_KEYS) if (t[k] && t[k] !== "yes") return { id: "", label: humanize(String(t[k]).split(";")[0]) };
  return { id: "", label: "Local business" };
}

// Nearest named town/city/village to a point, from the place nodes fetched for this search.
export function nearestTown(lat, lon, towns) {
  let best = null, bd = Infinity;
  for (const t of towns || []) { const d = dist(lat, lon, t.lat, t.lon); if (d < bd) { bd = d; best = t; } }
  return best;
}
// cityFallback: true only when the search was bounded by the place's own boundary (a city search), so a business
// with no addr:city really is inside that place. Otherwise the town is the nearest mapped town, flagged cityNear.
export function parseElements(elements, { cats = [], place, towns = [], cityFallback = false } = {}) {
  const out = new Map();
  for (const el of elements || []) {
    const t = el.tags || {};
    const name = (t.name || "").trim();
    if (!name) continue;
    const lat = el.lat ?? (el.center && el.center.lat), lon = el.lon ?? (el.center && el.center.lon);
    let website = normSite(t.website || t["contact:website"] || t.url);
    let facebook = normSocial(t["contact:facebook"] || t.facebook, "https://facebook.com/"), instagram = normSocial(t["contact:instagram"] || t.instagram, "https://instagram.com/");
    // a "website" that is really their Facebook or Instagram page: they have no site of their own, only a social page
    const wh = website ? new URL(website).hostname.replace(/^www\./, "") : "";
    if (/(^|\.)(facebook|fb)\.com$/i.test(wh)) { facebook = facebook || socialUrl("facebook", website); website = ""; }
    else if (/(^|\.)instagram\.com$/i.test(wh)) { instagram = instagram || socialUrl("instagram", website); website = ""; }
    const inf = inferCategory(t, cats);
    const lead = {
      id: `${String(el.type || "n")[0]}${el.id}`, name, catId: inf.id, catLabel: inf.label,
      lat: lat ?? null, lon: lon ?? null,
      website, phone: fmtPhone(t.phone || t["contact:phone"] || ""), email: first(t.email || t["contact:email"]).toLowerCase(),
      facebook, instagram,
      street: [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" "), city: t["addr:city"] || (cityFallback && place && place.city) || "", cityNear: false,
      province: regionCode(t["addr:province"] || t["addr:state"] || "", (place && place.country) || "ca") || (place && place.province) || "", postcode: t["addr:postcode"] || "",
      country: (place && place.country) || "ca",
      hours: t.opening_hours || "", brand: t.brand || t["brand:wikidata"] || t["brand:wikipedia"] || "", operator: t.operator || t.owner || "",
      source: "OpenStreetMap",
    };
    if (!lead.city && lat != null && towns.length) { const nt = nearestTown(lat, lon, towns); if (nt) { lead.city = nt.name; lead.cityNear = true; } }
    // Never location-less, never wrongly labelled: the town stays blank when unknown, but the lead always records the searched area.
    lead.area = (place && (place.city || place.label)) || "";
    const keyA = normName(name) + "|" + lead.phone.replace(/\D/g, "");
    const keyB = normName(name) + "|" + (lat != null ? lat.toFixed(3) + "," + lon.toFixed(3) : el.id);
    const k = lead.phone ? keyA : keyB;
    const prev = out.get(k);
    if (!prev) out.set(k, lead);
    else for (const f of Object.keys(lead)) if (!prev[f] && lead[f]) prev[f] = lead[f]; // merge duplicate mappings of the same business
  }
  return [...out.values()];
}

export async function geocode(where, province, fetcher = fetch, country = "ca") {
  const r = await fetcher(nominatimUrl(where, province, country), { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error("Place lookup failed (" + r.status + "). Try again in a moment.");
  const places = pickPlaces(await r.json(), province, country);
  if (!places.length) throw new Error(`Couldn't find that place in ${countryOf(country).name === "United States" ? "the United States" : countryOf(country).name}. Check the spelling or pick a ${countryOf(country).regionWord}.`);
  return places;
}
export async function overpass(query, fetcher = fetch) {
  let lastErr;
  for (const ep of OVERPASS) {
    try {
      const r = await fetcher(ep, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(query) });
      if (!r.ok) { lastErr = new Error("Map server busy (" + r.status + ")"); continue; }
      const j = await r.json();
      if (j && j.remark && /error|timeout|out of memory/i.test(j.remark) && !(j.elements || []).length) { lastErr = new Error("That area is too big for one search. Try a city, or add a smaller place."); continue; }
      return j.elements || [];
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("Map search failed.");
}

// One request to the map servers. Goes to one mirror and, if that is slow (hedgeMs) or fails, is also sent to the next
// mirror straight away; first answer wins. Resolves { els }, { fail, big } (big = the server timed out, so the piece is
// too heavy), or null when stopped. `live` collects the pending resolvers so a stop can release them.
function makePiece({ fetcher, endpoints, attemptMs, hedgeMs, live }) {
  const busy = new Error("The map servers are busy right now. Wait a minute and search again.");
  return (q, i) => new Promise((resolve) => {
    let done = false, started = 0, pending = 0, hedge, big = false, err = busy; const ctls = [];
    const finish = (v) => { if (done) return; done = true; live.delete(finish); clearTimeout(hedge); for (const c of ctls) { try { c.abort(); } catch { /* already finished */ } } resolve(v); };
    live.add(finish);
    const launch = () => {
      if (done || started >= endpoints.length) return;
      const ep = endpoints[(i + started++) % endpoints.length]; pending++;
      const ctl = typeof AbortController === "function" ? new AbortController() : null; if (ctl) ctls.push(ctl);
      const timer = ctl ? setTimeout(() => ctl.abort(), attemptMs) : null;
      Promise.resolve().then(() => fetcher(ep, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(q), signal: ctl && ctl.signal }))
        .then((r) => { if (!r.ok) { if (r.status === 504) big = true; throw new Error("Map server busy (" + r.status + ")"); } return r.json(); })
        .then((j) => {
          if (j && j.remark && /error|timeout|out of memory/i.test(j.remark) && !(j.elements || []).length) { big = true; throw new Error("That area is too big for one search."); }
          finish({ els: j.elements || [] });
        })
        .catch((e) => { if (e && e.name === "AbortError") big = true; else err = e; pending--; if (done) return; if (started < endpoints.length) launch(); else if (pending === 0) finish({ fail: true, big, err }); })
        .finally(() => { if (timer) clearTimeout(timer); });
    };
    // slow or hung server: after each hedgeMs wait, also try the next mirror, until all have been tried (first answer wins)
    const hedgeNext = () => { if (done || started >= endpoints.length) return; launch(); hedge = setTimeout(hedgeNext, hedgeMs); };
    launch(); if (!done && endpoints.length > 1) hedge = setTimeout(hedgeNext, hedgeMs);
  });
}
const busyErr = () => new Error("The map servers are busy right now. Wait a minute and search again.");

// Runs fixed pieces in parallel. After deadlineMs (or when `signal` aborts) it stops and returns what has landed with
// partial:true. onProgress(elements) fires each time a piece lands. Returns { elements, failed, partial }.
export async function overpassProgressive(queries, { onProgress, fetcher = fetch, concurrency = 4, endpoints = OVERPASS, attemptMs = 20000, hedgeMs = 5000, deadlineMs = 40000, signal } = {}) {
  const seen = new Map(); let failed = 0, next = 0, stopped = false, lastErr;
  const live = new Set(), one = makePiece({ fetcher, endpoints, attemptMs, hedgeMs, live });
  const stop = () => { if (stopped) return; stopped = true; for (const f of [...live]) f(null); };
  const deadline = setTimeout(stop, deadlineMs);
  if (signal) { if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true }); }
  const worker = async () => {
    while (!stopped && next < queries.length) {
      const i = next++, r = await one(queries[i], i);
      if (!r) continue;
      if (r.fail) { failed++; lastErr = r.err; continue; }
      for (const el of r.els) seen.set(el.type + el.id, el);
      if (onProgress) onProgress([...seen.values()]);
    }
  };
  try { await Promise.all(Array.from({ length: Math.min(concurrency, queries.length) }, worker)); }
  finally { clearTimeout(deadline); if (signal) signal.removeEventListener("abort", stop); }
  if (!seen.size && failed >= queries.length) throw lastErr || busyErr();
  return { elements: [...seen.values()], failed, partial: stopped };
}

// ---- map tiles: big searches are cut into squares so every request is light. A square the server can't finish
// (timeout, or it hits the result cap) is split in four and tried again, so dense city centres get small tiles and
// empty countryside stays one fast request.
const KM_LAT = 1 / 110.574, kmLon = (lat) => 1 / (111.32 * Math.cos((lat * Math.PI) / 180));
const dist = (la1, lo1, la2, lo2) => { const r = Math.PI / 180, a = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(a)); };
// bbox = [south, west, north, east]
export function gridTiles(box, cellKm = 14) {
  const [s, w, n, e] = box, midLat = (s + n) / 2, hKm = (n - s) / KM_LAT, wKm = (e - w) / kmLon(midLat);
  const rows = Math.max(1, Math.ceil(hKm / cellKm)), cols = Math.max(1, Math.ceil(wKm / cellKm)), out = [];
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) out.push([s + ((n - s) * i) / rows, w + ((e - w) * j) / cols, s + ((n - s) * (i + 1)) / rows, w + ((e - w) * (j + 1)) / cols]);
  return out;
}
export function splitTile([s, w, n, e]) { const m = (s + n) / 2, c = (w + e) / 2; return [[s, w, m, c], [s, c, m, e], [m, w, n, c], [m, c, n, e]]; }
export function searchBox({ place, scope = {} }) {
  if (scope.mode === "around" || !place.area || !place.bbox) {
    const R = Math.min(60, Math.max(2, scope.radiusKm || 12));
    return [place.lat - R * KM_LAT, place.lon - R * kmLon(place.lat), place.lat + R * KM_LAT, place.lon + R * kmLon(place.lat)];
  }
  const [s, n, w, e] = place.bbox; return [s, w, n, e];
}
export async function overpassTiled({ place, plan, scope = {}, limit = 3000 }, { onProgress, fetcher = fetch, concurrency = 5, endpoints = OVERPASS, attemptMs = 18000, hedgeMs = 5000, deadlineMs = 75000, signal, cellKm = 14, maxDepth = 4, seeds = [], seedKm = 12 } = {}) {
  const mode = scope.mode === "around" || !place.area ? "around" : "area";
  const R = Math.min(60, Math.max(2, scope.radiusKm || 12)), keep = (el) => { if (mode !== "around") return true; const la = el.lat ?? (el.center && el.center.lat), lo = el.lon ?? (el.center && el.center.lon); return la == null || lo == null || dist(place.lat, place.lon, la, lo) <= R * 1.02; };
  const head = mode === "area" ? `area(${place.area})->.a;\n` : "", areaF = mode === "area" ? "(area.a)" : "";
  const make = (b) => { const { lines } = queryParts({ place, plan, scope, limit, S: `${areaF}(${b.map((x) => x.toFixed(5)).join(",")})` }); return `[out:json][timeout:15];\n${head}(\n  ${lines.join("\n  ")}\n);\nout center tags ${limit};`; };
  const full = searchBox({ place, scope });
  const queue = (mode === "around" && R <= cellKm / 2 ? [full] : gridTiles(full, cellKm)).filter((b) => mode !== "around" || dist(place.lat, place.lon, Math.min(Math.max(place.lat, b[0]), b[2]), Math.min(Math.max(place.lon, b[1]), b[3])) <= R).map((b) => ({ b, d: 0 }));
  // Wide searches: the biggest towns are searched first as small boxes, so the best businesses show up early and a time limit cuts off the empty countryside, not the cities.
  if (mode === "area" && seeds.length) queue.unshift(...seeds.map((t) => ({ b: [t.lat - seedKm * KM_LAT, t.lon - seedKm * kmLon(t.lat), t.lat + seedKm * KM_LAT, t.lon + seedKm * kmLon(t.lat)], d: Math.max(0, maxDepth - 2) })));
  const seen = new Map(); let failed = 0, ok = 0, idx = 0, active = 0, stopped = false, lastErr;
  const live = new Set(), one = makePiece({ fetcher, endpoints, attemptMs, hedgeMs, live });
  const stop = () => { if (stopped) return; stopped = true; for (const f of [...live]) f(null); };
  const deadline = setTimeout(stop, deadlineMs);
  if (signal) { if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true }); }
  const split = (job) => { for (const b of splitTile(job.b)) queue.push({ b, d: job.d + 1 }); };
  const worker = async () => {
    while (!stopped) {
      const job = queue.shift();
      if (!job) { if (active === 0) break; await new Promise((r) => setTimeout(r, 15)); continue; }
      active++;
      try {
        const r = await one(make(job.b), idx++);
        if (!r) continue;
        if (r.fail) { if (r.big && job.d < maxDepth) split(job); else { failed++; lastErr = r.err; } continue; }
        ok++; for (const el of r.els) if (keep(el)) seen.set(el.type + el.id, el);
        if (r.els.length >= limit && job.d < maxDepth) split(job);
        if (onProgress) onProgress([...seen.values()]);
      } finally { active--; }
    }
  };
  try { await Promise.all(Array.from({ length: concurrency }, worker)); }
  finally { clearTimeout(deadline); if (signal) signal.removeEventListener("abort", stop); }
  if (!ok && !stopped) throw lastErr || busyErr();
  return { elements: [...seen.values()], failed, partial: stopped || queue.length > 0 };
}

// ---- Backup source ----------------------------------------------------------------------------------------------
// When the Overpass servers are down or hung, a search used to come back empty. Nominatim (the place lookup, on separate
// servers) can also find businesses by type inside a box. It returns at most 40 per request and is rate limited (one request a
// second), so the list is shorter, but it is never empty while the businesses exist on the map. Used only after Overpass fails.
const NON_BUSINESS = new Set(["place", "boundary", "highway", "natural", "landuse", "waterway", "railway", "route", "man_made", "building", "aeroway", "historic"]);
export function fallbackTerms(plan, max = 10) {
  const out = [];
  const add = (t) => { t = String(t || "").toLowerCase().replace(/_/g, " ").trim(); if (t && t.length <= 40 && !out.includes(t)) out.push(t); };
  for (const id of (plan && plan.cats) || []) {
    const c = categoryById(id); if (!c) continue;
    for (const [, v] of c.tags || []) add(v);
    if (!(c.tags || []).length) add(String(c.label).split(/[\/&,]/)[0]);
  }
  for (const t of (plan && plan.terms) || []) add(t);
  if (!out.length) ["restaurant", "cafe", "salon", "dentist", "contractor", "shop", "plumber", "auto repair"].forEach(add);
  return out.slice(0, max);
}
export function poiUrl(term, box) {
  const [s, w, n, e] = box;
  return NOMINATIM + "?" + new URLSearchParams({ q: term, format: "jsonv2", limit: "40", addressdetails: "1", extratags: "1", bounded: "1", viewbox: `${w},${n},${e},${s}` }).toString();
}
// A Nominatim hit shaped like an Overpass element, so the normal parser handles both the same way.
export function poiToElement(it) {
  if (!it || NON_BUSINESS.has(it.category)) return null;
  const a = it.address || {}, tags = { ...(it.extratags || {}) };
  const name = String(it.name || "").trim(); if (!name) return null;
  tags.name = name; if (it.category && it.type) tags[it.category] = it.type;
  const set = (k, v) => { if (v && !tags[k]) tags[k] = v; };
  set("addr:housenumber", a.house_number); set("addr:street", a.road); set("addr:city", a.city || a.town || a.village || a.hamlet || a.municipality);
  set("addr:postcode", a.postcode); set("addr:state", a.state);
  const lat = Number(it.lat), lon = Number(it.lon); if (!Number.isFinite(lat) || !Number.isFinite(lon) || !it.osm_id) return null;
  return { type: it.osm_type || "node", id: it.osm_id, lat, lon, tags };
}
export async function nominatimFallback({ place, plan, scope = {} }, { fetcher = fetch, onProgress, signal, spacingMs = 1100, deadlineMs = 30000, maxRequests = 24 } = {}) {
  const box = searchBox({ place, scope }), [s0, w0, n0, e0] = box, span = Math.max(n0 - s0, e0 - w0), g = span > 3 ? 3 : span > 0.8 ? 2 : 1;
  const cells = []; for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) cells.push([s0 + ((n0 - s0) * i) / g, w0 + ((e0 - w0) * j) / g, s0 + ((n0 - s0) * (i + 1)) / g, w0 + ((e0 - w0) * (j + 1)) / g]);
  const jobs = []; for (const t of fallbackTerms(plan)) for (const c of cells) jobs.push({ t, c }); jobs.length = Math.min(jobs.length, maxRequests);
  const mode = scope.mode === "around" || !place.area ? "around" : "area", R = Math.min(60, Math.max(2, scope.radiusKm || 12));
  const keep = (el) => mode !== "around" || dist(place.lat, place.lon, el.lat, el.lon) <= R * 1.02;
  const seen = new Map(), t0 = Date.now(); let requests = 0, failed = 0;
  for (const job of jobs) {
    if ((signal && signal.aborted) || Date.now() - t0 > deadlineMs) break;
    if (requests && spacingMs) await new Promise((r) => setTimeout(r, spacingMs));
    if ((signal && signal.aborted) || Date.now() - t0 > deadlineMs) break;
    requests++;
    try {
      const r = await fetcher(poiUrl(job.t, job.c), { headers: { accept: "application/json" }, signal });
      if (!r.ok) { failed++; if (r.status === 429 || r.status >= 500) break; continue; }
      for (const it of await r.json()) { const el = poiToElement(it); if (el && keep(el)) seen.set(el.type + el.id, el); }
      if (onProgress && seen.size) onProgress([...seen.values()]);
    } catch (e) { if (e && e.name === "AbortError") break; failed++; }
  }
  return { elements: [...seen.values()], requests, failed, partial: requests < jobs.length };
}

// Named places around a search, used to say which town a business is in when its map entry has no addr:city.
// Returns [{name, lat, lon}], or [] if the map servers don't answer in time (the town is then left blank, never guessed).
export async function fetchTowns({ place, scope = {}, wide = false }, { fetcher = fetch, endpoints = OVERPASS, attemptMs = 15000, hedgeMs = 4000, signal, rich = false } = {}) {
  const kinds = wide && !place.province ? "city|town" : "city|town|village";
  const [s, w, n, e] = searchBox({ place, scope }), pad = 0.1;
  const q = `[out:json][timeout:20];\nnode["place"~"^(${kinds})$"]["name"](${(s - pad).toFixed(4)},${(w - pad).toFixed(4)},${(n + pad).toFixed(4)},${(e + pad).toFixed(4)});\nout;`;
  const live = new Set(), one = makePiece({ fetcher, endpoints, attemptMs, hedgeMs, live });
  if (signal) { if (signal.aborted) return []; signal.addEventListener("abort", () => { for (const f of [...live]) f(null); }, { once: true }); }
  const r = await one(q, 0);
  return r && r.els ? r.els.filter((x) => x.tags && x.tags.name && x.lat != null).map((x) => ({ name: x.tags.name, lat: x.lat, lon: x.lon, ...(rich ? { kind: x.tags.place, pop: Number(String(x.tags.population || "").replace(/\D/g, "")) || 0 } : {}) })) : [];
}

// Largest places first: cities, then towns, then villages; within a kind, by population when the map has it.
export function bigTowns(towns, n = 12) {
  const rank = { city: 0, town: 1, village: 2 };
  return [...(towns || [])].sort((a, b) => (rank[a.kind] ?? 3) - (rank[b.kind] ?? 3) || (b.pop || 0) - (a.pop || 0)).slice(0, n);
}

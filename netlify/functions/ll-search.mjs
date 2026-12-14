// Search allowance. The search itself runs in the browser against OpenStreetMap; this only counts it.
//   {action:"check", sc, wide}            -> 200 if a search is allowed, 402 if the free search or this month's pool for that distance is used up
//   {action:"record", found:n, fp, sc, wide} -> counts one search against that distance's pool (only when it found at least one business)
// sc = "city" | "10" | "25" | "50"; wide = a province or country search (counts against the 50 km pool).
import { authorize, searchAllowed, recordSearch, bucketOf, PLANS, J } from "../lib/access.mjs";
export default async (req) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  const auth = await authorize(req);
  if (!auth.ok) return J({ error: auth.error }, auth.status);
  let b; try { b = await req.json(); } catch { return J({ error: "Bad request." }, 400); }
  const bucket = bucketOf(String((b && b.sc) || "city"), !!(b && b.wide));
  if (b && b.action === "record") {
    if (!(Number(b.found) >= 1)) return J({ counted: false, empty: true, search: auth.search || null });
    const search = await recordSearch(auth, String(b.fp || ""), new Date(), bucket).catch(() => auth.search || null);
    const counted = !!(search && search.counted), info = search ? { used: search.used, limit: search.limit, monthly: search.monthly, by: search.by } : null;
    return J({ counted, repeat: !!search && !counted, search: info });
  }
  if (!searchAllowed(auth, bucket)) {
    const paid = !!PLANS[auth.tier], name = bucket === "city" ? "city" : `${bucket} km`;
    return J({ error: paid ? `You've used this month's ${name} searches. They come back next month${auth.tier === "starter" ? ", or move up to Growth or Pro for more" : auth.tier === "growth" ? ", or move up to Pro for more" : ""}.` : "You've used your free searches.", upgrade: true, bucket, search: auth.search }, 402);
  }
  return J({ ok: true, search: auth.search || null });
};
export const config = { path: "/api/ll-search", method: "POST" };

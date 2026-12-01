// Search allowance. The search itself runs in the browser against OpenStreetMap; this only counts it.
//   {action:"check"}                      -> 200 if a search is allowed, 402 if the free searches are used up
//   {action:"record", found:n, fp:"..."}  -> counts one search (only when it found at least one business)
import { authorize, searchAllowed, recordSearch, J } from "../lib/access.mjs";
export default async (req) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  const auth = await authorize(req);
  if (!auth.ok) return J({ error: auth.error }, auth.status);
  let b; try { b = await req.json(); } catch { return J({ error: "Bad request." }, 400); }
  if (b && b.action === "record") {
    if (!(Number(b.found) >= 1)) return J({ counted: false, empty: true, search: auth.search || null });
    const search = await recordSearch(auth, String(b.fp || ""), new Date()).catch(() => auth.search || null);
    const counted = !!(search && search.counted), info = search ? { used: search.used, limit: search.limit } : null;
    return J({ counted, repeat: !!search && !counted, search: info });
  }
  if (!searchAllowed(auth)) return J({ error: "You've used your free searches.", upgrade: true, search: auth.search }, 402);
  return J({ ok: true, search: auth.search || null });
};
export const config = { path: "/api/ll-search", method: "POST" };

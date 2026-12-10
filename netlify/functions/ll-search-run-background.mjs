// Background worker for the free plan's one search (a "-background" function: answers 202 at once, runs for minutes).
// The browser polls /api/ll-search-status for progress and the result. Paid and owner accounts search in the browser as before.
import { authorize, searchAllowed, recordSearch } from "../lib/access.mjs";
import { cleanRequest, runSearch, freeScopeOk, jobStore, jobKey } from "../lib/searchjob.mjs";

export default async (req) => {
  if (req.method !== "POST") return new Response("", { status: 405 });
  const auth = await authorize(req);
  if (!auth.ok || auth.role !== "user" || auth.tier !== "free") return new Response("", { status: 202 });
  let b; try { b = await req.json(); } catch { b = null; }
  const s = await jobStore(), key = jobKey(auth.code), now = () => new Date().toISOString();
  const prev = await s.get(key, { type: "json" }).catch(() => null);
  const keep = prev && prev.status === "done" && prev.counted; // a counted result is never overwritten by a refused or failed attempt
  const fail = (error, status = "error") => (keep ? null : s.setJSON(key, { status, error, updatedAt: now() }));
  if (!searchAllowed(auth)) { await fail("You've used your free search.", "denied"); return new Response("", { status: 202 }); }
  const r = cleanRequest(b);
  if (!r) { await fail("That search wasn't understood. Try again."); return new Response("", { status: 202 }); }
  if (!freeScopeOk(r)) { await fail("The free search covers the city only. Searching 10, 25 or 50 km around, or a whole province or country, needs a plan. Nothing was counted.", "gated"); return new Response("", { status: 202 }); }
  if (prev && prev.status === "running" && Date.now() - new Date(prev.updatedAt) < 150000) return new Response("", { status: 202 }); // already running
  const startedAt = now(); let last = 0;
  await s.setJSON(key, { status: "running", found: 0, startedAt, updatedAt: startedAt, fp: r.fp });
  try {
    const out = await runSearch(r, { onProgress: (n) => { if (Date.now() - last > 3000) { last = Date.now(); s.setJSON(key, { status: "running", found: n, startedAt, updatedAt: now(), fp: r.fp }).catch(() => {}); } } });
    if (out.leads.length) await recordSearch(auth, r.fp, new Date()).catch(() => {}); // only a search that found something counts
    await s.setJSON(key, { status: "done", startedAt, updatedAt: now(), fp: r.fp, partial: out.partial, backup: out.backup, label: r.place.label, total: out.leads.length,
      openIds: out.leads.map((l) => l.id), leads: Object.fromEntries(out.leads.map((l) => [l.id, l])), counted: out.leads.length > 0 });
  } catch { await fail("The map servers didn't answer. Nothing was counted. Try again in a few minutes."); }
  return new Response("", { status: 202 });
};

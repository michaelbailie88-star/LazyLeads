// Progress and result of the server-side search. A free account only ever receives the open share; the locked
// businesses stay on the server and are handed over (action "unlock") once the account is on a paid plan.
import { authorize, J } from "../lib/access.mjs";
import { jobStore, jobKey } from "../lib/searchjob.mjs";

export default async (req) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  const auth = await authorize(req);
  if (!auth.ok) return J({ error: auth.error }, auth.status);
  if (auth.role !== "user") return J({ status: "none" });
  let b; try { b = await req.json(); } catch { b = {}; }
  const job = await (await jobStore()).get(jobKey(auth.code), { type: "json" }).catch(() => null);
  if (!job) return J({ status: "none" });
  if (job.status !== "done") return J({ status: job.status, found: job.found || 0, error: job.error || "", elapsedMs: Date.now() - new Date(job.startedAt || job.updatedAt) });
  const free = auth.tier === "free", openSet = new Set(job.openIds);
  const base = { status: "done", total: job.total, label: job.label || "", partial: !!job.partial, backup: !!job.backup, counted: !!job.counted };
  if (b && b.action === "unlock") {
    if (free) return J({ error: "Pick a plan to unlock the rest.", upgrade: true }, 402);
    return J({ ...base, leads: Object.values(job.leads), openIds: job.openIds });
  }
  const ids = free ? job.openIds : Object.keys(job.leads);
  return J({ ...base, leads: ids.map((id) => job.leads[id]), openIds: job.openIds, locked: free ? job.total - openSet.size : 0 });
};
export const config = { path: "/api/ll-search-status", method: "POST" };

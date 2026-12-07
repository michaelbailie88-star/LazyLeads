// POST /api/ll-digest  {action:"get"|"enable"|"disable", email?, request?}  -> the weekly fresh-leads email settings for this account.
import { authorize, J } from "../lib/access.mjs";
import { eligible, idFor, getRec, enable, disable, view } from "../lib/digest.mjs";

export default async (req) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  const auth = await authorize(req);
  if (!auth.ok) return J({ error: auth.error }, auth.status);
  let b; try { b = await req.json(); } catch { b = {}; }
  const act = b && b.action;
  if (act === "get") return J({ eligible: eligible(auth), ...view(eligible(auth) ? await getRec(idFor(auth)) : null) });
  if (act === "enable") { const r = await enable(auth, b); return J(r.body, r.status); }
  if (act === "disable") { const r = await disable(auth); return J(r.body, r.status); }
  return J({ error: "Unknown action." }, 400);
};
export const config = { path: "/api/ll-digest", method: "POST" };

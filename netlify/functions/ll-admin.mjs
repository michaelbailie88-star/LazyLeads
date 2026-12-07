// Owner-only admin API: manage invite codes. Requires LAZYLEADS_KEY in x-ll-key. Users' codes can never reach this.
import { isOwner, ownerConfigured, createCode, listCodes, updateCode, deleteCode, J } from "../lib/access.mjs";
import { buildStats } from "../lib/stats.mjs";
export default async (req) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  if (!ownerConfigured()) return J({ error: "LAZYLEADS_KEY is not set on the server." }, 503);
  if (!isOwner(req.headers.get("x-ll-key") || "")) return J({ error: "Wrong key." }, 401);
  let b; try { b = await req.json(); } catch { return J({ error: "Bad request." }, 400); }
  try {
    switch (b && b.action) {
      case "list": { const codes = await listCodes(); return J({ codes, totals: { codes: codes.length, active: codes.filter((c) => !c.revoked).length, usedThisMonth: codes.reduce((n, c) => n + c.used, 0), allTime: codes.reduce((n, c) => n + c.totalUsed, 0) } }); }
      case "stats": return J(buildStats(await listCodes()));
      case "create": return J({ code: await createCode(b) });
      case "update": { const r = await updateCode(b.code, b.patch || {}); return r ? J({ code: r }) : J({ error: "No such code." }, 404); }
      case "delete": return (await deleteCode(b.code)) ? J({ ok: true }) : J({ error: "Bad code." }, 400);
      default: return J({ error: "Unknown action." }, 400);
    }
  } catch (e) { return J({ error: "Admin service unavailable. " + String((e && e.message) || "").slice(0, 80) }, 503); }
};
export const config = { path: "/api/ll-admin", method: "POST" };

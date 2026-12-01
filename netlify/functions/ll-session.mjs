// Verifies a key or access code and reports the role and remaining scans. Does not consume quota.
import { authorize, J } from "../lib/access.mjs";
export default async (req) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  const a = await authorize(req);
  if (!a.ok) return J({ error: a.error }, a.status);
  return J({ role: a.role, label: a.label || (a.role === "owner" ? "Owner" : ""), quota: a.quota || null });
};
export const config = { path: "/api/ll-session", method: "POST" };

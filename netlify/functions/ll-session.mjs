// Verifies a key or access code and reports the role, plan, remaining scans and searches. Does not consume anything.
import { authorize, recordSeen, J, PLANS, FREE_SEARCHES, poolTotal } from "../lib/access.mjs";
const env = (k) => (typeof Netlify !== "undefined" && Netlify.env ? Netlify.env.get(k) : process.env[k]) || "";
// Public Stripe Payment Link URLs (not secrets). The app adds the user's code so the webhook knows who paid.
// CAD links: STRIPE_LINK_STARTER_CA / STRIPE_LINK_PRO_CA (the older STRIPE_LINK_STARTER / STRIPE_LINK_PRO still work).
// USD links: STRIPE_LINK_STARTER_US / STRIPE_LINK_PRO_US. Growth: STRIPE_LINK_GROWTH_CA / STRIPE_LINK_GROWTH_US (the plan only shows once its link is set).
const ENV = { cad: { starter: ["STRIPE_LINK_STARTER_CA", "STRIPE_LINK_STARTER"], growth: ["STRIPE_LINK_GROWTH_CA"], pro: ["STRIPE_LINK_PRO_CA", "STRIPE_LINK_PRO"] }, usd: { starter: ["STRIPE_LINK_STARTER_US"], growth: ["STRIPE_LINK_GROWTH_US"], pro: ["STRIPE_LINK_PRO_US"] } };
export const links = (currency = "cad") => Object.fromEntries(Object.entries(ENV[currency]).map(([k, names]) => [k, names.map(env).find(Boolean) || ""])
  .filter(([, u]) => /^https:\/\/(buy|checkout)\.stripe\.com\//.test(u))
  .map(([k, u]) => [k, { url: u, label: PLANS[k].label, price: PLANS[k].price, currency: currency.toUpperCase(), scans: PLANS[k].scans, pools: PLANS[k].pools, searches: poolTotal(PLANS[k]) }]));
export default async (req, ctx) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  const a = await authorize(req);
  if (!a.ok) return J({ error: a.error }, a.status);
  try { await recordSeen(a); } catch { /* stats must never block a sign-in */ }
  const sells = a.rec && /^Auto-issued\. Sells: /.test(a.rec.note || "") ? String(a.rec.note).slice(20, 220) : "";
  const g = ctx && ctx.geo || {}, gc = g.country && g.country.code || "", geo = (gc === "CA" || gc === "US") && g.city ? { country: gc.toLowerCase(), city: String(g.city).slice(0, 60) } : null;
  return J({ sells, geo, role: a.role, label: a.label || (a.role === "owner" ? "Owner" : ""), quota: a.quota || null, tier: a.tier || null, search: a.search || null, freeSearches: FREE_SEARCHES, plans: links("cad"), plansUSD: links("usd"), currency: (a.rec && a.rec.currency) || null });
};
export const config = { path: "/api/ll-session", method: "POST" };

// Verifies a key or access code and reports the role, plan, remaining scans and searches. Does not consume anything.
import { authorize, J, PLANS, FREE_SEARCHES } from "../lib/access.mjs";
const env = (k) => (typeof Netlify !== "undefined" && Netlify.env ? Netlify.env.get(k) : process.env[k]) || "";
// Public Stripe Payment Link URLs (not secrets). The app adds the user's code so the webhook knows who paid.
const links = () => Object.fromEntries(Object.entries({ starter: env("STRIPE_LINK_STARTER"), pro: env("STRIPE_LINK_PRO") }).filter(([, u]) => /^https:\/\/(buy|checkout)\.stripe\.com\//.test(u)).map(([k, u]) => [k, { url: u, label: PLANS[k].label, price: PLANS[k].price, scans: PLANS[k].scans }]));
export default async (req) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  const a = await authorize(req);
  if (!a.ok) return J({ error: a.error }, a.status);
  return J({ role: a.role, label: a.label || (a.role === "owner" ? "Owner" : ""), quota: a.quota || null, tier: a.tier || null, search: a.search || null, freeSearches: FREE_SEARCHES, plans: links() });
};
export const config = { path: "/api/ll-session", method: "POST" };

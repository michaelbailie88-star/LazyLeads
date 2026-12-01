// Stripe webhook: upgrades an access code when its payment completes, and downgrades it when the subscription ends.
// Needs STRIPE_WEBHOOK_SECRET (whsec_...). Without it the endpoint refuses everything.
import { verifySignature, handleEvent } from "../lib/stripe.mjs";
const env = (k) => (typeof Netlify !== "undefined" && Netlify.env ? Netlify.env.get(k) : process.env[k]) || "";
const R = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
export default async (req) => {
  if (req.method !== "POST") return R({ error: "Use POST." }, 405);
  const secret = env("STRIPE_WEBHOOK_SECRET");
  if (!secret) return R({ error: "Webhook secret not set." }, 503);
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("stripe-signature"), secret)) return R({ error: "Bad signature." }, 400);
  let evt; try { evt = JSON.parse(raw); } catch { return R({ error: "Bad body." }, 400); }
  try { return R({ received: true, ...(await handleEvent(evt)) }); } catch { return R({ error: "Could not apply that event." }, 500); }
};
export const config = { path: "/api/ll-stripe", method: "POST" };

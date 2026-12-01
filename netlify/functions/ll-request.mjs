// Public "Request access" endpoint: makes one invite code for an email address and emails it. See lib/requests.mjs.
import { J } from "../lib/access.mjs";
import { requestCode } from "../lib/requests.mjs";
export default async (req) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  const url = new URL(req.url), origin = req.headers.get("origin");
  if (origin) { try { if (new URL(origin).host !== url.host) return J({ error: "Not allowed." }, 403); } catch { return J({ error: "Not allowed." }, 403); } }
  let b; try { b = await req.json(); } catch { return J({ error: "Bad request." }, 400); }
  if (!b || typeof b !== "object") return J({ error: "Bad request." }, 400);
  const ip = (req.headers.get("x-nf-client-connection-ip") || "").slice(0, 64);
  try {
    const r = await requestCode({ name: b.name, email: b.email, offer: b.offer, bot: b["bot-field"] }, { ip, appUrl: url.origin + "/app/" });
    return J(r.body, r.status);
  } catch (e) { return J({ error: "Something went wrong. Your request may still have reached us. Please try again shortly." }, 503); }
};
export const config = { path: "/api/ll-request", method: "POST" };

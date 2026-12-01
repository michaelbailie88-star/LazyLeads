// Stripe webhook logic: verify the signature, then move a code between plans. No Stripe SDK needed.
import crypto from "node:crypto";
import { CODE_RE, PLANS, normCode, setTier, findCodeBySub } from "./access.mjs";

// Stripe-Signature: "t=timestamp,v1=hexsig[,v1=...]". Signed payload is `${t}.${rawBody}` with HMAC-SHA256.
export function verifySignature(raw, header, secret, nowMs = Date.now(), toleranceSec = 300) {
  if (!secret || !header) return false;
  const parts = Object.create(null), v1 = [];
  for (const p of String(header).split(",")) { const i = p.indexOf("="); if (i < 1) continue; const k = p.slice(0, i).trim(), v = p.slice(i + 1).trim(); if (k === "v1") v1.push(v); else parts[k] = v; }
  const t = Number(parts.t);
  if (!t || Math.abs(nowMs / 1000 - t) > toleranceSec || !v1.length) return false;
  const want = crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest();
  return v1.some((h) => /^[0-9a-f]{64}$/i.test(h) && crypto.timingSafeEqual(Buffer.from(h, "hex"), want));
}

const tierFromSession = (o) => {
  const m = o.metadata && o.metadata.tier;
  if (PLANS[m]) return m;
  return Object.keys(PLANS).find((k) => PLANS[k].priceCents === o.amount_total) || null; // fallback if metadata is missing
};

export async function handleEvent(evt) {
  const o = evt && evt.data && evt.data.object;
  if (!o) return { ignored: "no object" };
  if (evt.type === "checkout.session.completed") {
    if (o.payment_status !== "paid" && o.payment_status !== "no_payment_required") return { ignored: "not paid" };
    const code = normCode(o.client_reference_id), tier = tierFromSession(o);
    if (!CODE_RE.test(code)) return { ignored: "no access code on this payment" };
    if (!tier) return { ignored: "unknown plan" };
    const r = await setTier(code, { tier, stripeCustomer: o.customer, stripeSub: o.subscription });
    return r ? { upgraded: code, tier } : { ignored: "code not found" };
  }
  if (evt.type === "customer.subscription.deleted" || (evt.type === "customer.subscription.updated" && /^(canceled|unpaid|incomplete_expired)$/.test(o.status || ""))) {
    const code = await findCodeBySub(o.id);
    if (!code) return { ignored: "subscription not linked to a code" };
    await setTier(code, { tier: "free" });
    return { downgraded: code };
  }
  return { ignored: evt.type };
}

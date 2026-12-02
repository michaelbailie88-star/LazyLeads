// Buying-signal enrichment that costs nothing: e-commerce platform flags from a page's HTML, and email-authentication
// (SPF / DMARC) status from public DNS over Cloudflare DNS-over-HTTPS. Pure parsers + one injectable-fetch lookup.
const DOH = "https://cloudflare-dns.com/dns-query";

const PLATFORMS = [
  ["Shopify", /cdn\.shopify\.com|Shopify\.theme|myshopify\.com/i],
  ["WooCommerce", /woocommerce|wc-ajax|wp-content\/plugins\/woocommerce/i],
  ["BigCommerce", /cdn\d*\.bigcommerce\.com|bigcommerce\.com\/s-/i],
  ["Magento", /Magento_|\/static\/frontend\/|mage\/cookies/i],
  ["Squarespace Commerce", /squarespace-commerce|sqs-add-to-cart|Static\.SQUARESPACE_CONTEXT[\s\S]{0,400}commerce/i],
  ["Wix Stores", /wixstores|wix-stores|ecom\.wixapps/i],
  ["PrestaShop", /prestashop/i],
  ["OpenCart", /catalog\/view\/theme|route=checkout\/cart/i],
];
const PAYMENTS = [["Stripe", /js\.stripe\.com|stripe\.com\/v3/i], ["PayPal", /paypal\.com\/sdk|paypalobjects\.com/i], ["Square", /squareup\.com|square\.site/i], ["Shop Pay", /shop-pay|shopify-pay/i], ["Klarna", /klarna\.com/i], ["Afterpay", /afterpay/i]];

export function detectEcommerce(html) {
  const h = String(html || "");
  const platform = (PLATFORMS.find(([, re]) => re.test(h)) || [])[0] || "";
  const flags = {
    cart: /add[-_ ]to[-_ ]cart|addtocart|\/cart\b|shopping[-_ ]cart|cart-drawer/i.test(h),
    checkout: /\/checkout\b|checkout-button|proceed to checkout/i.test(h),
    productSchema: /"@type"\s*:\s*"Product"|itemtype=["']https?:\/\/schema\.org\/Product/i.test(h),
    priceMarkup: /itemprop=["']price["']|class=["'][^"']*\bprice\b/i.test(h),
  };
  const payments = PAYMENTS.filter(([, re]) => re.test(h)).map(([n]) => n);
  const hits = Object.values(flags).filter(Boolean).length;
  return { isEcommerce: !!platform || hits >= 2 || (flags.cart && payments.length > 0), platform, flags, payments };
}

export const domainOf = (v) => {
  const s = String(v || "").trim().toLowerCase();
  const raw = s.includes("@") && !s.includes("/") ? s.split("@").pop() : s;
  try { return new URL(/^https?:\/\//.test(raw) ? raw : "https://" + raw).hostname.replace(/^www\./, ""); } catch { return ""; }
};
export const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|aol|proton|protonmail|gmx)\.[a-z.]+$/i;
export const dohUrl = (name, type = "TXT") => `${DOH}?name=${encodeURIComponent(name)}&type=${type}`;

// DoH returns TXT data as "\"v=spf1 ...\"" and long records as several quoted chunks that must be joined.
export function txtValues(json) {
  return ((json && json.Answer) || []).filter((a) => a.type === 16 && typeof a.data === "string")
    .map((a) => { const parts = a.data.match(/"((?:[^"\\]|\\.)*)"/g); return parts ? parts.map((p) => p.slice(1, -1).replace(/\\(.)/g, "$1")).join("") : a.data; });
}

export function parseSpf(records) {
  const rec = (records || []).filter((r) => /^v=spf1(\s|$)/i.test(r.trim()));
  if (!rec.length) return { present: false, problems: ["No SPF record"] };
  if (rec.length > 1) return { present: true, record: rec[0], all: "", problems: ["More than one SPF record (receivers treat this as an error)"] };
  const rec1 = rec[0].trim(), m = rec1.match(/(?:^|\s)([+\-~?]?)all\s*$/i);
  const all = m ? (m[1] || "+") : "";
  const problems = [];
  if (!m) problems.push("SPF has no closing all rule");
  else if (all === "+" ) problems.push("SPF allows any sender (+all)");
  else if (all === "?") problems.push("SPF is neutral (?all)");
  const lookups = (rec1.match(/(?:^|\s)(include:|a[:\s/]|mx[:\s/]|ptr|exists:|redirect=)/gi) || []).length;
  if (lookups > 10) problems.push("SPF needs more than 10 DNS lookups");
  return { present: true, record: rec1, all, soft: all === "~", problems };
}

export function parseDmarc(records) {
  const rec = (records || []).find((r) => /^v=DMARC1\s*;/i.test(r.trim()));
  if (!rec) return { present: false, problems: ["No DMARC record"] };
  const tags = {};
  for (const part of rec.split(";")) { const i = part.indexOf("="); if (i > 0) tags[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim(); }
  const policy = (tags.p || "").toLowerCase();
  const problems = [];
  if (!["none", "quarantine", "reject"].includes(policy)) problems.push("DMARC policy missing or invalid");
  else if (policy === "none") problems.push("DMARC is monitor-only (p=none), spoofed mail is not blocked");
  if (!tags.rua) problems.push("No DMARC report address (rua)");
  return { present: true, record: rec.trim(), policy, pct: tags.pct ? Number(tags.pct) : 100, rua: tags.rua || "", problems };
}

export function gradeEmailAuth(spf, dmarc) {
  if (!spf.present && !dmarc.present) return "none";
  if (!spf.present || !dmarc.present || dmarc.policy === "none" || spf.all === "+" || spf.all === "?" || spf.all === "") return "weak";
  return "good";
}

export async function lookupTxt(name, fetcher = fetch, signal) {
  const r = await fetcher(dohUrl(name), { headers: { Accept: "application/dns-json" }, signal });
  if (!r.ok) throw new Error(`DNS lookup returned ${r.status}`);
  return txtValues(await r.json());
}

export async function emailAuth(target, { fetcher = fetch, signal } = {}) {
  const domain = domainOf(target);
  if (!domain || !domain.includes(".")) return { domain: "", error: "No domain to check" };
  if (FREE_MAIL.test(domain)) return { domain, skipped: true, error: "Free mail address, no domain of their own to check" };
  const [s, d] = await Promise.allSettled([lookupTxt(domain, fetcher, signal), lookupTxt("_dmarc." + domain, fetcher, signal)]);
  if (s.status === "rejected" && d.status === "rejected") return { domain, error: "Could not reach DNS right now" };
  const spf = parseSpf(s.status === "fulfilled" ? s.value : []), dmarc = parseDmarc(d.status === "fulfilled" ? d.value : []);
  return { domain, spf, dmarc, grade: gradeEmailAuth(spf, dmarc), partial: s.status === "rejected" || d.status === "rejected" };
}

// Plain-language talking points for the outreach email, only from what was actually observed.
export function pitchAngles({ ecommerce, auth } = {}) {
  const out = [];
  if (ecommerce && ecommerce.isEcommerce) out.push(`Sells online${ecommerce.platform ? " on " + ecommerce.platform : ""}${ecommerce.payments && ecommerce.payments.length ? " (" + ecommerce.payments.join(", ") + ")" : ""}: cart and checkout speed directly affect sales.`);
  if (auth && auth.grade === "none") out.push(`${auth.domain} has no SPF or DMARC, so its emails may land in spam and anyone can spoof it.`);
  else if (auth && auth.grade === "weak") out.push(`${auth.domain} email authentication is weak: ${[...auth.spf.problems, ...auth.dmarc.problems].filter(Boolean)[0]}.`);
  return out;
}

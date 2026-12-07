// One-page "here's roughly what your website could look like" mockup for a business with no website.
// Pure function, no DOM. It uses ONLY what was found about the business (name, type, city, phone, address, hours,
// Facebook / Instagram links). Anything that wasn't found is shown as a clearly marked sample block, never as a fact:
// no invented services, reviews, years in business or photos. The page has no scripts and loads nothing from outside.
import { esc, hexOk, textOn } from "./util.js";
import { presenceOf } from "./presence.js";

const FALLBACK = "#0f4c5c";
const safeHttps = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u || "")) ? String(u) : "");
const telHref = (p) => { const d = String(p || "").replace(/[^\d+]/g, ""); return d.length >= 7 ? "tel:" + d : ""; };

export function mockupAvailable(lead, enrich) { return !presenceOf(lead, enrich).web; }

export function buildMockup({ lead, enrich = null, profile = {} }) {
  const l = lead || {}, pres = presenceOf(l, enrich);
  const accent = hexOk(profile.accent) ? profile.accent : FALLBACK, on = textOn(accent);
  const name = String(l.name || "Your business").trim();
  const cat = String(l.catLabel || "").trim();
  const city = l.city && !l.cityNear ? String(l.city).trim() : "";
  const phone = String(l.phone || (enrich && enrich.phones && enrich.phones[0] && enrich.phones[0].phone) || "").trim();
  const tel = telHref(phone);
  const addr = [l.street, city, l.province, l.postcode].filter(Boolean).join(", ");
  const hours = String(l.hours || "").trim();
  const fb = safeHttps(pres.fb), ig = safeHttps(pres.ig);
  const maker = String(profile.business || profile.name || "").trim();
  const tag = [cat, city].filter(Boolean).join(" in ");

  const sample = (title) => `<div class="card"><span class="pill">Sample</span><h3>${esc(title)}</h3><p>Your real text and photos go here.</p></div>`;
  const contactRows = [
    phone ? `<li><b>Phone</b> ${tel ? `<a href="${esc(tel)}">${esc(phone)}</a>` : esc(phone)}</li>` : "",
    addr ? `<li><b>Find us</b> ${esc(addr)}</li>` : "",
    hours ? `<li><b>Hours</b> ${esc(hours)}</li>` : "",
    fb ? `<li><b>Facebook</b> <a href="${esc(fb)}" rel="noopener noreferrer">${esc(fb.replace("https://", ""))}</a></li>` : "",
    ig ? `<li><b>Instagram</b> <a href="${esc(ig)}" rel="noopener noreferrer">${esc(ig.replace("https://", ""))}</a></li>` : "",
  ].filter(Boolean).join("");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(name)}: website mockup</title>
<style>
*{box-sizing:border-box}body{margin:0;font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18202b;background:#fff}
.rib{background:#fff3c4;color:#4a3a00;font-size:13px;text-align:center;padding:8px 12px;border-bottom:1px solid #ecd98a}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 20px;border-bottom:1px solid #e6e9ee}
.top b{font-size:18px}.top a.cta{background:${accent};color:${on};text-decoration:none;padding:9px 16px;border-radius:999px;font-weight:700;font-size:14px;white-space:nowrap}
.hero{background:${accent};color:${on};padding:56px 20px;text-align:center}
.hero h1{margin:0 0 8px;font-size:34px;line-height:1.15;overflow-wrap:anywhere}.hero p{margin:0 0 20px;opacity:.9}
.hero a{display:inline-block;background:${on};color:${accent};text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:700}
.wrap{max-width:860px;margin:0 auto;padding:32px 20px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}
.card{position:relative;border:1px dashed #b9c1cc;border-radius:14px;padding:18px;background:#f8fafc}.card h3{margin:0 0 6px;font-size:17px}.card p{margin:0;color:#5b6675;font-size:14px}
.pill{position:absolute;top:10px;right:10px;font-size:11px;background:#e6e9ee;color:#445;padding:2px 8px;border-radius:999px}
h2{font-size:22px;margin:0 0 14px}ul{list-style:none;margin:0;padding:0}li{padding:9px 0;border-bottom:1px solid #eef0f3;overflow-wrap:anywhere}li b{display:inline-block;min-width:78px;color:#5b6675}
a{color:${accent}}.foot{padding:22px 20px;text-align:center;color:#6b7686;font-size:13px;border-top:1px solid #e6e9ee}
</style></head><body>
<div class="rib">Preview mockup${maker ? ` made by ${esc(maker)}` : ""} for ${esc(name)}. This is a sample layout, not a live website. Text and photos in dashed boxes are placeholders.</div>
<div class="top"><b>${esc(name)}</b>${tel ? `<a class="cta" href="${esc(tel)}">Call ${esc(phone)}</a>` : ""}</div>
<div class="hero"><h1>${esc(name)}</h1>${tag ? `<p>${esc(tag)}</p>` : ""}${tel ? `<a href="${esc(tel)}">Call now</a>` : ""}</div>
<div class="wrap"><h2>What we do</h2><div class="grid">${sample("Service one")}${sample("Service two")}${sample("Service three")}</div></div>
<div class="wrap" style="padding-top:0"><h2>Photos of our work</h2><div class="grid">${sample("Photo")}${sample("Photo")}${sample("Photo")}</div></div>
<div class="wrap" style="padding-top:0"><h2>Get in touch</h2>${contactRows ? `<ul>${contactRows}</ul>` : `<p>Contact details go here.</p>`}</div>
<div class="foot">${esc(name)}${city ? " · " + esc(city) : ""}</div>
</body></html>`;
}

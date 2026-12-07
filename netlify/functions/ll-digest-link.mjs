// GET /api/ll-digest-link?a=confirm|stop&id=...&t=...  -> the one-click links in the weekly email. Shows a plain result page.
import { applyLink } from "../lib/digest.mjs";
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export default async (req) => {
  const u = new URL(req.url);
  const r = await applyLink({ a: u.searchParams.get("a"), id: u.searchParams.get("id") || "", t: u.searchParams.get("t") || "" }).catch(() => ({ ok: false, text: "Something went wrong. Please try again." }));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>LazyLeads</title><link rel="stylesheet" href="/ds.css"></head><body><main class="wrap" style="padding:80px 20px"><h1>${r.ok ? "All set." : "Hmm."}</h1><p>${esc(r.text)}</p><a class="btn primary" href="/app/">Open LazyLeads</a></main></body></html>`;
  return new Response(html, { status: r.ok ? 200 : 400, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
};
export const config = { path: "/api/ll-digest-link", method: "GET" };

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const csvCell = (v) => { let t = String(v ?? ""); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };
export const csv = (head, rows) => "﻿" + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
export const hexOk = (h) => /^#[0-9a-f]{6}$/i.test(String(h || ""));
// "0f766e", "#0F766E" and "#0fe" all become "#0f766e" / "#00ffee"; anything else is null.
export const normHex = (v) => { let x = String(v || "").trim().replace(/^#/, ""); if (/^[0-9a-f]{3}$/i.test(x)) x = x.split("").map((c) => c + c).join(""); return /^[0-9a-f]{6}$/i.test(x) ? "#" + x.toLowerCase() : null; };
export function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
// Readable text colour for a given background: whichever of near-black / white has more contrast.
export const textOn = (bg) => (contrast(bg, "#0b1020") >= contrast(bg, "#ffffff") ? "#0b1020" : "#ffffff");
export const fill = (tpl, vars) => String(tpl || "").replace(/\{(\w+)\}/g, (m, k) => (k in vars && vars[k] != null ? String(vars[k]) : m));
export const lc = (s) => String(s || "").replace(/^(\w)/, (c) => c.toLowerCase());
// A category label as it reads mid-sentence: "Bakeries & pastry shops" -> "bakeries & pastry shops", an acronym stays whole ("HVAC / heating & cooling"), no label -> "local businesses".
export const catPhrase = (label) => { const x = String(label || "").trim(); return !x ? "local businesses" : /^[A-Z]{2,}/.test(x) ? x : lc(x); };
export const bizDays = (from, to) => { let n = 0; const d = new Date(from); while (d < to) { d.setDate(d.getDate() + 1); const w = d.getDay(); if (w !== 0 && w !== 6) n++; } return n; };

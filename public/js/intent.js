// Turns whatever the user typed ("small business", "baked goods", "plumbng", "food, hair salons") into a search plan.
// Order of trust: broad words > group words > exact synonym > partial/prefix > typo-tolerant > raw name search.
import { CATEGORIES, CATEGORY_GROUPS, categoryById } from "./categories.js";
import { BROAD_WORDS, GROUP_AKA } from "./catalog.js";

const deaccent = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export const stemWord = (w) => w.length > 3 && w.endsWith("ies") ? w.slice(0, -3) + "y" : /(ches|shes|xes|zes|sses)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
export const norm = (s) => deaccent(s).replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean).map(stemWord).join(" ");

function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); best = Math.min(best, cur[j]); }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

let INDEX = null;
function index() {
  if (INDEX) return INDEX;
  const entries = [];
  for (const c of CATEGORIES) {
    const phrases = new Set([c.id, c.label, ...(c.aka || [])]);
    for (const p of phrases) { const n = norm(p); if (n) entries.push({ id: c.id, phrase: n, tokens: n.split(" ") }); }
  }
  const groups = new Map();
  for (const g of CATEGORY_GROUPS) { groups.set(norm(g), g); for (const a of GROUP_AKA[g] || []) groups.set(norm(a), g); }
  INDEX = { entries, groups, broad: new Set(BROAD_WORDS.map(norm)) };
  return INDEX;
}

const SPLIT = /\s*(?:,|;|\/|\||\+|\band\b(?=\s+\w+\s*$)|\bor\b)\s*/i;
export function splitPhrases(text) {
  const t = String(text || "").trim();
  if (!t) return [];
  // keep "x and y" intact when it is a known single phrase (e.g. "mom and pop"); otherwise split on commas first
  return t.split(/\s*[,;|\/+]\s*|\s+or\s+/i).map((s) => s.trim()).filter(Boolean).slice(0, 8);
}

function matchPhrase(p) {
  const ix = index(), n = norm(p);
  if (!n) return null;
  if (ix.broad.has(n)) return { kind: "broad" };
  if (ix.groups.has(n)) { const g = ix.groups.get(n); return { kind: "group", group: g, ids: CATEGORIES.filter((c) => c.group === g).map((c) => c.id) }; }
  const exact = [...new Set(ix.entries.filter((e) => e.phrase === n).map((e) => e.id))];
  if (exact.length) return { kind: "exact", ids: exact.slice(0, 3) };
  const toks = n.split(" ");
  const scored = new Map();
  const bump = (id, sc) => { if ((scored.get(id) || 0) < sc) scored.set(id, sc); };
  for (const e of ix.entries) {
    if (n.length >= 3 && e.phrase.startsWith(n)) bump(e.id, 0.85);                                   // "plumb" -> plumber
    else if (n.length >= 4 && e.tokens.some((t) => t.startsWith(n))) bump(e.id, 0.8);                // "salon" in "hair salon"
    else if (toks.length > 1 && toks.every((t) => e.tokens.includes(t))) bump(e.id, 0.75);          // "salon hair"
    else if (toks.length >= 1 && e.tokens.length > 1 && e.phrase.includes(" ") && toks.length >= 2 && e.tokens.every((t) => toks.includes(t))) bump(e.id, 0.7); // "best hair salon in town"
  }
  if (scored.size === 0 && n.length >= 4) {
    const max = n.length >= 9 ? 2 : 1;
    for (const e of ix.entries) { if (e.phrase.includes(" ") && toks.length === 1) continue; const d = lev(n, e.phrase, max); if (d <= max) bump(e.id, 0.6 - d * 0.05); }
  }
  if (!scored.size) return null;
  const ids = [...scored.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id).slice(0, 4);
  return { kind: "partial", ids, score: Math.max(...scored.values()) };
}

// resolve({ text, catId }) -> { cats: [ids], terms: [raw name terms], broad, notes: [string], label: string }
export function resolve({ text = "", catId = "" } = {}) {
  const cats = new Set(), terms = [], notes = [], groups = [];
  let broad = false;
  if (catId && categoryById(catId)) { cats.add(catId); notes.push(categoryById(catId).label); } // the picked type names itself, so the label never says "all kinds"
  for (const phrase of splitPhrases(text)) {
    const m = matchPhrase(phrase);
    if (!m) { terms.push(phrase.slice(0, 40)); notes.push(`names containing "${phrase}"`); continue; }
    if (m.kind === "broad") { broad = true; notes.push("all kinds of local businesses"); continue; }
    if (m.kind === "group") { m.ids.forEach((id) => cats.add(id)); groups.push(m.group); notes.push(`everything in ${m.group}`); continue; }
    m.ids.forEach((id) => cats.add(id));
    notes.push(`${categoryById(m.ids[0]).label}${m.ids.length > 1 ? " +" + (m.ids.length - 1) + " related" : ""}`);
    if (norm(phrase).length >= 3 && m.kind !== "exact") terms.push(phrase.slice(0, 40)); // typo/partial: also try the literal text as a name
  }
  if (!cats.size && !terms.length && !broad) broad = true; // nothing typed: show everything contactable
  return { cats: [...cats], terms: [...new Set(terms)], broad, groups, notes, label: notes.join(" · ") || "all kinds of local businesses" };
}

// Neighbouring ideas shown when a search comes back thin.
export function related(cats) {
  const out = new Set();
  for (const id of cats) { const c = categoryById(id); if (!c) continue; CATEGORIES.filter((x) => x.group === c.group && x.id !== id).slice(0, 3).forEach((x) => out.add(x.id)); }
  return [...out].slice(0, 5);
}

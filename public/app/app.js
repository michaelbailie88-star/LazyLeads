import { CATEGORIES, CATEGORY_GROUPS, categoryById, COUNTRIES, countryOf, regionName } from "../js/categories.js";
import { resolve, related } from "../js/intent.js";
import { socialUrl, presenceOf, tally, matchesPresence, PRESENCE_FILTERS } from "../js/presence.js";
import { geocode, overpassTiled, nominatimFallback, bigTowns, fetchTowns, parseElements, normName } from "../js/osm.js";
import { scoreLead, markMultiLocation, hostOf, TIER_ORDER, siteFindings, SCORE_WEIGHTS, TIER_CUTS } from "../js/score.js";
import { buildEmail, callScript, hindsitedLink } from "../js/email.js";
import { composeOutreach, gmailUrl, outlookUrl, proofFromAudit, shotNoteFor } from "../js/email-composer.js";
import { buildSocialMessage, assessSocial, NETWORKS } from "../js/social-message.js";
import { buildMockup, mockupAvailable } from "../js/mockup.js";
import { exportCsv as crmCsv, PRESETS as CSV_PRESETS } from "../js/crm-export.js";
import { OFFERS, SWATCHES, emptyProfile, ownerProfile, profileProblems, effective, offerById } from "../js/profile.js";
import { consentRecord, unsubscribeRecord, CONSENT_HEAD, consentRow, isSuppressed } from "../js/casl.js";
import { assessFor, effectiveMode, policyFor, footerNotices, suggestMode, optOutDeadline, discoveryFor, senderCountry, regionModeOf, MODES, US_TOUCH_CHOICES } from "../js/compliance.js";
import { csv, hexOk, normHex, textOn, contrast } from "../js/util.js";
import { SENDER } from "../js/config.js";
import { STAGES, createPipeline, idbBackend, stageForStatus, statusForStage, dueText } from "../js/pipeline-store.js";
import { pipelineStats, dueList } from "../js/work-stats.js";
import { PROVIDERS as AI, PROVIDER_IDS as AI_IDS, keyStore, maskKey, validKey, draftOpener } from "../js/byok-ai.js";
import { fetchAudit, mergeAudit, renderAudit, waitingForSpeed, previewOf, shotUrlOf, SPEED_POLL_MS } from "../js/hindsited-bridge.js";

const $ = (id) => document.getElementById(id);
const isEmailAddr = (s) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(String(s || "").trim());
const STATUSES = ["New", "Emailed", "Called", "Replied", "Meeting", "Won", "Not interested", "Unsubscribed"];
const store = {
  get(k, d) { try { const v = localStorage.getItem("ll2_" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("ll2_" + k, JSON.stringify(v)); return true; } catch { return false; /* storage blocked or full */ } },
  del(k) { try { localStorage.removeItem("ll2_" + k); } catch { /* ignore */ } },
};
const S = {
  cred: store.get("cred", null), session: null,
  leads: store.get("leads", {}), enrich: store.get("enrich", {}), meta: store.get("meta", {}), ids: store.get("ids", []),
  suppress: store.get("suppress", []), log: store.get("log", []), profile: store.get("profile", null), searches: store.get("searches", []), audit: store.get("audit", {}), slock: store.get("slock", null), auditState: {}, speedPolls: new Set(),
  scores: {}, scan: {}, queue: new Set(), view: "biz", open: null, tab: "overview", busy: false, stop: false, places: [], mail: null,
};

// ---------- safe DOM: scraped data only ever reaches the page through textContent
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "href") { if (/^(https?:|mailto:|tel:)/i.test(v)) e.setAttribute("href", v); }
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
const link = (href, text, extra = {}) => h("a", { href, target: "_blank", rel: "noopener noreferrer", ...extra }, text);
function toast(t) { const el = $("toast"); el.textContent = t; el.classList.remove("hidden"); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add("hidden"), 2800); }
// While a search runs this line is rewritten twice a second: it may grow but never shrink, so nothing below it jumps (reset when the search ends).
const HOURGLASS = '<svg class="hg" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><g class="hgf"><path d="M6 2h12M6 22h12" stroke="#000" stroke-width="2" stroke-linecap="round"/><path d="M7 2v4.5c0 2 2.2 3.6 5 5.5-2.8 1.9-5 3.5-5 5.5V22M17 2v4.5c0 2-2.2 3.6-5 5.5 2.8 1.9 5 3.5 5 5.5V22" fill="none" stroke="#000" stroke-width="1.8" stroke-linejoin="round"/><path class="hgt" d="M8.6 5.5h6.8c-.3 1.6-1.9 2.8-3.4 4.2-1.5-1.4-3.1-2.6-3.4-4.2z" fill="#000"/><path class="hgb" d="M8.4 20.2h7.2c-.4-1.6-2-2.6-3.6-3.6-1.6 1-3.2 2-3.6 3.6z" fill="#000"/></g></svg>';
// Live search status: plain head line, then a light-blue timer chip (flipping hourglass) and a yellow count chip.
// The chips are built once and only their numbers change, so the hourglass animation isn't restarted every tick.
function sayProgress(head, sec, lim, n) {
  const m = $("msg"); if (!S.busy) m.style.minHeight = "";
  if (!m.querySelector(".pr-t")) {
    m.textContent = ""; m.className = "msg";
    const h1 = document.createElement("span"); h1.className = "pr-h";
    const row = document.createElement("span"); row.className = "pr-row";
    const t = document.createElement("span"); t.className = "pr-chip pr-t"; t.innerHTML = HOURGLASS + '<b class="pr-s"></b><span class="pr-l"></span>';
    const f = document.createElement("span"); f.className = "pr-chip pr-f"; f.innerHTML = '<b class="pr-n"></b><span class="pr-w"></span>';
    row.append(t, f); m.append(h1, row);
  }
  m.querySelector(".pr-h").textContent = head;
  m.querySelector(".pr-s").textContent = sec + "s";
  m.querySelector(".pr-l").textContent = lim ? " of " + lim + "s max" : "";
  m.querySelector(".pr-n").textContent = String(n);
  m.querySelector(".pr-w").textContent = " business" + (n === 1 ? "" : "es") + " found";
  if (S.busy) m.style.minHeight = Math.max(parseFloat(m.style.minHeight) || 0, m.offsetHeight) + "px";
}
function say(t, err) { const m = $("msg"); if (!S.busy) m.style.minHeight = ""; m.textContent = t || ""; m.className = "msg" + (err ? " err" : ""); if (S.busy) m.style.minHeight = Math.max(parseFloat(m.style.minHeight) || 0, m.offsetHeight) + "px"; }
function download(name, text, type = "text/csv") {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ---------- persistence
// The browser keeps only about 5 MB. A huge search used to fail to save the businesses while still saving their id list, so after a reload
// "4011 found" showed "0 shown". Now the three are always written together; if they don't fit, the oldest searches' cache goes first,
// then only the first results are kept (tagged leads and your notes always stay), and you are told once.
function persistResults() {
  const put = (ids) => {
    const keep = new Set(ids); for (const id of Object.keys(S.leads)) if (S.meta[id] || S.enrich[id]) keep.add(id);
    const L = {}, E = {}; for (const id of keep) { if (S.leads[id]) L[id] = S.leads[id]; if (S.enrich[id]) E[id] = S.enrich[id]; }
    return store.set("leads", L) && store.set("enrich", E) && store.set("ids", ids);
  };
  if (put(S.ids)) return S.ids.length;
  store.del("sc"); if (put(S.ids)) return S.ids.length;
  for (const n of [1500, 800, 400, 150]) if (S.ids.length > n && put(S.ids.slice(0, n))) return n;
  return 0;
}
const save = () => {
  store.set("meta", S.meta); store.set("suppress", S.suppress); store.set("log", S.log); store.set("audit", S.audit);
  const kept = persistResults();
  if (kept < S.ids.length && S.keptWarned !== S.ids.length) { S.keptWarned = S.ids.length; toast(`Too many results to keep in this browser: ${kept} are saved. Add a city or category to go smaller.`); }
};
const isOwnerRole = () => S.session && S.session.role === "owner";
const profile = () => S.profile || emptyProfile();
const general = () => !offerById(profile().offerId).scan;
const suppressSet = () => new Set(S.suppress.map((x) => String(x).trim().toLowerCase()).filter(Boolean));
function rescore(id) {
  const l = S.leads[id]; if (!l) return null;
  const d = suppressSet(), en = S.enrich[id] || null;
  const host = hostOf((en && (en.finalUrl || en.site)) || l.website || "");
  const emails = [l.email, ...(((en && en.emails) || []).map((e) => e.email))].filter(Boolean).map((x) => x.toLowerCase());
  const set = new Set(d); if (emails.some((e) => d.has(e) || d.has(e.split("@")[1]))) { if (host) set.add(host); set.add(normName(l.name)); }
  S.scores[id] = scoreLead(l, en, { now: new Date(), meta: S.meta[id] || {}, dnc: set, general: general() });
  return S.scores[id];
}
const rescoreAll = () => { for (const id of Object.keys(S.leads)) rescore(id); };

// A town read from the business's own map entry is exact; one worked out from the nearest town is shown as "near".
const cityOf = (l) => (l.city ? (l.cityNear ? "near " : "") + l.city : l.area ? "in the " + l.area + " search" : "");
// ---------- access
const headers = () => ({ "content-type": "application/json", ...(S.cred ? (S.cred.kind === "key" ? { "x-ll-key": S.cred.value } : { "x-ll-code": S.cred.value }) : {}) });
const quotaLeft = () => (isOwnerRole() ? Infinity : S.session && S.session.quota ? Math.max(0, S.session.quota.limit - S.session.quota.used) : 0);
const searchesLeft = () => { const q = S.session && S.session.search; return q && q.limit != null ? Math.max(0, q.limit - q.used) : null; };
function drawScansLeft() {
  const p = $("scansLeft"); if (!S.session) { p.classList.add("hidden"); return; }
  const sl = searchesLeft();
  syncForm(); drawWideNote(); // the free plan's city-only limit shows in the search form
  p.classList.remove("hidden"); const paidQ = S.session.search && S.session.search.monthly;
  p.textContent = isOwnerRole() ? "Owner" : (paidQ ? `${quotaLeft()} scans · ${sl} searches left` : sl != null ? (sl > 0 ? `${sl} free search${sl === 1 ? "" : "es"}` : "Free search used") : `${quotaLeft()} scans left`);
}
// The recap shown after a free account's first email: what the search turned up, in their own numbers.
function giftRecap() {
  const open = openIds().filter((id) => S.leads[id]), nAll = open.length + serverLocked();
  const nE = open.filter((id) => emailsOf(id).length).length, nW = open.filter((id) => S.leads[id].website).length;
  return `Your first email is ready to send. Your search found ${nAll} businesses: ${nE} with a published email and ${nW} with a website to pitch.`;
}
// ---------- plans: shown when a free user runs out of searches or scans
const payUrl = (url, code) => url + (url.includes("?") ? "&" : "?") + "client_reference_id=" + encodeURIComponent(code);
function showUpgrade(reason) {
  const box = $("upgrade"); if (!S.session || isOwnerRole()) return;
  const tier = S.session.tier, usd = S.session.currency ? S.session.currency === "usd" : senderCountry(profile()) === "us";
  const planSet = usd && Object.keys(S.session.plansUSD || {}).length ? S.session.plansUSD : S.session.plans, cur = usd && planSet === S.session.plansUSD ? "USD" : "CAD";
  const plans = Object.entries(planSet || {}).filter(([k]) => tier === "free" || (tier === "starter" && (k === "growth" || k === "pro")) || (tier === "growth" && k === "pro"));
  if (tier === "pro" || (tier === "legacy")) { if (reason === "scans") toast("No scans left this month."); else if (reason === "searches") toast("No searches left at that distance this month."); return; }
  const code = S.cred && S.cred.kind === "code" ? S.cred.value : "";
  const nl = lockedN(), why = reason === "gift" ? giftRecap() : reason === "send" ? "Your email is ready to send." : reason === "widen" ? "Your city is just the start." : reason === "locked" ? `${nl} more businesses are locked.` : reason === "scans" ? (tier === "starter" || tier === "growth" ? "You've used this month's scans." : "You've used your free scans this month.") : tier === "starter" || tier === "growth" ? "You've used this month's searches." : `You've used your free search.`;
  const shownPlans = reason === "gift" ? plans.filter(([k]) => k === "starter") : plans;
  const cards = shownPlans.map(([k, p]) => h("div", { class: "plan" + (k === "pro" ? " pro" : "") }, h("h3", {}, p.label), h("div", { class: "price" }, p.price, h("small", {}, " " + cur)),
    h("ul", {}, h("li", {}, `${p.searches} searches a month`), h("li", {}, p.pools ? `${p.pools.city} city · ${p.pools["10"]} at 10 km · ${p.pools["25"]} at 25 km · ${p.pools["50"]} at 50 km` : "10, 25 and 50 km reach: thousands of leads"), h("li", {}, `${p.scans} site scans a month`), h("li", {}, "Scans tab, email composer and consent log")),
    h("a", { class: "btn primary", href: payUrl(p.url, code) }, `Get ${p.label}`)));
  box.className = "upgrade"; box.replaceChildren(h("h2", {}, why),
    cards.length ? h("p", {}, reason === "gift" ? "Do that again for another city or kind of business. Starter keeps this going every month, and everything you found here stays right where it is." : reason === "send" ? "Pick a plan to copy it and open Gmail or Outlook. Your businesses, scans and this email stay exactly as they are." : reason === "widen" ? "Your free search covers the city itself: hundreds of local businesses. Go 10, 25 or 50 km around and a single search reaches thousands of leads. Pick a plan to widen your reach." : reason === "locked" ? "Pick a plan and this same search opens up in full, right away. Nothing to redo." : "Pick a plan to keep going. Your saved businesses and scans stay exactly as they are.") : h("p", {}, "Paid plans open soon. Email ", link("mailto:" + SENDER.email, SENDER.email), " and we'll set you up."),
    h("div", { class: "plans" }, cards), reason === "gift" ? h("button", { type: "button", class: "chip", onclick: () => showUpgrade("locked") }, "See all plans") : null);
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
async function refreshSession() {
  if (!S.cred) return null;
  try { S.session = await checkSession(S.cred); drawScansLeft(); if (!$("results").classList.contains("hidden")) renderList(); if (S.session.tier !== "free") { $("upgrade").className = "hidden"; unlockServer(); } } catch { /* keep the old session */ }
  return S.session;
}
async function pollPaid() {
  toast("Payment received. Upgrading your plan…");
  for (let i = 0; i < 12; i++) {
    const s = await refreshSession();
    if (s && s.tier && s.tier !== "free") { toast(`You're on ${s.tier === "pro" ? "Pro" : s.tier === "growth" ? "Growth" : "Starter"} now.`); history.replaceState(null, "", "/app/"); return; }
    await new Promise((r) => setTimeout(r, 2500));
  }
  toast("Still processing. Refresh this page in a minute.");
}
// The search itself runs in the browser; the server only keeps count so the free trial can be enforced.
async function searchGate(sc = "city", wide = false) {
  if (!S.session || isOwnerRole()) return true;
  try {
    const r = await fetch("/api/ll-search", { method: "POST", headers: headers(), body: JSON.stringify({ action: "check", sc, wide }) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 402) { if (j.search) S.session.search = j.search; drawScansLeft(); applyFreeGate(); say(j.search && j.search.monthly ? (j.error || "You've used this month's searches for that distance.") : "You've used your free search. Pick a plan below to keep searching.", true); showUpgrade("searches"); return false; }
    if (r.status === 401 || r.status === 403) { say(j.error || "Your access code isn't valid any more.", true); return false; }
  } catch { /* server unreachable: don't block the user over it */ }
  return true;
}
// Tells the server one search finished and returns what the person should be told about their count.
// "Same search" = same place and same query (radius changes don't matter); it's free for 10 minutes.
async function recordSearch(found, fp, sc = "city", wide = false) {
  if (!S.session || isOwnerRole()) return "";
  if (!found) return " Nothing found, so this search wasn't counted.";
  let j = null;
  try {
    const r = await fetch("/api/ll-search", { method: "POST", headers: headers(), body: JSON.stringify({ action: "record", found, fp, sc, wide }) });
    j = await r.json().catch(() => null); if (!r.ok) j = null;
  } catch { j = null; }
  if (j && j.search) S.session.search = j.search; else await refreshSession();
  drawScansLeft(); applyFreeGate(); renderList(); const sl = searchesLeft(); if (lockedN()) showUpgrade("locked"); else if (sl === 0) showUpgrade("searches");
  if (sl == null) return "";
  const bk = S.session.search && S.session.search.by && S.session.search.by[wide ? "50" : sc], bn = wide || sc === "50" ? "50 km" : sc === "city" ? "city" : sc + " km";
  const left = bk ? `${Math.max(0, bk.limit - bk.used)} ${bn} search${bk.limit - bk.used === 1 ? "" : "es"} left this month` : `${sl} search${sl === 1 ? "" : "es"} left`;
  if (!j) return ` ${left}.`;
  return j.repeat ? ` Same search as a few minutes ago, so it's free. ${left}.` : ` This search counted. ${left}.`;
}
// Same place + same typed/picked query = the same search, however wide the radius.
const searchFp = (place, plan, wide, province) => `${wide ? "w" + (place.country === "us" ? "us" : "") + province : place.osmType + place.osmId}|${[...plan.cats].sort().join(",")}|${[...plan.terms].map((t) => t.toLowerCase()).sort().join(",")}|${plan.broad ? "b" : ""}`;
// The search the weekly email would repeat: kept in memory only, sent to the server when the person turns the email on.
function rememberSearch(place, plan, wide, sc, province) { S.lastSearch = { place, plan: { cats: [...plan.cats], terms: [...plan.terms], broad: !!plan.broad, label: plan.label }, wide: !!wide, sc, fp: searchFp(place, plan, wide, province) }; }
async function checkSession(cred) {
  const r = await fetch("/api/ll-session", { method: "POST", headers: { "content-type": "application/json", ...(cred.kind === "key" ? { "x-ll-key": cred.value } : { "x-ll-code": cred.value }) }, body: "{}" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Couldn't check that (${r.status}).`);
  return j;
}
function showGate(msg) { $("btnWork").classList.add("hidden"); closeWork(true); $("main").classList.add("hidden"); $("gate").classList.remove("hidden"); S.session = null; drawScansLeft(); $("gateMsg").textContent = msg || ""; $("gateMsg").className = "msg" + (msg ? " err" : ""); }
// Saved leads, scans, notes, do-not-contact list, consent log and profile belong to one account. Signing in as a
// different account parks the previous account's data (kept, never deleted) and loads the new account's own.
const ACCT_KEYS = ["leads", "enrich", "meta", "ids", "suppress", "log", "profile", "searches", "audit", "slock"];
const ACCT_EMPTY = { leads: {}, enrich: {}, meta: {}, ids: [], suppress: [], log: [], profile: null, searches: [], audit: {}, slock: null };
const acctId = (cred) => { let x = 5381; const t = `${cred.kind}:${cred.value}`; for (let i = 0; i < t.length; i++) x = ((x * 33) ^ t.charCodeAt(i)) >>> 0; return "a" + x.toString(36); };
const hasData = (o) => ACCT_KEYS.some((k) => { const v = o[k]; return v && (Array.isArray(v) ? v.length : Object.keys(v).length); });
function swapAccount(cred, owner, resume) {
  const id = acctId(cred), cur = store.get("owner", null);
  if (cur === id) return;
  if (!cur && resume) { store.set("owner", id); return; } // data saved before accounts were tagged: stays with the account already signed in
  const snap = {}; for (const k of ACCT_KEYS) snap[k] = S[k];
  if (hasData(snap)) store.set("stash_" + (cur || "legacy"), snap);
  let next = store.get("stash_" + id, null);
  if (!next && owner && store.get("stash_legacy", null)) { next = store.get("stash_legacy", null); store.del("stash_legacy"); }
  next = { ...ACCT_EMPTY, ...(next || {}) };
  for (const k of ACCT_KEYS) { S[k] = next[k]; store.set(k, next[k]); }
  store.del("stash_" + id); store.set("owner", id);
  S.scores = {}; S.scan = {}; S.auditState = {}; S.speedPolls = new Set(); S.queue = new Set(); S.open = null; S.view = "biz"; $("results").classList.add("hidden"); drawSaved();
}
async function enter(cred) {
  const resume = cred === S.cred;
  S.session = await checkSession(cred); S.cred = cred; store.set("cred", cred);
  swapAccount(cred, S.session.role === "owner", resume);
  $("gate").classList.add("hidden"); $("main").classList.remove("hidden"); $("btnWork").classList.remove("hidden"); drawScansLeft();
  if (new URLSearchParams(location.search).get("fill") === "tlcc") { // one-tap: load The Lazy Creator Company details into this account's settings (address and the sending-rules confirmation stay yours)
    const q = new URLSearchParams(location.search); q.delete("fill"); history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : ""));
    const cur = S.profile || emptyProfile(), o = ownerProfile();
    S.profile = { ...cur, ...o, address: cur.address || o.address, phone: cur.phone || o.phone, attested: cur.attested, attestedAt: cur.attestedAt };
    store.set("profile", S.profile); S.filled = true;
  }
  if (!S.profile) { S.profile = isOwnerRole() ? ownerProfile() : { ...emptyProfile(), offerId: guessOffer(S.session.sells) }; store.set("profile", S.profile); }
  if (S.filled) { S.filled = false; openSettings(true); toast("Details filled in. Add your address, then save."); }
  $("country").value = senderCountry(profile()); fillRegions(); $("country").dispatchEvent(new Event("change")); // the search starts in the country you send from
  if (new URLSearchParams(location.search).get("from") === "hindsited") { // sent here by the button on a HindSited report: land on the search
    const q = new URLSearchParams(location.search); q.delete("from"); history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : ""));
    toast("Welcome from HindSited. Pick a city and a type of business, then press Find businesses.");
    try { $("where").scrollIntoView({ block: "center" }); } catch {}
  }
  starterSearch(); // first visit on the free plan: the form is already filled in, so it is one tap to the first result
  const had = S.ids.length; S.ids = S.ids.filter((id) => S.leads[id]); // ids whose businesses were never saved can't be shown
  if (S.ids.length < had) { store.set("ids", S.ids); say(`${had - S.ids.length} saved results couldn't be restored (too big for this browser's storage). Search again, with a city or category, for a fresh list.`, true); }
  rescoreAll(); if (S.ids.length) { $("results").classList.remove("hidden"); renderList(); }
  unlockServer();
  pipeSync(); // brings the pipeline up to date with saved statuses, then counts it (and the follow-ups due on the menu button)
  if (new URLSearchParams(location.search).get("paid")) pollPaid();
}

// First visit on the free plan: guess what they sell from the answer they gave when asking for a code, and fill in a starter search
// (their own city when it's in Canada or the U.S., otherwise Toronto). Only runs once per account, and never over something already typed or saved.
function guessOffer(sells) {
  const t = String(sells || "").toLowerCase();
  if (/photo|video|film/.test(t)) return "photo"; if (/book ?keep|account|admin|assist/.test(t)) return "books"; if (/clean|property|landscap|plumb|hvac/.test(t)) return "services";
  if (/market|seo|advert|social|brand/.test(t)) return "marketing"; return "web";
}
function starterSearch() {
  if (!isFreeTier() || S.ids.length || store.get("starter", false) || $("where").value.trim() || $("keyword").value.trim()) return;
  store.set("starter", true);
  const g = S.session.geo, offer = offerById(profile().offerId);
  const country = g ? g.country : "ca", city = g ? g.city : "Toronto", kw = offer.scan ? "restaurants" : "small business";
  $("country").value = country; fillRegions(); $("where").value = city; $("keyword").value = kw;
  $("keyword").dispatchEvent(new Event("input"));
  say(`Your first search is ready: ${kw} in ${city}. Press Find businesses, or change it to your own market first.`);
}
// After the free search: scan the first 3 businesses that have a website, so the report is on screen without them having to find the button. Once per account.
async function autoScanTop(n = 3) {
  if (!isFreeTier() || store.get("autoscan", false)) return;
  const ids = S.ids.filter((id) => S.leads[id] && S.leads[id].website && !S.enrich[id]).sort((a, b) => ((S.scores[b] || {}).total || 0) - ((S.scores[a] || {}).total || 0)).slice(0, Math.min(n, Math.max(0, quotaLeft())));
  if (!ids.length) return; store.set("autoscan", true);
  say(`Scanning the top ${ids.length} websites for you…`); S.autoscanning = true; drawBest();
  let ok = 0; await Promise.all(ids.map((id) => enrichLead(id).then(() => { ok++; }).catch(() => {})));
  S.autoscanning = false; drawBest();
  if (ok) { say(`Scanned ${ok} website${ok === 1 ? "" : "s"}. Tap a business to see what's costing it customers.`); renderList(); }
}
// ---------- search form
function initForm() {
  const ctry = $("country"); Object.values(COUNTRIES).forEach((c) => ctry.append(h("option", { value: c.code }, c.name))); ctry.value = "ca";
  fillRegions(); ctry.addEventListener("change", () => { fillRegions(); ex(); });
  const cat = $("category"); cat.append(h("option", { value: "" }, "Anything (use the box)"));
  for (const g of CATEGORY_GROUPS) { const og = h("optgroup", { label: g }); CATEGORIES.filter((c) => c.group === g).forEach((c) => og.append(h("option", { value: c.id }, c.label))); cat.append(og); }
  const fp = $("fPresence"); PRESENCE_FILTERS.forEach(([v, t]) => fp.append(h("option", { value: v }, t)));
  const fs = $("fStatus"); STATUSES.forEach((s) => fs.append(h("option", { value: s }, s)));
  const ex = () => { syncForm(); const i = inputs(), p = resolve({ text: i.text, catId: i.catId }); $("explain").textContent = "Searching: " + p.label; drawWideNote(); };
  for (const id of ["keyword", "where"]) $(id).addEventListener("input", ex); for (const id of ["category", "province", "scope"]) $(id).addEventListener("change", ex); ex();
  $("btnSave").addEventListener("click", saveSearch); drawSaved();
  $("vBiz").addEventListener("click", () => { S.view = "biz"; renderList(); }); $("vScans").addEventListener("click", () => { S.view = "scans"; renderList(); }); $("vPipe").addEventListener("click", () => { S.view = "pipe"; renderList(); });
  $("searchForm").addEventListener("submit", (e) => { e.preventDefault(); runSearch(0); });
  for (const id of ["fTier", "fStatus", "fPresence", "fEmail", "fHide"]) $(id).addEventListener("change", renderList);
}
// The province / state list follows the chosen country.
function fillRegions(keep = "") {
  const c = countryOf($("country").value), prov = $("province");
  prov.replaceChildren(h("option", { value: "" }, c.anywhere), ...c.regions.map(([code, n]) => h("option", { value: code }, n)));
  prov.value = c.regions.some(([code]) => code === keep) ? keep : ""; $("provLabel").textContent = c.regionWord === "state" ? "State" : "Province";
}
// ---------- which form fields count
// A typed city decides the place (the province is only filled in from it). No city: the province, or all of Canada, is the place and the
// radius doesn't apply. Typed words decide what to look for (the business type list is ignored); with nothing typed, the list decides.
function inputs() {
  const where = $("where").value.trim(), text = $("keyword").value.trim();
  return { country: $("country").value || "ca", where, province: where ? "" : $("province").value, wide: !where, sc: where ? $("scope").value : "city", text, catId: text ? "" : $("category").value };
}
// Free plan: the one free search covers the city only. The wider distances stay in the list, locked, so people can see what a plan adds.
function applyFreeGate() {
  const sel = $("scope"), free = isFreeTier(), by = !free && S.session && !isOwnerRole() && S.session.search && S.session.search.monthly ? S.session.search.by : null;
  for (const o of sel.options) {
    if (!o.dataset.label) o.dataset.label = o.textContent;
    if (o.value === "city") { o.textContent = by ? `${o.dataset.label} (${by.city.limit - by.city.used} left)` : o.dataset.label; o.disabled = !!by && by.city.used >= by.city.limit; continue; }
    const b = by && by[o.value], none = !!b && b.used >= b.limit;
    o.disabled = free || none;
    o.textContent = free ? "🔒 " + o.dataset.label + " (plan)" : b ? `${o.dataset.label} (${b.limit - b.used} left)` : o.dataset.label;
  }
  if (free && sel.value !== "city") sel.value = "city";
}
function syncForm() {
  applyFreeGate();
  const where = $("where").value.trim(), text = $("keyword").value.trim();
  $("province").disabled = !!where; $("scope").disabled = !where; $("category").disabled = !!text;
  const parts = [];
  const rw = countryOf($("country").value).regionWord;
  if (isFreeTier()) parts.push(where ? "Your free search covers this city: hundreds of local businesses. 10, 25 and 50 km around reach thousands, and open up with a plan." : "Type a city to use your free search. It covers one city: hundreds of local businesses. 10, 25 and 50 km around reach thousands, with a plan.");
  else if (where) parts.push(`The ${rw} comes from the place you typed, so it doesn't change the search.`);
  else parts.push(`No city typed, so the distance doesn't apply: this searches the whole ${$("province").value ? rw : "country"}.`);
  if (text) parts.push("You typed what to look for, so the business type list is ignored.");
  $("formHint").textContent = parts.join(" ");
}
// ---------- saved searches (kept only in this browser, per account)
const searchName = (q) => `${q.keyword || (q.category && categoryById(q.category) ? categoryById(q.category).label : "All businesses")} · ${q.where || (q.province ? regionName(q.province, q.country) : countryOf(q.country).anywhere.replace("Anywhere in ", "All of "))}${q.country === "us" ? " (US)" : ""}${q.where && q.scope !== "city" ? " +" + q.scope + " km" : ""}`;
function saveSearch() {
  const i = inputs(), q = { country: i.country, where: i.where, province: i.province, scope: i.sc, keyword: i.text, category: i.catId };
  const key = JSON.stringify(q), list = S.searches.filter((x) => JSON.stringify({ country: x.country || "ca", where: x.where, province: x.province, scope: x.scope, keyword: x.keyword, category: x.category }) !== key);
  S.searches = [{ id: "s" + Date.now().toString(36), ...q, name: searchName(q) }, ...list].slice(0, 30); store.set("searches", S.searches); drawSaved(); toast("Search saved in this browser.");
}
function drawSaved() {
  const box = $("savedBox"), list = $("savedList"); if (!box) return;
  box.classList.toggle("hidden", !S.searches.length); $("savedSum").textContent = `Saved searches (${S.searches.length})`;
  list.replaceChildren(...S.searches.map((q) => h("span", { class: "saved" },
    h("button", { type: "button", class: "chip", onclick: () => loadSearch(q) }, q.name),
    h("button", { type: "button", class: "chip x", "aria-label": "Delete saved search " + q.name, onclick: () => { S.searches = S.searches.filter((x) => x.id !== q.id); store.set("searches", S.searches); drawSaved(); } }, "×"))));
}
function loadSearch(q) {
  $("country").value = q.country || "ca"; fillRegions(q.province); $("where").value = q.where || ""; $("scope").value = q.scope || "city"; $("keyword").value = q.keyword || ""; $("category").value = q.category || "";
  $("keyword").dispatchEvent(new Event("input")); $("btnSearch").focus();
}
// Every search stops by itself: a city or 10 km around takes up to 45 s, 25 or 50 km up to 75 s, a province or Canada up to 90 s.
const limitSec = (wide, sc) => (wide ? 90 : sc === "city" || +sc <= 10 ? 45 : 75);
function drawWideNote() {
  const n = $("wideNote"), { wide, province: pv, country } = inputs(), cn = countryOf(country);
  if (!wide) { n.classList.add("hidden"); return; }
  if (isFreeTier()) { n.textContent = "Type a city: your free search covers one city. A whole province or country opens up with a plan."; n.classList.remove("hidden"); return; }
  n.textContent = `No city typed, so this searches ${pv ? regionName(pv, country) : cn.wide.label}. The free map servers can't finish a whole ${pv ? "province" : "country"}: you'll get a partial list, and the search stops by itself after ${limitSec(true)} seconds. Add a city or pick a category for a fuller list.`;
  n.classList.remove("hidden");
}
// No city typed: search the chosen province, or all of Canada. Every field is optional.
async function widePlace(province, country = "ca") {
  if (!province) return countryOf(country).wide;
  const found = (await geocode(regionName(province, country), "", fetch, country)).find((p) => p.area) || null;
  if (!found) throw new Error(`Couldn't load that ${countryOf(country).regionWord}'s map outline. Try again, or type a city.`);
  return { ...found, label: regionName(province, country), country };
}
// After a search in another country: say which law now applies, and offer to switch the account's rules when that would change them.
function drawModeNote(place) {
  const n = $("modeNote"), s = suggestMode(place, profile());
  if (!s) { n.classList.add("hidden"); return; }
  n.replaceChildren(s.text + " ", s.to ? h("button", { type: "button", class: "sm", onclick: () => { S.profile = { ...profile(), regionMode: s.to }; store.set("profile", S.profile); rescoreAll(); renderList(); n.classList.add("hidden"); toast("Switched to U.S. (CAN-SPAM) rules."); } }, "Switch to U.S. rules") : null);
  n.classList.remove("hidden");
}
async function runSearch(placeIdx = 0) {
  if (S.busy) return;
  syncForm(); const { country, where, province, wide, sc, text, catId } = inputs();
  if (!(await searchGate(sc, wide))) return;
  const plan = resolve({ text, catId });
  if (isFreeTier() && (wide || sc !== "city")) { say(wide ? "Type a city: your free search covers one city. A whole province or country needs a plan." : "Your free search covers the city only. 10, 25 and 50 km around need a plan.", true); showUpgrade("widen"); return; }
  if (isFreeTier()) return runServerSearch({ placeIdx, country, where, province, wide, sc, plan });
  const scope = sc === "city" ? { mode: "area" } : { mode: "around", radiusKm: +sc };
  S.busy = true; $("btnSearch").disabled = true; $("placePick").classList.add("hidden"); $("nudge").classList.add("hidden");
  try {
    say("Finding the place…");
    if (wide) S.places = [await widePlace(province, country)];
    else if (placeIdx === 0 || !S.places.length) S.places = await geocode(where, "", fetch, country);
    const place = S.places[placeIdx]; rememberSearch(place, plan, wide, sc, province);
    if (!wide && place.province && [...$("province").options].some((o) => o.value === place.province)) $("province").value = place.province; // associated, not a filter
    // Last good result for this exact search: shown at once, so a slow or down map server never leaves a blank page
    const ck = searchFp(S.places[0] || place, plan, wide, province) + "|" + sc, cacheAll = store.get("sc", {}) || {};
    const oldIds = ((cacheAll[ck] && cacheAll[ck].ids) || []).filter((id) => S.leads[id]); let keepOld = oldIds.length > 0;
    if (oldIds.length) { S.ids = oldIds.slice(); $("results").classList.remove("hidden"); renderList(); }
    const t0 = Date.now(); let found = 0;
    const tick = () => sayProgress(`Searching ${place.label} for ${plan.label.toLowerCase()}…`, Math.round((Date.now() - t0) / 1000), limitSec(wide, sc), found);
    tick(); const timer = setInterval(tick, 500);
    const stopCtl = new AbortController(); const cityFallback = !wide && scope.mode === "area"; let towns = [];
    const townsP = cityFallback ? Promise.resolve([]) : fetchTowns({ place, scope, wide }, { signal: stopCtl.signal, rich: true }).then((t) => { towns = t; return t; }).catch(() => []);
    // (the town is always re-worked out each search, so an old wrong one can't stick)
    const apply = (els) => {
      const ls = markMultiLocation(parseElements(els, { cats: plan.cats, place, towns, cityFallback })), fresh = [];
      for (const l of ls) { const old = S.leads[l.id]; S.leads[l.id] = old ? { ...l, ...Object.fromEntries(Object.entries(old).filter(([, v]) => v)), multi: l.multi, city: l.city, cityNear: l.cityNear } : l; fresh.push(l.id); }
      if (keepOld) for (const id of oldIds) if (!fresh.includes(id)) fresh.push(id);
      S.ids = fresh; rescoreAll(); $("results").classList.remove("hidden"); renderList(); return ls;
    };
    const stopBtn = $("btnShow"); stopBtn.classList.remove("hidden"); let byUser = false; stopBtn.onclick = () => { byUser = true; stopCtl.abort(); };
    let res, lastDraw = 0, backup = false, seeds = [];
    if (wide && !cityFallback) { await Promise.race([townsP, new Promise((r) => setTimeout(r, 7000))]); seeds = bigTowns(towns, 12); }
    try {
      try { res = await overpassTiled({ place, plan, scope }, { signal: stopCtl.signal, deadlineMs: limitSec(wide, sc) * 1000, ...(wide ? { cellKm: 1e6, maxDepth: 9, seeds } : {}), onProgress: (e) => {
        found = parseElements(e, { cats: plan.cats, place, cityFallback }).length; tick();
        if (Date.now() - lastDraw > 1200) { lastDraw = Date.now(); apply(e); } // show businesses as they land
      } }); } catch (err) { if (byUser) throw err; res = { elements: [], partial: true, failed: 1 }; }
      // Map servers down or empty: fall back to the second source so the search is never blank
      if (!res.elements.length && !byUser) {
        backup = true; say(`The main map servers are busy, so I'm using the backup source for ${place.label}…`);
        const fb = await nominatimFallback({ place, plan, scope }, { signal: stopCtl.signal, onProgress: (e) => { found = parseElements(e, { cats: plan.cats, place, cityFallback }).length; tick(); if (Date.now() - lastDraw > 1200) { lastDraw = Date.now(); apply(e); } } });
        res = { elements: fb.elements, partial: fb.partial, failed: fb.failed };
      }
    } finally { clearInterval(timer); stopBtn.classList.add("hidden"); }
    if (!cityFallback) await Promise.race([townsP, new Promise((r) => setTimeout(r, 6000))]); // towns arrive before the final list is drawn
    keepOld = oldIds.length > 0 && (res.partial || backup || !res.elements.length);
    const leads = apply(res.elements); save();
    if (S.ids.length && (keepOld || leads.length)) { // remember this result (keep the 20 most recent searches)
      const c = store.get("sc", {}) || {}; c[ck] = { ids: S.ids.slice(0, 3000), at: Date.now() };
      const keys = Object.keys(c).sort((a, b) => c[b].at - c[a].at); for (const k of keys.slice(20)) delete c[k]; store.set("sc", c);
    }
    const msg = (!leads.length && keepOld) ? `The map servers are not answering right now, so these are your ${oldIds.length} saved results from your last search here. Try again in a few minutes for a fresh list.` : (leads.length ? `${leads.length} businesses found${sc === "city" ? " in" : " around"} ${place.label}.${res.partial ? (byUser ? " You stopped the search, so this is what loaded." : wide ? ` Partial list: a whole ${province ? countryOf(country).regionWord : "country"} is too big for the free map servers to finish, so it stopped at the time limit. Add a city or pick a category to go deeper.` : ` It stopped at the ${limitSec(wide, sc)} second limit, so this is what loaded. Search again for more.`) : res.failed ? " Some map servers were slow, so search again for more." : ""}` : res.partial ? "The map servers were too slow this time. Wait a minute and search again." : "Nothing is mapped there for that search.");
    if (wide) $("nudge").classList.add("hidden"); else drawNudge(leads.length, plan, sc);
    drawModeNote(place);
    say((backup && leads.length ? "The main map servers were busy, so this list comes from the backup source and may be shorter than usual. Search again in a few minutes for a fuller list. " : "") + msg + (await recordSearch(leads.length, searchFp(S.places[0] || place, plan, wide, province), sc, wide)));
    if (S.places.length > 1) {
      const box = $("placePick");
      box.replaceChildren(h("div", { class: "fine" }, "Not the right place? Try:"), h("div", { class: "place" }, S.places.slice(0, 6).map((p, i) => h("button", { type: "button", class: "chip" + (i === placeIdx ? " primary" : ""), onclick: () => { S.busy = false; runSearch(i); } }, p.label))));
      box.classList.remove("hidden");
    }
  } catch (e) { say(String((e && e.message) || e), true); }
  finally { S.busy = false; $("btnSearch").disabled = false; $("msg").style.minHeight = ""; }
}
// Free plan: the server runs the search and only sends the share a free account may see. The rest is held there until a plan is bought.
async function runServerSearch({ placeIdx, country, where, province, wide, sc, plan }) {
  S.busy = true; $("btnSearch").disabled = true; $("placePick").classList.add("hidden"); $("nudge").classList.add("hidden");
  try {
    say("Finding the place…");
    if (wide) S.places = [await widePlace(province, country)];
    else if (placeIdx === 0 || !S.places.length) S.places = await geocode(where, "", fetch, country);
    const place = S.places[placeIdx]; rememberSearch(place, plan, wide, sc, province);
    if (!wide && place.province && [...$("province").options].some((o) => o.value === place.province)) $("province").value = place.province;
    const fp = searchFp(S.places[0] || place, plan, wide, province);
    await fetch("/.netlify/functions/ll-search-run-background", { method: "POST", headers: headers(), body: JSON.stringify({ place, plan: { cats: [...plan.cats], terms: [...plan.terms], broad: !!plan.broad, label: plan.label }, wide, sc, fp }) }).catch(() => {});
    const t0 = Date.now(); let j = null;
    while (Date.now() - t0 < (limitSec(wide, sc) + 60) * 1000) {
      await new Promise((r) => setTimeout(r, 1500));
      const r = await fetch("/api/ll-search-status", { method: "POST", headers: headers(), body: JSON.stringify({ action: "get" }) }).catch(() => null);
      j = r && r.ok ? await r.json().catch(() => null) : null; if (!j) continue;
      if (j.status === "running") sayProgress(`Searching ${place.label} for ${plan.label.toLowerCase()}…`, Math.round((Date.now() - t0) / 1000), 0, j.found || 0);
      else if (j.status === "none") { if (Date.now() - t0 > 20000) break; }
      else break;
    }
    if (!j || j.status === "none" || j.status === "running") { say("The search is taking too long. Nothing was counted. Try again in a minute.", true); return; }
    if (j.status === "denied") { say("You've used your free search. Pick a plan below to keep searching.", true); await refreshSession(); showUpgrade("searches"); return; }
    if (j.status === "gated") { say(j.error || "Your free search covers the city only. Nothing was counted.", true); showUpgrade("widen"); return; }
    if (j.status === "error") { say(j.error || "The search didn't finish. Nothing was counted.", true); return; }
    for (const l of j.leads) { const old = S.leads[l.id]; S.leads[l.id] = old ? { ...l, ...Object.fromEntries(Object.entries(old).filter(([, v]) => v)) } : l; }
    S.ids = j.leads.map((l) => l.id); S.slock = { n: j.locked || 0, srv: true }; store.set("slock", S.slock);
    rescoreAll(); $("results").classList.remove("hidden"); save(); await refreshSession(); renderList(); drawModeNote(place);
    say(j.total ? `${j.total} businesses found in ${place.label}. That's your free city search.${j.partial ? " Partial list: the map servers were slow." : ""}` : `Nothing found around ${place.label}, so this search wasn't counted.`);
    if (!j.total) drawNudge(0, plan, sc); else { autoScanTop(3).catch(() => {}); }
  } catch (e) { say(String((e && e.message) || e), true); }
  finally { S.busy = false; $("btnSearch").disabled = false; $("msg").style.minHeight = ""; }
}
// Once the account is on a paid plan, the server hands over the businesses it was holding back.
async function unlockServer() {
  if (S.unlocking || !S.slock || !S.slock.n || isFreeTier()) return; S.unlocking = true;
  try {
    const r = await fetch("/api/ll-search-status", { method: "POST", headers: headers(), body: JSON.stringify({ action: "unlock" }) }); if (!r.ok) return;
    const j = await r.json(); if (!j || j.status !== "done") return;
    for (const l of j.leads) { const old = S.leads[l.id]; S.leads[l.id] = old ? { ...l, ...Object.fromEntries(Object.entries(old).filter(([, v]) => v)) } : l; }
    S.ids = [...S.ids, ...j.leads.map((l) => l.id).filter((id) => !S.ids.includes(id))]; S.slock = null; store.set("slock", null);
    rescoreAll(); save(); renderList(); toast(`Unlocked: all ${j.leads.length} businesses from your search.`);
  } catch { /* try again on the next refresh */ } finally { S.unlocking = false; }
}
function drawNudge(n, plan, sc) {
  const box = $("nudge"); if (n >= 25) { box.classList.add("hidden"); return; }
  const chips = [];
  if (isFreeTier()) { /* the free search is the city only, so no widening chips */ }
  else if (sc === "city") chips.push(h("button", { type: "button", class: "chip", onclick: () => { $("scope").value = "25"; runSearch(0); } }, "Widen to 25 km around"));
  else if (sc !== "50") chips.push(h("button", { type: "button", class: "chip", onclick: () => { $("scope").value = "50"; runSearch(0); } }, "Widen to 50 km around"));
  if (!plan.broad) chips.push(h("button", { type: "button", class: "chip", onclick: () => { $("category").value = ""; $("keyword").value = "small business"; $("keyword").dispatchEvent(new Event("input")); runSearch(0); } }, "Show all kinds of businesses"));
  for (const id of related(plan.cats).slice(0, 3)) chips.push(h("button", { type: "button", class: "chip", onclick: () => { $("category").value = id; $("keyword").value = ""; $("keyword").dispatchEvent(new Event("input")); runSearch(0); } }, categoryById(id).label));
  box.className = "nudge"; box.replaceChildren(h("div", {}, n ? `Only ${n} found. Try:` : "Nothing found. Try:"), h("div", { class: "chips" }, chips));
}

// ---------- list
const emailsOf = (id) => { const l = S.leads[id], en = S.enrich[id]; return [...new Set([...(((en && en.emails) || []).map((e) => e.email)), l.email].filter(Boolean))]; };
const phoneOf = (id) => { const l = S.leads[id], en = S.enrich[id]; return l.phone || (en && en.phones && en.phones[0] && en.phones[0].phone) || ""; };
// ---------- free plan: one free search, the city only, shown in full. (Businesses a server-held older search still has locked stay locked until a plan is bought.)
const isFreeTier = () => !!S.session && !isOwnerRole() && S.session.tier === "free";
// One finished email is free: a free account can copy it and open Gmail or Outlook for ONE business. Every other email stays behind a plan.
const giftFor = () => store.get("gift", "");
const giftOk = (id) => !giftFor() || giftFor() === id;
const useGift = (id) => { if (!isFreeTier() || giftFor()) return; store.set("gift", id); drawBest(); showUpgrade("gift"); };
const serverLocked = () => (isFreeTier() && S.slock && S.slock.srv ? S.slock.n || 0 : 0); // businesses the server is holding back
const lockedN = () => serverLocked();
const openIds = () => S.ids;
function visibleIds() {
  const ti = $("fTier").value, st = $("fStatus").value, pf = $("fPresence").value, em = $("fEmail").checked, hide = $("fHide").checked;
  const rank = { hot: ["hot"], warm: ["hot", "warm"], cool: ["hot", "warm", "cool"] };
  return S.ids.filter((id) => S.leads[id] && S.scores[id]).filter((id) => {
    const s = S.scores[id], m = S.meta[id] || {};
    if (ti && !rank[ti].includes(s.tier)) return false;
    if (st && (m.status || "New") !== st) return false;
    if (em && !emailsOf(id).length) return false;
    if (pf && !matchesPresence(presenceOf(S.leads[id], S.enrich[id]), pf)) return false;
    if (hide && s.tier === "skip") return false;
    return true;
  }).sort((a, b) => TIER_ORDER[S.scores[a].tier] - TIER_ORDER[S.scores[b].tier] || S.scores[b].total - S.scores[a].total);
}
function scanIds() {
  const known = new Set([...Object.keys(S.enrich), ...Object.keys(S.scan), ...S.queue].filter((id) => S.leads[id]));
  const rank = (id) => (S.scan[id] === "loading" ? 0 : S.queue.has(id) ? 1 : S.scan[id] && S.scan[id].error ? 2 : 3);
  return [...known].sort((a, b) => rank(a) - rank(b) || ((S.enrich[b] && S.enrich[b].scannedAt) || 0) - ((S.enrich[a] && S.enrich[a].scannedAt) || 0) || S.leads[a].name.localeCompare(S.leads[b].name));
}
function drawViews() {
  const n = scanIds().length, scanned = Object.keys(S.enrich).filter((id) => S.leads[id]).length, left = S.session ? (isOwnerRole() ? "unlimited" : quotaLeft()) : 0;
  $("vBiz").setAttribute("aria-selected", S.view === "biz"); $("vScans").setAttribute("aria-selected", S.view === "scans"); $("vPipe").setAttribute("aria-selected", S.view === "pipe");
  $("nBiz").textContent = S.ids.length; $("nScans").textContent = n; $("nPipe").textContent = pipeN || "";
  const sl = searchesLeft(); $("scanStat").textContent = `${S.ids.length} found · ${scanned} scanned · ${left} scans left` + (sl != null ? ` · ${sl} search${sl === 1 ? "" : "es"} left` : "");
  $("list").classList.toggle("hidden", S.view !== "biz"); $("scanList").classList.toggle("hidden", S.view !== "scans"); $("pipeList").classList.toggle("hidden", S.view !== "pipe"); $("fDetails").classList.toggle("hidden", S.view !== "biz");
}
const ago = (t) => { if (!t) return ""; const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; };
function renderScans() {
  const box = $("scanList"), ids = scanIds(); box.replaceChildren();
  if (!ids.length) { box.append(h("p", { class: "fine" }, "No scans yet. Open a business and press Scan now, or use Scan sites to scan the top ones. Every scan will be listed here with what it found.")); return; }
  for (const id of ids) {
    const l = S.leads[id], s = S.scores[id], en = S.enrich[id], st = S.scan[id], ems = emailsOf(id), ph = phoneOf(id);
    const state = st === "loading" ? ["Scanning…", "st"] : S.queue.has(id) ? ["Queued", "st"] : st && st.error ? ["Failed", "bad"] : en && en.status && en.status !== "ok" ? ["Couldn't read site", "bad"] : ["Scanned", "ok"];
    const body = [];
    if (st && st.error) body.push(h("div", { class: "stat-line err" }, h("span", {}, st.error), h("button", { type: "button", class: "sm", onclick: () => enrichLead(id, true).then(() => renderList()).catch(() => renderList()) }, "Retry")));
    else if (en) {
      const soc = Object.assign({}, en.socials); if (l.facebook && !soc.facebook) soc.facebook = l.facebook; if (l.instagram && !soc.instagram) soc.instagram = l.instagram;
      const f = en.signals ? siteFindings(en.signals, { host: hostOf(en.finalUrl || l.website), now: new Date() }) : null;
      body.push(kv([
        ["Email", ems.length ? ems.map((e) => h("div", {}, link("mailto:" + e, e))) : "None found"],
        ["Phone", ph ? h("div", {}, link("tel:" + ph.replace(/[^\d+]/g, ""), ph)) : "None found"],
        ["Social", Object.keys(soc).length ? Object.entries(soc).map(([k, v]) => h("span", {}, link(v, k), " ")) : "None found"],
        ["People", (en.people || []).length ? en.people.map((p) => h("div", {}, p.name, p.role ? ` (${p.role})` : "")) : "No names published"],
        f ? ["Report", h("div", {}, h("b", {}, `${f.issues.length} issue${f.issues.length === 1 ? "" : "s"}`), ` holding it back · ${f.good.length} working well`, f.issues.slice(0, 3).map((i) => h("div", { class: "find bad" }, i.short)))] : null,
      ]));
    }
    box.append(h("div", { class: "scan" },
      h("div", { class: "scan-h" }, s ? h("span", { class: "badge " + s.tier }, s.total) : null,
        h("div", {}, h("div", { class: "nm" }, l.name), h("div", { class: "sb" }, [l.catLabel, cityOf(l)].filter(Boolean).join(" · "), l.website ? [" · ", link(l.website, hostOf(l.website) || l.website)] : null)),
        h("div", { class: "scan-s" }, h("span", { class: "ic " + state[1] }, state[0]), en && en.scannedAt ? h("div", { class: "fine" }, ago(en.scannedAt)) : null)),
      ...body, h("div", { class: "actions" }, h("button", { type: "button", class: "sm primary", onclick: () => openCard(id) }, "Open full card"))));
  }
}
// Tally of everything in this search (not just what the filters show). Tap a group to filter to it.
function drawTally() {
  const box = $("tally"), all = openIds().filter((id) => S.leads[id]).map((id) => presenceOf(S.leads[id], S.enrich[id])), t = tally(all), cur = $("fPresence").value;
  box.replaceChildren(); if (!all.length) return;
  const emOn = $("fEmail").checked, nEmail = openIds().filter((id) => S.leads[id] && emailsOf(id).length).length, nUnscanned = openIds().filter((id) => S.leads[id] && S.leads[id].website && !S.enrich[id]).length;
  const chip = (label, n, val) => h("button", { type: "button", class: "tchip" + (cur === val ? " on" : ""), "aria-pressed": String(cur === val), onclick: () => { $("fPresence").value = cur === val ? "" : val; renderList(); } }, label + " ", h("b", {}, n));
  box.append(chip("No website", t.nosite, "nosite"), chip("Social only", t.social, "social"), chip("Nothing online", t.none, "none"), chip("Has website", t.site, "site"),
    h("button", { type: "button", class: "tchip" + (emOn ? " on" : ""), "aria-pressed": String(emOn), onclick: () => { $("fEmail").checked = !emOn; renderList(); } }, "Email found ", h("b", {}, nEmail)),
    nUnscanned ? h("div", { class: "fine tdet" }, `${nEmail} with an email so far. ${nUnscanned} ${nUnscanned === 1 ? "business with a website hasn't" : "businesses with websites haven't"} been scanned yet, so their email and phone aren't known yet. Tap "Scan sites" to find out.`) : null,
    h("div", { class: "fine tdet" }, `Facebook pages ${t.anyFb} · Instagram ${t.anyIg} · still to find ${t.find} · no website but social: Facebook only ${t.fbOnly}, Instagram only ${t.igOnly}, both ${t.both}`));
}
// "Your 3 best leads to email first": the best-scoring businesses with a published email, for a free account that hasn't sent its free email yet.
function drawBest() {
  const box = $("best"); if (!box) return;
  const show = isFreeTier() && !giftFor() && S.ids.length;
  if (!show) { box.className = "hidden"; box.replaceChildren(); return; }
  const top = openIds().filter((id) => S.leads[id] && emailsOf(id).length).sort((a, b) => ((S.scores[b] || {}).total || 0) - ((S.scores[a] || {}).total || 0)).slice(0, 3);
  if (!top.length) { if (!S.autoscanning) { box.className = "hidden"; box.replaceChildren(); return; } box.className = "best"; box.replaceChildren(h("h2", {}, "Your best leads to email first"), h("p", { class: "fine" }, "Finding the emails for your top businesses…")); return; }
  box.className = "best";
  box.replaceChildren(h("h2", {}, `Your ${top.length === 1 ? "best lead" : top.length + " best leads"} to email first`), h("p", { class: "fine" }, "Each has a published email and the email is already written. Your first one is free to send."),
    ...top.map((id) => { const l = S.leads[id], sc = S.scores[id] || {};
      return h("div", { class: "bestrow" }, h("span", { class: "badge " + (sc.tier || "") }, sc.total ?? ""),
        h("span", { class: "bt" }, h("b", {}, l.name), h("small", {}, [l.catLabel, cityOf(l)].filter(Boolean).join(" · ")), h("small", {}, (sc.flags && sc.flags[0]) || sc.trackLabel || "")),
        h("button", { type: "button", class: "primary", onclick: () => openMail(id) }, "Write email")); }));
}
function renderList() {
  drawViews(); if (S.view === "scans") renderScans(); if (S.view === "pipe") renderPipeline();
  const ids = visibleIds(), box = $("list"); box.replaceChildren();
  const nLocked = lockedN(), nAll = S.ids.length + serverLocked(); $("count").textContent = nLocked ? `${ids.length} shown · ${nLocked} locked of ${nAll}` : `${ids.length} shown of ${S.ids.length}`; drawTally(); drawBest();
  if (nLocked) box.append(h("div", { class: "nudge locked" }, h("div", {}, h("b", {}, `Free preview: ${nAll - nLocked} of ${nAll} businesses`), ` (the best-scoring ones). ${nLocked} more are locked.`),
    h("div", { class: "chips" }, h("button", { type: "button", class: "chip primary", onclick: () => showUpgrade("locked") }, `Unlock all ${nAll}`))));
  for (const id of ids) {
    const l = S.leads[id], s = S.scores[id], m = S.meta[id] || {}, en = S.enrich[id], ems = emailsOf(id), ph = phoneOf(id);
    const soc = l.facebook || l.instagram || (en && en.socials && Object.keys(en.socials).length);
        box.append(h("button", { type: "button", class: "lead", onclick: () => openCard(id), "aria-label": `${l.name}, score ${s.total}, ${s.tier}` },
      h("span", { class: "badge " + s.tier }, s.total),
      h("span", {}, h("span", { class: "nm" }, l.name), h("span", { class: "sb" }, [l.catLabel, cityOf(l)].filter(Boolean).join(" · ")),
        h("span", { class: "why" }, s.flags[0] || s.trackLabel),
        hsPreview(id),
        h("span", { class: "icons" }, ems.length ? h("span", { class: "ic" }, "email") : null, ph ? h("span", { class: "ic" }, "phone") : null, l.website || soc ? h("span", { class: "ic" }, "web") : null,
          S.queue.has(id) ? h("span", { class: "ic st" }, "queued") : S.scan[id] === "loading" ? h("span", { class: "ic st" }, "scanning…") : S.scan[id] && S.scan[id].error ? h("span", { class: "ic st" }, "scan failed") : l.website && !en ? h("span", { class: "ic st" }, "not scanned") : null,
          m.status && m.status !== "New" ? h("span", { class: "ic st" }, m.status) : null,
          m.social && m.social.facebook ? h("span", { class: "ic st" }, "Facebook sent") : null, m.social && m.social.instagram ? h("span", { class: "ic st" }, "Instagram sent") : null))));
  }
  if (!ids.length) box.append(openIds().length ? h("div", { class: "nudge" }, h("div", {}, `All ${openIds().length} results are hidden by your filters.`), h("div", { class: "chips" }, h("button", { type: "button", class: "chip primary", onclick: resetFilters }, "Show all results"))) : h("p", { class: "fine" }, "Nothing matches these filters."));
}
// the HindSited check, as a short piece of every business that has one
function hsPreview(id) { const v = previewOf(S.audit[id]); return v ? h("span", { class: "hs-prev " + v.tone }, h("b", {}, "HindSited"), h("span", {}, v.text)) : null; }
function resetFilters() { $("fTier").value = ""; $("fStatus").value = ""; $("fPresence").value = ""; $("fEmail").checked = false; $("fHide").checked = false; renderList(); }

// ---------- scanning
async function enrichLead(id, force) {
  const l = S.leads[id]; if (!l || !l.website) return null;
  if (S.enrich[id] && !force) return S.enrich[id];
  if (quotaLeft() <= 0) { S.scan[id] = { error: "No scans left this month." }; showUpgrade("scans"); throw new Error("quota"); }
  S.scan[id] = "loading"; if (S.open === id) drawSheet(); renderList();
  let r, j;
  try { r = await fetch("/api/ll-enrich", { method: "POST", headers: headers(), body: JSON.stringify({ url: l.website, discovery: discoveryFor(effectiveMode({ profile: profile(), lead: l }).mode) }) }); j = await r.json().catch(() => ({})); }
  catch { S.scan[id] = { error: "Couldn't reach the server. Check your connection." }; throw new Error("net"); }
  if (!r.ok) {
    const msg = r.status === 401 || r.status === 403 ? "Your code isn't valid any more. Open Settings to re-enter it." : r.status === 429 ? (j.error || "No scans left this month.") : r.status === 503 ? "The server isn't set up yet (missing key)." : (j.error || `Scan failed (${r.status}).`);
    S.scan[id] = { error: msg }; if (r.status === 401 || r.status === 403) throw new Error("auth"); if (r.status === 429) showUpgrade("scans"); throw new Error(r.status === 429 ? "quota" : "fail");
  }
  if (j.quota && S.session) { S.session.quota = j.quota; drawScansLeft(); }
  delete S.scan[id]; j.scannedAt = Date.now(); S.enrich[id] = j; save(); rescore(id);
  if (j.status === "ok" && j.kind === "site") auditLead(id).catch(() => {}); // the HindSited proof comes with every scan (no extra scan used)
  return j;
}
// ---------- HindSited proof (mini-audit). Free for a site already scanned in the last 30 days; otherwise it uses one scan.
async function auditLead(id, force, quiet) {
  const l = S.leads[id]; if (!l || !l.website || S.auditState[id] === "loading" || (quiet && S.auditQuiet && S.auditQuiet.has(id))) return null;
  if (S.audit[id] && !force && !waitingForSpeed(S.audit[id])) return S.audit[id];
  const acct = store.get("owner", null);
  S.auditQuiet = S.auditQuiet || new Set();
  if (quiet) S.auditQuiet.add(id); else { S.auditState[id] = "loading"; if (S.open === id) drawSheet(); } // background re-checks don't flash the card
  const pr = profile(); const r = await fetchAudit(l.website, { headers: headers(), notify: pr.notifyOpen !== false && isEmailAddr(pr.email) ? pr.email.trim() : "", biz: l.name, market: { city: l.city, region: l.province, cat: l.catLabel } });
  S.auditQuiet.delete(id);
  if (store.get("owner", null) !== acct) return null; // signed into another account meanwhile
  if (!r.ok && quiet) return null; // a background re-check that failed just tries again at the next time
  if (!r.ok) { S.auditState[id] = { error: r.error }; if (r.status === 429) showUpgrade("scans"); if (S.open === id) drawSheet(); return null; }
  delete S.auditState[id];
  const before = JSON.stringify(S.audit[id] || null);
  S.audit[id] = mergeAudit(S.audit[id], r.audit);
  if (quiet && JSON.stringify(S.audit[id]) === before) return S.audit[id]; // nothing new: leave the screen alone store.set("audit", S.audit);
  if (r.quota && S.session) { S.session.quota = r.quota; drawScansLeft(); }
  if (S.open === id) drawSheet();
  if (S.view === "biz" && !$("results").classList.contains("hidden")) renderList(); // the new HindSited preview shows on the business row
  if (!quiet && (r.audit.speedPending || (r.audit.shot && r.audit.shot.state === "pending"))) pollSpeed(id, acct);
  return S.audit[id];
}
// ---------- Rival scoreboard: this lead's homepage next to the (up to) 3 nearest businesses of the same type that you already found.
// Nothing new is searched. Each site not yet checked uses one scan (the same rule as any HindSited check: free if scanned in the last 30 days).
const RIVAL_KM = 15;
function kmBetween(a, b) { const R = 6371, r = (d) => d * Math.PI / 180, dLa = r(b.lat - a.lat), dLo = r(b.lon - a.lon), x = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
function rivalsOf(id) {
  const l = S.leads[id]; if (!l || !l.website || l.lat == null || l.lon == null) return [];
  return Object.values(S.leads).filter((x) => x && x.id !== id && x.website && x.lat != null && x.lon != null && x.catId === l.catId).map((x) => ({ x, d: kmBetween(l, x) })).filter((o) => o.d <= RIVAL_KM).sort((a, b) => a.d - b.d).slice(0, 3).map((o) => o.x.id);
}
const issuesOf = (id) => (S.audit[id] && S.audit[id].reachable !== false && Number.isFinite(S.audit[id].issueCount) ? S.audit[id].issueCount : null);
function rivalSummary(id) { const r = (S.meta[id] || {}).rival; if (!r || !Number.isFinite(r.mine) || !Array.isArray(r.rivals) || r.rivals.length < 2) return null; return { n: r.rivals.length, worse: r.rivals.filter((x) => x.issues < r.mine).length }; }
async function runRivals(id) {
  const ids = [id, ...rivalsOf(id)]; S.rivalUi = S.rivalUi || {}; S.rivalUi[id] = "run"; if (S.open === id) drawSheet();
  for (const x of ids) { if (issuesOf(x) == null && !(S.audit[x] && S.audit[x].reachable === false)) await auditLead(x).catch(() => {}); }
  const mine = issuesOf(id), rivals = ids.slice(1).map((x) => ({ id: x, name: S.leads[x].name, issues: issuesOf(x) })).filter((x) => x.issues != null);
  if (mine == null) S.rivalUi[id] = { error: "Couldn't check this business's site. Try again in a minute." };
  else if (rivals.length < 2) S.rivalUi[id] = { error: "Fewer than 2 nearby sites could be checked, so there's nothing fair to compare." };
  else { S.meta[id] = { ...(S.meta[id] || {}), rival: { at: new Date().toISOString(), mine, rivals } }; delete S.rivalUi[id]; save(); }
  if (S.open === id) drawSheet();
}
const catLabelOf = (l) => String(l.catLabel || "businesses").toLowerCase();
function rivalBlock(id) {
  const l = S.leads[id]; if (!l || !l.website) return [];
  const ui = (S.rivalUi || {})[id], res = (S.meta[id] || {}).rival, pool = rivalsOf(id);
  const ask = () => { S.rivalUi = S.rivalUi || {}; S.rivalUi[id] = "ask"; drawSheet(); };
  if (ui === "run") return [h("div", { class: "stat-line" }, "Checking nearby businesses…")];
  if (res && ui !== "ask") {
    const all = [{ name: l.name, issues: res.mine, me: true }, ...res.rivals].sort((a, b) => a.issues - b.issues || (a.me ? 1 : 0) - (b.me ? 1 : 0)), pos = 1 + res.rivals.filter((x) => x.issues < res.mine).length;
    const mx = Math.max(1, ...all.map((x) => x.issues));
    return [h("h3", {}, "Against nearby rivals"), h("p", { class: "fine" }, `${l.name} ranks ${pos} of ${all.length} on the homepage check (fewest problems first).`),
      h("table", { class: "rivtab" }, all.map((x) => h("tr", { class: x.me ? "me" : "" }, h("td", {}, x.name), h("td", {}, String(x.issues)), h("td", { class: "rbar" }, h("i", { style: `width:${Math.round(x.issues / mx * 100)}%` }))))),
      h("p", { class: "fine" }, "Your email says how many rivals you checked, never their names."),
      h("button", { type: "button", class: "sm", onclick: ask }, "Check again")];
  }
  if (pool.length < 2) return [];
  const need = [id, ...pool].filter((x) => !S.audit[x]).length, left = quotaLeft();
  if (ui === "ask" || (ui && ui.error)) return [h("h3", {}, "Against nearby rivals"), ui && ui.error ? h("p", { class: "fine err" }, ui.error) : null,
    h("p", { class: "fine" }, need ? `Checks ${pool.length} nearby ${catLabelOf(l)} with websites. That uses up to ${need} scan${need === 1 ? "" : "s"} (sites checked in the last 30 days are free).${Number.isFinite(left) ? ` You have ${left} left.` : ""}` : `Checks ${pool.length} nearby businesses you've already scanned. It uses no scans.`),
    need > left ? h("p", { class: "fine err" }, "Not enough scans left this month.") : h("button", { type: "button", class: "sm primary", onclick: () => runRivals(id) }, need ? `Use up to ${need} scan${need === 1 ? "" : "s"}` : "Compare"),
    h("button", { type: "button", class: "sm", onclick: () => { delete S.rivalUi[id]; drawSheet(); } }, "Not now")];
  return [h("button", { type: "button", class: "sm", onclick: ask }, "Compare with nearby rivals")];
}

function pollSpeed(id, acct) {
  S.speedPolls.add(id);
  for (const ms of SPEED_POLL_MS) setTimeout(() => {
    if (store.get("owner", null) !== acct || !S.audit[id] || !waitingForSpeed(S.audit[id]) || S.auditState[id] === "loading") return;
    auditLead(id, true, true).catch(() => {});
  }, ms);
}
async function enrichVisible() {
  if (S.busy) return;
  let ids = visibleIds().filter((id) => S.leads[id].website && !S.enrich[id]);
  if (!ids.length) { toast("Nothing left to scan in this view."); return; }
  const left = quotaLeft(); if (ids.length > left) { ids = ids.slice(0, left); if (!ids.length) { toast("No scans left this month."); showUpgrade("scans"); return; } toast(`Scanning the top ${ids.length} (that's all your scans this month).`); }
  S.queue = new Set(ids); S.view = "scans"; S.busy = true; S.stop = false; $("btnStop").classList.remove("hidden"); $("btnEnrichAll").disabled = true;
  const bar = $("progress"); bar.classList.remove("hidden"); let done = 0, i = 0, fatal = false;
  const worker = async () => {
    while (!S.stop && !fatal) {
      const id = ids[i++]; if (id == null) return; S.queue.delete(id);
      try { await enrichLead(id); } catch (e) { if (/^(auth|quota)$/.test(e.message)) fatal = true; }
      done++; bar.firstElementChild.style.width = Math.round((done / ids.length) * 100) + "%"; say(`Scanned ${done} of ${ids.length}…`); renderList();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  S.queue.clear(); S.busy = false; $("btnStop").classList.add("hidden"); $("btnEnrichAll").disabled = false; bar.classList.add("hidden");
  say(S.stop ? `Stopped after ${done}.` : fatal ? "Stopped. See the message on the business card." : `Done. Scanned ${done}.`); renderList();
}

// ---------- sheets
let lastFocus = null;
function openSheet() { $("sheet").querySelector(".panel").scrollTop = 0; lastFocus = document.activeElement; $("sheet").classList.remove("hidden"); document.body.style.overflow = "hidden"; }
function closeSheet() { $("sheet").querySelector(".panel").classList.remove("wide"); S.open = null; S.mail = null; $("sheet").classList.add("hidden"); document.body.style.overflow = ""; $("sheetBody").replaceChildren(); if (lastFocus && lastFocus.focus) lastFocus.focus(); }
function setMeta(id, patch) { S.meta[id] = { ...(S.meta[id] || {}), ...patch }; save(); rescore(id); renderList(); if ("status" in patch || "tracked" in patch) pipeSync().then(() => { if (S.view === "pipe") renderList(); }); }
const sentToday = () => { const d = new Date().toDateString(); return S.log.filter((r) => r.type === "email" && new Date(r.sentAt).toDateString() === d).length; };

async function openCard(id) {
  S.open = id; S.tab = "overview"; openSheet(); drawSheet();
  const l = S.leads[id];
  if (l.website && !S.enrich[id] && quotaLeft() > 0) { try { await enrichLead(id); } catch { /* shown in the Site check tab */ } if (S.open === id) drawSheet(); renderList(); }
}
function kv(rows) { const dl = h("dl", { class: "kv" }); rows.filter(Boolean).forEach(([k, v]) => dl.append(h("div", { class: "kvr" }, h("dt", {}, k), h("dd", {}, v)))); return dl; }
const tag = (t, cls) => h("span", { class: "tag" + (cls ? " " + cls : "") }, t);

function drawSheet() {
  const id = S.open; if (!id || !S.leads[id] || S.mail) return;
  const l = S.leads[id], s = S.scores[id] || rescore(id), en = S.enrich[id], m = S.meta[id] || {}, ph = phoneOf(id), site = (en && (en.finalUrl || en.site)) || l.website || "";
  const addr = [l.street, cityOf(l), l.province, l.postcode].filter(Boolean).join(", ");
  const tabs = [["overview", "Overview"], ["contact", "Contact"], ["site", "Site check"], ["outreach", "Outreach"]];
  const body = { overview: tabOverview, contact: tabContact, site: tabSite, outreach: tabOutreach }[S.tab](id, l, s, en, m, site);
  const em = emailsOf(id), pan = $("sheet").querySelector(".panel"), keep = pan.scrollTop;
  $("sheetBody").replaceChildren(
    h("div", { class: "sh-head" }, h("div", { class: "ring " + s.tier, "aria-label": `Score ${s.total}` }, s.total),
      h("div", {}, h("h2", { id: "sheetTitle" }, l.name), h("div", { class: "fine" }, [l.catLabel, addr || (l.lat != null ? "Map pin only, no street listed" : "address not listed")].filter(Boolean).join(" · "))),
      h("button", { class: "x", type: "button", "aria-label": "Close", onclick: closeSheet }, "✕")),
    h("div", { class: "tabs", role: "tablist" }, tabs.map(([k, t]) => h("button", { type: "button", role: "tab", "aria-selected": String(S.tab === k), onclick: () => { S.tab = k; drawSheet(); } }, t))),
    h("div", { class: "tp", role: "tabpanel" }, body),
    h("div", { class: "quick" },
      ph ? h("a", { class: "btn" + (s.bestMove.kind === "call" ? " lime" : ""), href: "tel:" + ph.replace(/[^\d+]/g, ""), onclick: () => { if ((S.meta[id] || {}).status !== "Called") setMeta(id, { status: "Called" }); } }, "Call") : h("button", { type: "button", disabled: true }, "Call"),
      h("button", { type: "button", class: s.bestMove.kind === "email" ? "lime" : "", disabled: !em.length, onclick: () => openMail(id) }, "Email"),
      h("button", { type: "button", onclick: () => { S.tab = "site"; drawSheet(); } }, "Site check")));
  pan.scrollTop = keep; $("sheetBody").querySelector(".x").focus({ preventScroll: true });
}

function tabOverview(id, l, s, en, m) {
  const sel = h("select", {}, STATUSES.map((x) => h("option", { value: x }, x))); sel.value = m.status || "New"; sel.addEventListener("change", () => setMeta(id, { status: sel.value }));
  const notes = h("textarea", { rows: 3, placeholder: "Notes only you can see" }); notes.value = m.notes || ""; notes.addEventListener("change", () => setMeta(id, { notes: notes.value }));
  const part = (label, v, max) => h("div", { class: "part" }, h("span", {}, label), h("span", { class: "b" }, h("i", { style: `width:${Math.round((v / max) * 100)}%` })), h("b", {}, `${v}/${max}`));
  return [
    h("p", {}, h("span", { class: "tierword" }, s.tier === "skip" ? "Skip" : s.tier + " lead"), " · ", h("b", {}, s.trackLabel), " · ", s.angle),
    h("p", {}, h("b", {}, "Best move: "), s.bestMove.label),
    s.flags.map((f) => h("span", { class: "flag" }, f)),
    h("div", { class: "sec" }, h("h3", {}, "How the score adds up"), part("Need", s.parts.need, 45), part("Value", s.parts.value, 20), part("Timing", s.parts.timing, 10), part("Reach", s.parts.reach, 25)),
    h("div", { class: "sec" }, h("h3", {}, "Why"), s.reasons.map((r) => h("div", { class: "reason" }, h("span", {}, r.text), h("b", {}, (r.pts > 0 ? "+" : "") + r.pts)))),
    s.season.label ? h("p", { class: "fine" }, s.season.label) : null,
    h("div", { class: "sec" }, h("label", {}, "Status", sel), h("label", {}, "Notes", notes),
      inPipeline(id) ? h("p", { class: "fine" }, "In your pipeline. See the Pipeline tab.") : h("button", { type: "button", class: "sm lime", onclick: () => { setMeta(id, { tracked: true }); drawSheet(); toast("Added to your pipeline."); } }, "Add to pipeline")),
  ];
}

function tabContact(id, l, s, en, m, site) {
  const ems = [];
  ((en && en.emails) || []).forEach((e) => ems.push(h("div", {}, link("mailto:" + e.email, e.email), tag(e.ownDomain ? "published on their site" : "on their site (other domain)"))));
  if (l.email && !ems.some((n) => n.textContent.includes(l.email))) {
    const ck = h("input", { type: "checkbox" }); ck.checked = !!(m.confirmedPublic && m.confirmedPublic[l.email.toLowerCase()]);
    ck.addEventListener("change", () => { setMeta(id, { confirmedPublic: { ...(m.confirmedPublic || {}), [l.email.toLowerCase()]: ck.checked } }); drawSheet(); });
    ems.push(h("div", {}, link("mailto:" + l.email, l.email), tag("map listing only", "map"), h("label", { class: "chk", style: "margin:.4em 0 0;font-weight:600" }, ck, "I checked: it's their published business email")));
  }
  const phones = []; if (l.phone) phones.push(h("div", {}, link("tel:" + l.phone.replace(/[^\d+]/g, ""), l.phone), tag("map listing", "map")));
  ((en && en.phones) || []).filter((p) => p.phone !== l.phone).forEach((p) => phones.push(h("div", {}, link("tel:" + p.phone.replace(/[^\d+]/g, ""), p.phone), tag("from their site"))));
  const soc = Object.assign({}, en && en.socials); if (l.facebook && !soc.facebook) soc.facebook = l.facebook; if (l.instagram && !soc.instagram) soc.instagram = l.instagram;
  const socials = Object.entries(soc).map(([k, v]) => h("span", {}, link(v, k), " "));
  const people = ((en && en.people) || []).map((p) => h("div", {}, p.name, p.role ? ` (${p.role})` : "", tag(p.confidence || "found")));
  const out = [kv([
    ["Email", ems.length ? ems : (S.scan[l.id] === "loading" ? "Looking…" : "None found yet")],
    ["Phone", phones.length ? phones : "None found yet"],
    ["Website", site ? link(site, hostOf(site) || site) : "None listed on the map (unconfirmed)"],
    ["Social", socials.length ? socials : "None found"],
    ["People", people.length ? people : "No names published"],
    ["City", [cityOf(l), regionName(l.province, l.country) || l.province].filter(Boolean).join(", ") || "-"],
    l.hours ? ["Hours", l.hours] : null,
  ])];
  if (!l.website) {
    const cb = h("input", { type: "checkbox" }); cb.checked = !!m.noSiteConfirmed; cb.addEventListener("change", () => { setMeta(id, { noSiteConfirmed: cb.checked }); drawSheet(); });
    const q = encodeURIComponent(`${l.name} ${l.city} ${l.province}`);
    out.push(h("div", { class: "sh-sec" }, h("h3", {}, "Do they really have no website?"), h("label", { class: "chk" }, cb, "I checked: no website of their own"),
      h("div", { class: "actions" }, link("https://www.google.com/search?q=" + q, "Google them", { class: "btn sm" }), link("https://www.facebook.com/search/top?q=" + q, "Search Facebook", { class: "btn sm" }))));
  }
  out.push(socialFinder(id, l, en));
  out.push(h("div", { class: "actions" }, l.lat != null ? link(`https://www.openstreetmap.org/?mlat=${l.lat}&mlon=${l.lon}#map=17/${l.lat}/${l.lon}`, "Open map", { class: "btn sm" }) : null,
    h("button", { type: "button", class: "sm danger", onclick: () => neverContact(id) }, "Never contact"),
    h("button", { type: "button", class: "sm danger", onclick: () => unsubscribed(id) }, "They asked to unsubscribe")));
  return out;
}
// Every business: what we already have for Facebook and Instagram, one-click searches for what's missing, and a place to paste what you find.
function socialFinder(id, l, en) {
  const pres = presenceOf(l, en), q = [l.name, l.city, l.province].filter(Boolean).join(" ");
  const have = [["Facebook", pres.fb], ["Instagram", pres.ig]].filter(([, u]) => u).map(([n, u]) => h("div", {}, h("b", {}, n + ": "), link(u, u.replace("https://", ""))));
  const miss = !pres.fb || !pres.ig;
  return h("div", { class: "sh-sec" }, h("h3", {}, "Facebook and Instagram pages"),
    ...(have.length ? have : [h("p", { class: "fine" }, "None found yet. LazyLeads only knows the pages that are listed on the map or on their website.")]),
    miss ? h("div", { class: "actions" },
      !pres.fb ? link("https://www.google.com/search?q=" + encodeURIComponent(`${q} facebook`), "Find on Facebook", { class: "btn sm" }) : null,
      !pres.ig ? link("https://www.google.com/search?q=" + encodeURIComponent(`site:instagram.com ${q}`), "Find on Instagram", { class: "btn sm" }) : null) : null,
    socialPaste(id));
}
// Paste a Facebook or Instagram page you found; saved on the lead so it counts in the tally and feeds the messages.
function socialPaste(id) {
  const l = S.leads[id], msg = h("div", { class: "fine" }, "Found their page? Paste the link or @handle.");
  const row = (kind, label) => {
    const inp = h("input", { type: "text", placeholder: label + " link or @handle", "aria-label": label + " page", autocomplete: "off" }); inp.value = l[kind] || "";
    const btn = h("button", { type: "button", class: "sm", onclick: () => {
      if (!inp.value.trim()) { l[kind] = ""; save_(); return; }
      const u = socialUrl(kind, inp.value); if (!u) { msg.textContent = `That doesn't look like a ${label} page. Paste the page link (${kind}.com/theirname) or their @handle.`; msg.classList.add("bad"); return; }
      l[kind] = u; inp.value = u; save_();
    } }, "Save");
    const save_ = () => { save(); renderList(); toast(l[kind] ? `${label} page saved.` : `${label} page removed.`); drawSheet(); };
    return h("div", { class: "pasterow" }, inp, btn);
  };
  return h("div", {}, row("facebook", "Facebook"), row("instagram", "Instagram"), msg);
}
function targetOf(id) { const l = S.leads[id], en = S.enrich[id]; return hostOf((en && (en.finalUrl || en.site)) || l.website || "") || (emailsOf(id)[0] || "").toLowerCase(); }
function neverContact(id) { const t = targetOf(id); if (!t) { toast("Nothing to add."); return; } if (!S.suppress.includes(t)) S.suppress.push(t); save(); rescoreAll(); renderList(); drawSheet(); toast("Added to do-not-contact: " + t); }
function unsubscribed(id) {
  const l = S.leads[id], em = emailsOf(id)[0] || ""; const t = targetOf(id);
  if (t && !S.suppress.includes(t)) S.suppress.push(t); if (em && !S.suppress.includes(em.toLowerCase())) S.suppress.push(em.toLowerCase());
  const eff = effectiveMode({ profile: profile(), lead: l });
  S.log.push(unsubscribeRecord({ lead: l, email: em, law: eff.law, honourBy: optOutDeadline().toISOString().slice(0, 10) })); S.meta[id] = { ...(S.meta[id] || {}), status: "Unsubscribed" };
  save(); rescoreAll(); renderList(); drawSheet(); toast("Done. They'll never be emailed again."); pipeSync().then(() => { if (S.view === "pipe") renderList(); });
}

function tabSite(id, l, s, en, m, site) {
  const out = []; const st = S.scan[id];
  if (!l.website) return [h("p", {}, "No website to check."), h("p", { class: "fine" }, "Use the no-website pitch: they have nothing online of their own.")];
  if (st === "loading") out.push(h("div", { class: "stat-line" }, "Scanning their site…"));
  else if (st && st.error) out.push(h("div", { class: "stat-line err" }, h("span", {}, "Scan failed: " + st.error), h("button", { type: "button", class: "sm", onclick: () => enrichLead(id, true).then(() => { drawSheet(); renderList(); }).catch(() => { drawSheet(); renderList(); }) }, "Retry")));
  else if (!en) out.push(h("div", { class: "stat-line" }, h("span", {}, quotaLeft() <= 0 ? "No scans left this month." : "Not scanned yet."), quotaLeft() > 0 ? h("button", { type: "button", class: "sm primary", onclick: () => enrichLead(id).then(() => { drawSheet(); renderList(); }).catch(() => { drawSheet(); renderList(); }) }, "Scan now") : null));
  else if (en.status && en.status !== "ok") out.push(h("div", { class: "stat-line err" }, en.note || ("Couldn't read their site: " + en.status.replace(/_/g, " "))));
  if (waitingForSpeed(S.audit[id]) && !S.speedPolls.has(id)) pollSpeed(id, store.get("owner", null)); // reopened after a reload: keep waiting for the speed score
  if (S.audit[id] || S.auditState[id] || (en && en.status === "ok" && en.kind === "site")) out.push(renderAudit(S.audit[id] || null, { h, link, shotNote: S.audit[id] ? shotNoteFor(S.audit[id]) : "", state: S.auditState[id], onRun: (force) => auditLead(id, force).catch(() => {}) }));
  const rb = rivalBlock(id).filter(Boolean); if (rb.length) out.push(h("div", { class: "rival-sec" }, rb));
  if (en && en.signals) {
    const f = siteFindings(en.signals, { host: hostOf(site), now: new Date() });
    out.push(h("h3", {}, "Holding it back"), ...(f.issues.length ? f.issues.map((i) => h("div", { class: "find bad" }, i.short)) : [h("p", { class: "fine" }, "Nothing major found.")]));
    out.push(h("h3", {}, "Working well"), ...(f.good.length ? f.good.map((g) => h("div", { class: "find good" }, g.customer)) : [h("p", { class: "fine" }, "Nothing notable.")]));
  }
  if (offerById(profile().offerId).scan && site) {
    const inp = h("input", { placeholder: "https://hindsited.com/r/…" }); inp.value = m.reportUrl || "";
    inp.addEventListener("change", () => { const v = inp.value.trim(); if (v && !/^https:\/\/(www\.)?hindsited\.com\//i.test(v)) { toast("That doesn't look like a HindSited link."); inp.value = m.reportUrl || ""; return; } setMeta(id, { reportUrl: v }); toast("Report link saved."); });
    out.push(h("div", { class: "sh-sec" }, h("h3", {}, "Full report"), h("div", { class: "actions" }, h("button", { type: "button", class: "primary", onclick: () => { window.open(hindsitedLink(site), "_blank", "noopener"); setMeta(id, { hsRun: true }); } }, m.hsRun ? "Run it again in HindSited" : "Run this site through HindSited")),
      h("p", { class: "fine" }, "When the report is ready, paste its link here and your email will include it."), h("label", {}, "Report link", inp)));
  }
  return out;
}

function tabOutreach(id, l, s, en, m) {
  const em = emailsOf(id), out = [];
  const pr = profileProblems(profile());
  if (pr.length) out.push(h("div", { class: "warn block" }, "Finish your sender profile before emailing. ", h("button", { type: "button", class: "sm", onclick: () => openSettings(false) }, "Open profile")));
  if (!em.length) out.push(h("p", {}, "No published email yet. Scan their site, or call instead."));
  for (const e of em) {
    const a = assessFor({ lead: l, enrich: en, email: e, profile: profile(), meta: m, suppression: suppressSet(), sentToday: sentToday() });
    out.push(h("div", { class: "sh-sec" }, h("b", {}, e), " ", tag(a.allowed ? (a.level === "ok" ? "OK to email" : "OK, with care") : "Blocked", a.allowed ? "" : "map"),
      a.checks.filter((c) => c.level !== "info").map((c) => h("div", { class: "warn " + (c.level === "block" ? "block" : c.level === "ok" ? "ok" : "") }, c.text)),
      h("div", { class: "actions" }, h("button", { type: "button", class: "primary", disabled: !a.allowed, onclick: () => openMail(id, e) }, "Write email"))));
  }
  out.push(dmSection(id, l, en, m));
  if (mockupAvailable(l, en)) out.push(mockupSection(id, l, en));
  const eff = effectiveMode({ profile: profile(), lead: l }), pol = policyFor(eff.mode, profile());
  out.push(h("p", { class: "fine" }, `${eff.law} rules built in. ${eff.why} Only published addresses, address and opt-out line in every email. Up to ${pol.maxTouches} emails each, ${pol.gapsDays.join(", ")} days apart: that limit is LazyLeads' own policy, not the law's. You're responsible for what you send.`));
  const ph = phoneOf(id);
  if (ph) out.push(h("div", { class: "sec" }, h("h3", {}, "Call script"), h("div", { class: "script" }, callScript({ lead: l, scored: s, enrich: en, profile: profile() }).map((t) => h("p", {}, t)))));
  return out;
}

// ---------- pipeline: a small CRM kept in this browser's IndexedDB (one database per account, never on our servers)
let pipe = null, pipeAcct = null, pipeChain = Promise.resolve(), pipeN = 0;
const acctKey = () => store.get("owner", null) || "owner";
function getPipe() {
  const a = acctKey();
  if (pipe && pipeAcct === a) return pipe;
  try { pipe = createPipeline(idbBackend(a)); pipeAcct = a; } catch { pipe = null; pipeAcct = null; }
  return pipe;
}
// one change at a time, so quick clicks can't overwrite each other; a failure reaches the caller but never blocks the next change
const pq = (fn) => { const run = pipeChain.then(fn); pipeChain = run.catch(() => {}); return run; };
const rulesOf = (id) => ({ regionMode: effectiveMode({ profile: profile(), lead: S.leads[id] }).mode, usTouches: Number(profile().usTouches) || 3 });
const normStatus = (x) => (x === "Called" ? "Emailed" : x === "Meeting" ? "Replied" : x || "New");
const inPipeline = (id) => { const m = S.meta[id] || {}; return !!m.tracked || normStatus(m.status) !== "New"; };
// Brings the pipeline in line with the status list: anything tracked or past "New" is in it, at the matching stage.
async function syncPipeline() {
  const p = getPipe(); if (!p) return;
  for (const id of Object.keys(S.leads)) {
    if (!inPipeline(id)) continue;
    const l = S.leads[id], m = S.meta[id] || {}, want = normStatus(m.status), rules = rulesOf(id);
    let rec = await p.get(id);
    if (!rec) {
      rec = await p.upsertFound({ id, name: l.name }, rules);
      if (want === "Emailed" && !Number(m.emailCount) && m.social) { for (const net of ["facebook", "instagram"]) for (let n = 0; n < ((m.social[net] || {}).count || 0); n++) await p.socialSent(id, { network: net, at: Date.parse((m.social[net] || {}).at) || Date.now(), ...rules, lead: { id, name: l.name } }); }
      else if (want === "Emailed") for (let n = 0; n < Math.max(1, Number(m.emailCount) || 1); n++) await p.emailSent(id, { at: Date.parse(m.emailedAt) || Date.now(), ...rules, lead: { id, name: l.name } });
      rec = await p.get(id);
    }
    if (l.name && rec.name !== l.name) await p.upsertFound({ id, name: l.name }, rules);
    if (statusForStage(rec.stage, rec.outcome) === want) continue;
    if (want === "Replied") await p.replied(id);
    else if (want === "Won") await p.close(id, "won");
    else if (want === "Not interested") await p.close(id, "lost");
    else if (want === "Unsubscribed") await p.close(id, "unsubscribed");
    else if (want === "Emailed") { if (rec.outcome === "unsubscribed") continue; if (rec.emails.length || (rec.social || []).length) await p.move(id, "Email 1 Sent"); else await p.emailSent(id, { ...rules, lead: { id, name: l.name } }); }
    else if (want === "New" && rec.outcome !== "unsubscribed") await p.move(id, "Found");
  }
}
function drawWorkDot(n) { const d = $("workDue"); d.textContent = n > 9 ? "9+" : String(n); d.classList.toggle("hidden", !n); $("btnWork").setAttribute("aria-label", n ? `Your work, ${n} follow-up${n === 1 ? "" : "s"} due` : "Your work"); }
async function countPipe() { const p = getPipe(); if (!p) { pipeN = 0; drawWorkDot(0); return; } try { const all = await p.all(); pipeN = all.length; drawWorkDot(dueList(all).length); } catch { pipeN = 0; drawWorkDot(0); } $("nPipe").textContent = pipeN || ""; }
// call after any change to a lead's status or tracking; harmless if the browser can't keep a pipeline
function pipeSync() { return pq(async () => { await syncPipeline(); await countPipe(); }).catch(() => {}); }
// a pipeline action also updates the status the rest of the app shows, so the two never disagree
function statusFromPipe(id, rec) {
  if (!S.leads[id]) return;
  const st = statusForStage(rec.stage, rec.outcome);
  if (normStatus((S.meta[id] || {}).status) !== st) { S.meta[id] = { ...(S.meta[id] || {}), status: st, tracked: true }; save(); rescore(id); }
}
async function pipeAct(id, fn, done) {
  try { const rec = await pq(async () => { const p = getPipe(); if (!p) throw new Error("This browser can't keep a pipeline."); const r = await fn(p); return r && r.id ? r : p.get(id); }); if (rec) statusFromPipe(id, rec); if (done) done(); } catch (e) { toast(String(e.message || e)); }
  renderList();
}
async function renderPipeline() {
  const box = $("pipeList"), tok = (renderPipeline.t = (renderPipeline.t || 0) + 1), p = getPipe();
  $("count").textContent = "";
  if (!p) { box.replaceChildren(h("p", { class: "fine" }, "This browser can't keep a pipeline here (storage is blocked). Your businesses and statuses still work.")); return; }
  let by;
  try { await pq(async () => { await syncPipeline(); await p.refresh(); }); by = await p.byStage(); await countPipe(); }
  catch { box.replaceChildren(h("p", { class: "fine" }, "Couldn't open the pipeline. Reload and try again.")); return; }
  if (tok !== renderPipeline.t || S.view !== "pipe") return;
  const total = STAGES.reduce((n, g) => n + by[g].length, 0);
  const cols = STAGES.map((g) => h("section", { class: "pcol", "aria-label": g },
    h("h3", {}, g, h("b", {}, by[g].length)),
    ...(by[g].length ? by[g].map((r) => pipeCard(r, g)) : [h("p", { class: "fine pempty" }, g === "Found" ? "Open a business and press Add to pipeline." : "Nothing here.")])));
  box.replaceChildren(...(total ? [] : [h("p", { class: "fine" }, "Your pipeline is empty. Emailing or messaging a business, or changing its status, puts it here automatically. Follow-up dates follow your region's rules.")]), h("div", { class: "pgrid" }, ...cols));
}
function pipeCard(r, g) {
  const live = !!S.leads[r.id], due = dueText(r), closed = g === "Won/Closed";
  const nameEl = live ? h("button", { type: "button", class: "plink", onclick: () => openCard(r.id) }, r.name || "Business") : h("span", { class: "nm" }, r.name || "Business");
  const mv = h("select", { "aria-label": "Move " + (r.name || "business") + " to" }, h("option", { value: "" }, "Move to…"), ...STAGES.filter((x) => x !== g && x !== "Follow-Up Ready").map((x) => h("option", { value: x }, x)));
  mv.addEventListener("change", () => { const to = mv.value; if (to) pipeAct(r.id, (p) => p.move(r.id, to)); });
  const note = h("input", { type: "text", maxlength: "300", placeholder: "Note", "aria-label": "Note for " + (r.name || "business") }); note.value = r.note || "";
  note.addEventListener("change", () => pipeAct(r.id, (p) => p.setNote(r.id, note.value)));
  const emailBtn = (label) => h("button", { type: "button", class: "sm lime", disabled: !live || !emailsOf(r.id).length, title: !live ? "This business was removed from your saved list" : !emailsOf(r.id).length ? "No published email" : "", onclick: () => openMail(r.id) }, label);
  const btn = (label, fn, cls = "") => h("button", { type: "button", class: "sm " + cls, onclick: fn }, label);
  const pres = live ? presenceOf(S.leads[r.id], S.enrich[r.id]) : { fb: "", ig: "" };
  const dmBtn = (n, follow) => { const url = n === "facebook" ? pres.fb : pres.ig; return url ? h("button", { type: "button", class: "sm lime", onclick: () => openDm(r.id, n) }, `${follow ? "Follow up on" : "Message on"} ${NETWORKS[n].label}`) : null; };
  const acts = g === "Found" ? [emailBtn("Write email"), dmBtn("facebook"), dmBtn("instagram")]
    : g === "Email 1 Sent" ? [btn("They replied", () => pipeAct(r.id, (p) => p.replied(r.id)))]
    : g === "Follow-Up Ready" ? [emailBtn("Write follow-up"), dmBtn("facebook", true), dmBtn("instagram", true), btn("They replied", () => pipeAct(r.id, (p) => p.replied(r.id)))]
    : g === "Replied" ? [btn("Won", () => pipeAct(r.id, (p) => p.close(r.id, "won")), "lime"), btn("Not interested", () => pipeAct(r.id, (p) => p.close(r.id, "lost")))]
    : [];
  const out = closed ? (r.outcome === "won" ? "Won" : r.outcome === "unsubscribed" ? "Unsubscribed. Never email again" : "Not interested") : "";
  const cnt = (n) => (r.social || []).filter((x) => x.network === n).length;
  const sent = [r.emails.length ? `${r.emails.length} email${r.emails.length === 1 ? "" : "s"}` : "", cnt("facebook") ? `${cnt("facebook")} Facebook` : "", cnt("instagram") ? `${cnt("instagram")} Instagram` : ""].filter(Boolean).join(", ");
  const tag = [r.booked ? "Call booked" : "", r.value ? money(r.value) : ""].filter(Boolean);
  const showVal = g !== "Found" && r.outcome !== "lost" && r.outcome !== "unsubscribed";
  const val = showVal ? h("input", { type: "number", inputmode: "decimal", min: "0", step: "any", placeholder: "Deal value, $", "aria-label": "Deal value in dollars for " + (r.name || "business") }) : null;
  if (val) { val.value = r.value ? String(r.value) : ""; val.addEventListener("change", () => pipeAct(r.id, (p) => p.setValue(r.id, val.value))); }
  const bk = g === "Replied" || (closed && r.outcome === "won") ? btn(r.booked ? "Call booked ✓ (undo)" : "Mark call booked", () => pipeAct(r.id, (p) => p.setBooked(r.id, !r.booked))) : null;
  return h("article", { class: "pcard" + (g === "Follow-Up Ready" ? " due" : "") }, h("div", { class: "pnm" }, nameEl),
    due || out || sent || tag.length ? h("div", { class: "pdue" }, [out || due, out ? "" : sent && sent + " sent", ...tag].filter(Boolean).join(" · ")) : null,
    acts.some(Boolean) || bk ? h("div", { class: "pacts" }, ...acts, bk) : null, h("div", { class: "pfields" }, val, note), r.outcome === "unsubscribed" ? null : mv);
}

// ---------- "Your work" sidebar: today's follow-ups, funnel, results, best business types, how the score works
const money = (n) => "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");
const wkSec = (title, count, ...kids) => h("details", { class: "wk", open: true }, h("summary", {}, title, count ? h("b", {}, String(count)) : null), h("div", { class: "wk-in" }, ...kids));
const wkRow = (k, v, note) => h("div", { class: "wk-row" }, h("span", {}, k), h("b", {}, v), note ? h("small", {}, note) : null);
function openCardFromWork(id) { if (!S.leads[id]) return; closeWork(true); $("results").classList.remove("hidden"); openCard(id); }
function showPipeFromWork() { closeWork(true); S.view = "pipe"; $("results").classList.remove("hidden"); renderList(); $("results").scrollIntoView({ block: "start" }); }
async function drawWork() {
  const box = $("workBody"), tok = (drawWork.t = (drawWork.t || 0) + 1), p = getPipe();
  if (!p) { box.replaceChildren(h("p", { class: "fine" }, "This browser can't keep a pipeline here (storage is blocked). Your businesses and statuses still work.")); return; }
  box.replaceChildren(h("p", { class: "fine" }, "Loading…"));
  let recs;
  try { await pq(async () => { await syncPipeline(); await p.refresh(); }); recs = await p.all(); await countPipe(); }
  catch { box.replaceChildren(h("p", { class: "fine" }, "Couldn't open your pipeline. Close this and try again.")); return; }
  if (tok !== drawWork.t || $("work").classList.contains("hidden")) return;
  const st = pipelineStats(recs, { catOf: (id) => (S.leads[id] && S.leads[id].catLabel) || "" });
  const next = recs.filter((r) => r.stage === "Email 1 Sent" && !r.exhausted && r.nextFollowUpAt && !st.due.some((d) => d.id === r.id)).sort((a, b) => a.nextFollowUpAt.localeCompare(b.nextFollowUpAt))[0];
  const today = st.due.length
    ? [h("div", { class: "wk-list" }, ...st.due.slice(0, 8).map((d) => { const r = recs.find((x) => x.id === d.id); return h("button", { type: "button", class: "wk-item", disabled: !S.leads[d.id], onclick: () => openCardFromWork(d.id) }, h("span", {}, d.name || "Business"), h("small", {}, dueText(r))); })),
       st.due.length > 8 ? h("p", { class: "fine" }, `And ${st.due.length - 8} more in the pipeline.`) : null]
    : [h("p", { class: "fine" }, !st.tracked ? "Nothing tracked yet. Emailing or messaging a business, or changing its status, puts it in your pipeline." : next ? `Nothing due. Next up: ${next.name || "a business"} (${dueText(next).toLowerCase()}).` : "Nothing due right now.")];
  const top = Math.max(st.tracked, 1);
  const bar = (label, n) => h("div", { class: "wk-bar" }, h("span", {}, label), h("i", {}, h("u", { style: `width:${Math.round((n / top) * 100)}%` })), h("b", {}, String(n)));
  const ids = S.ids.filter((id) => S.scores[id]), tc = (t) => ids.filter((id) => S.scores[id].tier === t).length;
  const W = SCORE_WEIGHTS;
  box.replaceChildren(
    wkSec("Follow-ups due", st.due.length, ...today, h("button", { type: "button", class: "sm", onclick: showPipeFromWork }, "Open pipeline")),
    wkSec("Funnel", 0, bar("Tracked", st.tracked), bar("Contacted", st.contacted), bar("Replied", st.replied), bar("Booked", st.booked), bar("Won", st.won),
      st.lost || st.unsubscribed ? h("p", { class: "fine" }, [st.lost ? `${st.lost} not interested` : "", st.unsubscribed ? `${st.unsubscribed} unsubscribed` : ""].filter(Boolean).join(" · ")) : null),
    wkSec("Results", 0,
      wkRow("Reply rate", pct(st.replyRate), st.contacted ? `${st.replied} of ${st.contacted} contacted` : "Send your first message to start this"),
      wkRow("Average time to reply", st.avgDaysToReply == null ? "–" : `${st.avgDaysToReply} day${st.avgDaysToReply === 1 ? "" : "s"}`, st.avgDaysToReply == null ? "" : "First message to when you marked the reply"),
      wkRow("Won", String(st.won), st.replied ? `${pct(st.winRate)} of replies` : ""),
      wkRow("Won value", money(st.valueWon), st.won && !st.valueWon ? "Add a deal value on the card" : st.avgDeal ? `${money(st.avgDeal)} average` : ""),
      wkRow("Open pipeline value", money(st.valueOpen), st.valueOpen ? "" : "Add deal values on pipeline cards"),
      wkRow("Sent, last 7 days", String(st.touches7)), wkRow("Sent, last 30 days", String(st.touches30))),
    wkSec("Best business types", 0, ...(st.cats.length ? [...st.cats.slice(0, 6).map((g) => h("div", { class: "wk-cat" }, h("b", {}, g.cat), h("span", {}, `${g.contacted} contacted · ${g.replied} replied · ${g.won} won`))), st.contacted < 20 ? h("p", { class: "fine" }, "Early days: with under 20 contacts, these swing a lot. Treat them as hints.") : null] : [h("p", { class: "fine" }, "Shows once you've contacted a few businesses.")])),
    wkSec("How the score works", 0,
      h("p", { class: "fine" }, "Every business gets a score out of 100. Open any business to see each reason and its points."),
      h("div", { class: "wk-score" }, ...[["Need", W.need, "how much their online presence needs help"], ["Value", W.value, "how valuable that kind of client is"], ["Timing", W.timing, "whether their busy season is coming"], ["Reach", W.reach, "how easily you can contact them"]].map(([k, n, t]) => h("div", {}, h("b", {}, `${k} · up to ${n}`), h("span", {}, t)))),
      h("p", { class: "fine" }, `Hot is ${TIER_CUTS.hot}+, warm ${TIER_CUTS.warm}–${TIER_CUTS.hot - 1}, cool ${TIER_CUTS.cool}–${TIER_CUTS.warm - 1}, low below ${TIER_CUTS.cool}. Chains and anyone who asked not to be contacted are skipped.`),
      ids.length ? h("p", { class: "fine" }, `Your current list: ${tc("hot")} hot · ${tc("warm")} warm · ${tc("cool")} cool · ${tc("low")} low.`) : null));
}
let workFrom = null;
function openWork() {
  if ($("main").classList.contains("hidden")) return;
  workFrom = document.activeElement; $("work").classList.remove("hidden"); $("workBack").classList.remove("hidden"); $("btnWork").setAttribute("aria-expanded", "true"); document.body.style.overflow = "hidden";
  $("work").focus(); drawWork();
}
function closeWork(quiet) {
  if ($("work").classList.contains("hidden")) return;
  drawWork.t = (drawWork.t || 0) + 1; $("work").classList.add("hidden"); $("workBack").classList.add("hidden"); $("btnWork").setAttribute("aria-expanded", "false"); document.body.style.overflow = "";
  if (!quiet && workFrom && document.contains(workFrom)) workFrom.focus(); workFrom = null;
}
function trapWork(e) {
  if ($("work").classList.contains("hidden")) return;
  if (e.key === "Escape") { e.preventDefault(); closeWork(); return; }
  if (e.key !== "Tab") return;
  const f = [...$("work").querySelectorAll("button:not([disabled]),summary,input,a[href]")].filter((x) => x.offsetParent !== null); if (!f.length) return;
  const a = f[0], z = f[f.length - 1];
  if (e.shiftKey && (document.activeElement === a || document.activeElement === $("work"))) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
}

// Is this the 2nd (or later) message to them on this channel? Then the wording becomes a short nudge. Drafts only: the user sends it.
function followOf(id, network) {
  const m = S.meta[id] || {}, l = S.leads[id]; if (!l) return null;
  const sent = network ? (m.social && m.social[network]) : { count: m.emailCount, at: m.emailedAt };
  const step = Number(sent && sent.count) || 0; if (step < 1) return null;
  const max = policyFor(effectiveMode({ profile: profile(), lead: l }).mode, profile()).maxTouches, t = Date.parse(sent.at);
  return { step, last: step + 1 >= max, daysAgo: Number.isFinite(t) ? Math.max(0, (Date.now() - t) / 86400000) : 0 };
}
// ---------- email composer
function openMail(id, preferred) {
  const em = emailsOf(id); if (!em.length) return;
  S.open = id; S.mail = { id, to: preferred && em.includes(preferred) ? preferred : em[0], personal: "" }; openSheet(); drawMail();
}
function drawMail() {
  const c = S.mail, id = c.id, l = S.leads[id], s = S.scores[id], en = S.enrich[id] || null, m = S.meta[id] || {};
  const ctx = { lead: l, enrich: en, email: c.to, profile: profile(), meta: m, suppression: suppressSet(), sentToday: sentToday() };
  const a0 = assessFor(ctx), notices = footerNotices({ profile: profile(), lead: l });
  const r = composeOutreach({ lead: l, enrich: en, scored: s, profile: profile(), reportUrl: m.reportUrl || "", personalLine: c.personal, basis: a0.basis, to: [c.to], now: new Date(), audit: S.audit[id] || null, followUp: followOf(id), notices, rival: rivalSummary(id), withShot: c.shot !== false });
  const autoSubject = r.subject, cleanSubj = (v) => String(v || "").replace(/[\r\n]+/g, " ").trim();
  if (cleanSubj(c.subject)) r.subject = cleanSubj(c.subject);
  const a = assessFor({ ...ctx, subject: r.subject, text: r.text });
  c.r = r; c.a = a;
  const ems = emailsOf(id);
  const subj = h("input", { type: "text", maxlength: "200", placeholder: autoSubject }); subj.value = r.subject;
  subj.addEventListener("input", () => { c.subject = subj.value; c.r.subject = cleanSubj(subj.value) || autoSubject; recheck(); });
  const to = ems.length > 1 ? h("select", {}, ems.map((e) => h("option", { value: e }, e))) : h("input", { readonly: true, value: c.to });
  to.value = c.to; to.addEventListener("change", () => { c.to = to.value; drawMail(); });
  const warnNodes = (x) => x.checks.filter((y) => y.level !== "info").map((y) => h("div", { class: "warn " + (y.level === "block" ? "block" : y.level === "ok" ? "ok" : "") }, y.text));
  const warnBox = h("div", { class: "checks", "aria-live": "polite" }, warnNodes(a)), gated = [];
  const gate = (b) => { gated.push(b); return b; };
  const frees = isFreeTier() && !giftOk(id); // free accounts get one finished email to copy and send; the rest need a plan
  const lockBtn = (label) => h("button", { type: "button", class: "lk", onclick: lockSend }, "\u{1F512} " + label);
  // the subject or the finished text changed: run the legal checks again, and lock the send buttons if something now blocks
  const sentBtn = h("button", { type: "button", class: "lime", onclick: markSent }, "I sent it");
  // "I sent it" unlocks only after the email was copied or a compose window was opened, so a send can't be logged by accident
  const syncSent = () => { sentBtn.disabled = !c.a.allowed || !c.touched; };
  const recheck = () => { c.a = assessFor({ ...ctx, subject: c.r.subject, text: c.r.text }); warnBox.replaceChildren(...warnNodes(c.a)); gated.forEach((b) => { b.disabled = !c.a.allowed; }); syncSent(); };
  c.sync = (k) => { if (k) c.touched = true; const done = c.done = c.done || {}; if (k === "body" || k === "to" || k === "subj") done[k] = 1; syncSent(); ["to", "subj", "body"].forEach((x) => { const e = $("sheetBody").querySelector("[data-step=" + x + "]"); if (e) e.classList.toggle("done", !!done[x]); }); };
  const per = h("textarea", { rows: 2, placeholder: "Optional: one personal line, e.g. “Loved the new patio photos.”" }); per.value = c.personal;
  per.addEventListener("input", () => { c.personal = per.value; clearTimeout(drawMail.t); drawMail.t = setTimeout(() => { const f = $("sheetBody").querySelector("iframe"); if (f) { const b = composeOutreach({ lead: l, enrich: en, scored: s, profile: profile(), reportUrl: m.reportUrl || "", personalLine: c.personal, basis: a.basis, to: [c.to], now: new Date(), audit: S.audit[id] || null, followUp: followOf(id), notices, rival: rivalSummary(id), withShot: c.shot !== false }); if (cleanSubj(c.subject)) b.subject = cleanSubj(c.subject); c.r = b; f.srcdoc = frame(b.html); recheck(); } }, 250); });
  // optional: the user's own free AI key (kept in this browser) drafts ONE opening line. Never the subject, address or opt-out.
  const keys = keyStore(localStorage, acctKey()), aiProv = keys.pick(profile().aiProvider);
  const aiBtn = aiProv ? h("button", { type: "button", class: "sm", onclick: async () => {
    aiBtn.disabled = true; aiBtn.textContent = "Writing…";
    const r = await draftOpener({ provider: aiProv, key: keys.get(aiProv), lead: l, audit: S.audit[id] || null, profile: profile(), hook: (c.r && c.r.proof && c.r.proof.issue && c.r.proof.issue.plainEnglish) || "" }).catch(() => ({ ok: false, error: "Couldn't reach the AI. Check your connection." }));
    if (S.mail !== c) return; // closed or switched while waiting
    aiBtn.disabled = false; aiBtn.textContent = "Write with AI";
    if (!r.ok) { toast(r.error || "The AI couldn't write a line."); return; }
    per.value = r.line; per.dispatchEvent(new Event("input")); toast("Added. Read it and edit it before you send.");
  } }, "Write with AI") : null;
  const aiRow = h("div", { class: "airow" }, aiBtn, h("span", { class: "fine" }, aiProv ? `Uses your ${AI[aiProv].label} key. Only the business's public details are sent. Read the line before you send.` : "Want a first draft of this line? Add a free AI key in Settings."));
  const done = c.done || {};
  const step = (key, n, title, ...kids) => h("div", { class: "mstep" + (done[key] ? " done" : ""), "data-step": key }, h("div", { class: "mn" }, h("i", {}, String(n)), title), ...kids);
  const copyBtn = (label, fn) => frees ? lockBtn(label) : gate(h("button", { type: "button", class: "primary", disabled: !a.allowed, onclick: fn }, label));
  $("sheetBody").replaceChildren(
    h("div", { class: "sh-head" }, h("div", {}), h("div", {}, h("h2", { id: "sheetTitle" }, "Email " + l.name), h("div", { class: "fine" }, "Open Gmail or Outlook, then paste once")), h("button", { class: "x", type: "button", "aria-label": "Close", onclick: closeSheet }, "✕")),
    h("div", { class: "tp mail" },
      frees ? h("div", { class: "mlock" }, h("p", {}, h("b", {}, "Your email is written and ready."), " You've used your free email. Pick a plan to copy this one and send it."), h("button", { type: "button", class: "lk", onclick: lockSend }, "See plans")) : null,
      warnBox,
      step("to", 1, "Send to", h("div", { class: "mrow" }, to, copyBtn("Copy", () => copyPart("to", c.to)))),
      step("subj", 2, "Subject", h("div", { class: "mrow" }, subj, copyBtn("Copy", () => copyPart("subj", c.r.subject)))),
      step("body", 3, "The designed email",
        h("iframe", { class: "prev", sandbox: "", title: "Email preview", srcdoc: frame(r.html) }),
        h("div", { class: "mrow" }, copyBtn("Copy email (with design)", () => copyMail()))),
      h("p", { class: "fine" }, "Fastest: tap Open Gmail or Open Outlook. It copies the whole designed email, then opens a new message with the address and subject already filled in. Tap the message body and paste once (Cmd/Ctrl+V, or long-press then Paste on a phone)."),
      h("div", { class: "actions" },
        frees ? lockBtn("Open Gmail") : gate(h("button", { type: "button", class: "primary", disabled: !a.allowed, onclick: () => openCompose("gmail") }, "Open Gmail")),
        frees ? lockBtn("Open Outlook") : gate(h("button", { type: "button", disabled: !a.allowed, onclick: () => openCompose("outlook") }, "Open Outlook")),
        frees ? lockBtn("Outlook.com") : gate(h("button", { type: "button", class: "ghost", disabled: !a.allowed, onclick: () => openCompose("outlookPersonal") }, "Outlook.com"))),
      r.shotUsed || (c.shot === false && shotUrlOf(S.audit[id])) ? h("label", { class: "shotrow" }, (() => { const cb = h("input", { type: "checkbox" }); cb.checked = c.shot !== false; cb.addEventListener("change", () => { c.shot = cb.checked; drawMail(); }); return cb; })(), h("div", {}, "Show how their site looks on a phone in the email", h("span", { class: "fine" }, "The picture loads from HindSited, so it can show the email was opened."))) : null,
      h("label", {}, "Your personal line", per), aiRow,
      r.proof ? h("div", { class: "warn ok" }, "Proof in this email (from HindSited): " + r.proof.issue.plainEnglish) : null,
      h("p", { class: "fine" }, "Why they're getting it: " + r.reason),
      h("div", { class: "actions" },
        sentBtn,
        h("button", { type: "button", class: "ghost", onclick: () => { S.mail = null; drawSheet(); } }, "Back"))));
  syncSent();
  $("sheetBody").querySelector(".x").focus({ preventScroll: true });
}
// the preview in the app loads the phone picture without "?m=e", so only a load from a real email counts as an open
const frame = (html) => `<!doctype html><meta charset="utf-8"><body style="margin:0">${String(html).replace(/(\/shot\/[a-f0-9]{24}\.jpg)\?m=e/g, "$1")}</body>`;
// One tap does two things at once: copies the whole designed email, then opens a compose window with the address and
// subject already filled in. Gmail and Outlook only accept plain text through a link, so the body is left empty and the
// designed email is pasted in once. Both calls start inside the tap, which is what browsers and phones require.
const clipWrite = (r) => {
  if (window.ClipboardItem) return navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([r.html], { type: "text/html" }), "text/plain": new Blob([r.text], { type: "text/plain" }) })]);
  return navigator.clipboard.writeText(r.text);
};
// free accounts: copying and opening Gmail/Outlook go to the plan list (the sheet closes, the plans open on the page)
function lockSend() { closeSheet(); showUpgrade("send"); }
function openCompose(kind) {
  if (isFreeTier() && !giftOk(S.mail && S.mail.id)) return lockSend();
  const c = S.mail; if (!c || !c.a || !c.a.allowed) return;
  useGift(c.id);
  const subject = String(c.r.subject || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const url = kind === "gmail" ? gmailUrl(c.to, subject, "") : outlookUrl(c.to, subject, "", { personal: kind === "outlookPersonal" });
  let p; try { p = clipWrite(c.r); } catch { p = Promise.reject(new Error("blocked")); }
  window.open(url, "_blank", "noopener");
  const name = kind === "gmail" ? "Gmail" : "Outlook";
  p.then(() => { if (S.mail === c) c.sync("body"); toast("Designed email copied. In " + name + ", tap the message body and paste."); })
   .catch(() => { if (S.mail === c) c.sync(""); toast("Couldn't copy automatically. Come back and tap Copy email (with design), then paste."); });
}
async function copyPart(key, text) {
  if (isFreeTier() && !giftOk(S.mail && S.mail.id)) return lockSend();
  const c = S.mail; if (!c || !c.a || !c.a.allowed) return;
  try { await navigator.clipboard.writeText(String(text || "")); c.sync(key); toast("Copied. Paste it into Gmail."); } catch { toast("Copy blocked by the browser. Select the text and copy it."); }
}
async function copyMail() {
  if (isFreeTier() && !giftOk(S.mail && S.mail.id)) return lockSend();
  const c = S.mail; if (!c || !c.a || !c.a.allowed) return;
  useGift(c.id);
  try { await clipWrite(c.r); c.sync("body"); toast("Designed email copied. Paste it into the message body."); } catch { toast("Copy blocked by the browser. Use Open Gmail, then paste."); }
}
function markSent() {
  const c = S.mail, id = c.id, l = S.leads[id], m = S.meta[id] || {};
  if (!c.a.allowed) return;
  S.log.push(consentRecord({ lead: l, enrich: S.enrich[id], email: c.to, assessment: c.a, subject: c.r.subject, profile: profile() }));
  S.meta[id] = { ...m, status: "Emailed", emailCount: (m.emailCount || 0) + 1, emailedAt: new Date().toISOString() };
  pq(async () => { const p = getPipe(); if (!p) return; const rec = await p.get(id), want = Number((S.meta[id] || {}).emailCount) || 1; if (!rec || rec.emails.length < want) { const r = await p.emailSent(id, { ...rulesOf(id), lead: { id, name: l.name } }); if (!r.ok && r.blocked) toast("They unsubscribed. Don't email them again."); } await syncPipeline(); await countPipe(); }).then(() => { if (S.view === "pipe") renderList(); }).catch(() => {});
  save(); rescore(id); renderList(); S.mail = null; drawSheet(); toast(`Logged. ${sentToday()} sent today.`);
}

// ---------- Facebook / Instagram messages: written here, sent by you from your own account (nothing is sent for you)
const dmAssess = (id, network) => assessSocial({ lead: S.leads[id], enrich: S.enrich[id], profile: profile(), meta: S.meta[id] || {}, suppress: S.suppress, targets: [targetOf(id), ...emailsOf(id)], network, policy: policyFor(effectiveMode({ profile: profile(), lead: S.leads[id] }).mode, profile()) });
function dmSection(id, l, en, m) {
  const pres = presenceOf(l, en);
  const rows = ["facebook", "instagram"].map((n) => {
    const url = n === "facebook" ? pres.fb : pres.ig, lab = NETWORKS[n].label, sent = m.social && m.social[n];
    return h("div", { class: "dmrow" }, h("b", {}, lab), " ", url ? link(url, url.replace("https://", "")) : h("span", { class: "fine" }, "no page saved"), sent ? [" ", tag(`Sent ${sent.count}`, "")] : null,
      url ? h("div", { class: "actions" }, h("button", { type: "button", class: "primary", onclick: () => openDm(id, n) }, `Write ${lab} message`)) : null);
  });
  return h("div", { class: "sh-sec" }, h("h3", {}, "Facebook and Instagram"), ...rows,
    !pres.fb && !pres.ig ? h("p", { class: "fine" }, "No page saved yet. Use the search buttons on the Contact tab and paste what you find.") : null,
    h("p", { class: "fine" }, "LazyLeads writes the message and opens their page. You paste and send it from your own account. Nothing is sent for you."));
}
// No website: a one-page sample site built only from what was found (see js/mockup.js). Preview it here or download it to attach or host.
const mockShown = new Set();
function mockupSection(id, l, en) {
  const html = () => buildMockup({ lead: l, enrich: en, profile: profile() });
  const kids = [h("h3", {}, "Website mockup"), h("p", { class: "fine" }, "A one-page sample site using only what's published about them. Anything not found is a marked placeholder. Show it, don't claim it's theirs.")];
  const on = mockShown.has(id);
  kids.push(h("div", { class: "actions" },
    h("button", { type: "button", class: "primary", onclick: () => { if (mockShown.has(id)) mockShown.delete(id); else mockShown.add(id); drawSheet(); } }, on ? "Hide mockup" : "Preview mockup"),
    h("button", { type: "button", onclick: () => {
      const name = String(l.name || "business").replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 60) || "business";
      download(name + " mockup.html", html(), "text/html");
    } }, "Download .html")));
  if (on) kids.push(h("iframe", { class: "prev mock", sandbox: "", title: "Website mockup preview", srcdoc: html() }));
  return h("div", { class: "sh-sec" }, ...kids);
}
function openDm(id, network) { S.open = id; S.mail = { id, dm: network, personal: "", mode: "short", text: null }; openSheet(); drawDm(); }
const dmBuild = (c) => buildSocialMessage({ lead: S.leads[c.id], enrich: S.enrich[c.id] || null, profile: profile(), network: c.dm, personalLine: c.personal, proof: proofFromAudit(S.audit[c.id] || null), followUp: followOf(c.id, c.dm) });
function drawDm() {
  const c = S.mail, id = c.id, l = S.leads[id], lab = NETWORKS[c.dm].label, r = dmBuild(c); c.r = r;
  const a = dmAssess(id, c.dm); c.a = a;
  const body = () => (c.mode === "full" ? r.full : r.short);
  if (c.text == null) c.text = body();
  const ta = h("textarea", { rows: 14, class: "dmtext", "aria-label": `${lab} message` }); ta.value = c.text;
  const count = h("div", { class: "fine" }), gated = [];
  const upd = () => { const n = ta.value.length, lim = r.limit; count.textContent = `${n} characters` + (n > lim ? `. Over ${lab}'s ${lim}-character limit: use the short version or trim it.` : ` of ${lim}.`); count.classList.toggle("bad", n > lim); };
  ta.addEventListener("input", () => { c.text = ta.value; upd(); });
  const modeBtn = (mode, label) => h("button", { type: "button", class: "sm" + (c.mode === mode ? " primary" : ""), "aria-pressed": String(c.mode === mode), onclick: () => { c.mode = mode; c.text = null; drawDm(); } }, label);
  const per = h("textarea", { rows: 2, placeholder: "Optional: one personal line, e.g. “Loved the new patio photos.”" }); per.value = c.personal;
  per.addEventListener("change", () => { c.personal = per.value; c.text = null; drawDm(); });
  const gate = (b) => { gated.push(b); return b; };
  const checks = a.checks.map((y) => h("div", { class: "warn " + (y.level === "block" ? "block" : "") }, y.text));
  $("sheetBody").replaceChildren(
    h("div", { class: "sh-head" }, h("div", {}), h("div", {}, h("h2", { id: "sheetTitle" }, `${lab} message to ${l.name}`), h("div", { class: "fine" }, "Review, copy, then paste it into their page's messages")), h("button", { class: "x", type: "button", "aria-label": "Close", onclick: closeSheet }, "✕")),
    h("div", { class: "tp" }, ...checks,
      h("div", { class: "actions" }, modeBtn("short", "Short first message"), modeBtn("full", "Full message with my work")),
      h("label", {}, "Your personal line", per), h("label", {}, "Message (edit it if you like)", ta), count,
      c.dm === "instagram" ? h("p", { class: "fine" }, "Instagram sends a first message to people who don't follow you as a message request, and it can hold messages with links. The short one has no links on purpose.") : null,
      h("p", { class: "fine" }, "Why they're getting it: " + r.reason),
      h("div", { class: "actions" },
        gate(h("button", { type: "button", class: "primary", disabled: !a.allowed, onclick: copyDm }, "Copy message")),
        gate(h("button", { type: "button", disabled: !a.allowed, onclick: () => { window.open(r.openUrl, "_blank", "noopener"); } }, c.dm === "facebook" ? "Open Messenger" : "Open Instagram page")),
        gate(h("button", { type: "button", class: "lime", disabled: !a.allowed, onclick: markDmSent }, "I sent it")),
        h("button", { type: "button", class: "ghost", onclick: stopDm }, "They asked me to stop"),
        h("button", { type: "button", class: "ghost", onclick: () => { S.mail = null; drawSheet(); } }, "Back"))));
  upd(); $("sheetBody").querySelector(".x").focus({ preventScroll: true });
}
async function copyDm() {
  const c = S.mail; if (!c || !c.a || !c.a.allowed) return;
  try { await navigator.clipboard.writeText(c.text); toast("Copied. Paste it into their messages."); } catch { toast("Copy blocked by the browser. Select the text and copy it."); }
}
function markDmSent() {
  const c = S.mail, id = c.id, l = S.leads[id], m = S.meta[id] || {}, n = c.dm; if (!c.a.allowed) return;
  const prev = (m.social && m.social[n]) || { count: 0 };
  S.log.push({ type: "social", network: n, email: "", business: l.name, basis: `Public ${NETWORKS[n].label} business page`, sourceUrl: c.r.profileUrl, sentAt: new Date().toISOString(), subject: "", sender: `${profile().name}, ${profile().business}`, address: profile().address, law: effectiveMode({ profile: profile(), lead: l }).law, country: (l.country || "ca").toUpperCase() });
  S.meta[id] = { ...m, social: { ...(m.social || {}), [n]: { count: prev.count + 1, at: new Date().toISOString() } } };
  if (normStatus(m.status) === "New") S.meta[id].status = "Emailed"; // any outreach counts as contacted, so the status list and pipeline agree
  const want = S.meta[id].social[n].count;
  pq(async () => { const p = getPipe(); if (!p) return; const rec = await p.get(id); if (!rec || (rec.social || []).filter((x) => x.network === n).length < want) { const r = await p.socialSent(id, { network: n, ...rulesOf(id), lead: { id, name: l.name } }); if (!r.ok && r.blocked) toast("They unsubscribed, so this isn't in your pipeline."); } })
    .catch(() => {}).then(() => countPipe()).then(() => { if (S.view === "pipe") renderList(); });
  save(); rescore(id); renderList(); S.mail = null; drawSheet(); toast(`Logged. ${NETWORKS[n].label} message ${prev.count + 1} sent.`);
}
function stopDm() {
  const c = S.mail, id = c.id, l = S.leads[id], url = c.r.profileUrl;
  if (url && !S.suppress.includes(url.toLowerCase())) S.suppress.push(url.toLowerCase());
  S.log.push(unsubscribeRecord({ lead: l, email: "", law: effectiveMode({ profile: profile(), lead: l }).law, honourBy: optOutDeadline().toISOString().slice(0, 10) }));
  S.meta[id] = { ...(S.meta[id] || {}), status: "Unsubscribed" };
  save(); rescoreAll(); renderList(); S.mail = null; drawSheet(); toast("Done. You won't be offered to message them again."); pipeSync().then(() => { if (S.view === "pipe") renderList(); });
}

// ---------- settings + sender profile (with live preview)
const parseLines = (t, withDesc) => String(t || "").split("\n").map((x) => x.trim()).filter(Boolean).map((x) => { const [name, url, ...d] = x.split("|").map((p) => p.trim()); return withDesc ? { name: name || "", url: url || "", blurb: d.join(" | ") } : { name: name || "", url: url || "" }; });
const toLines = (arr, withDesc) => (arr || []).map((w) => [w.name, w.url, withDesc ? w.blurb || "" : null].filter((x) => x != null).join(" | ").replace(/( \| )+$/, "")).join("\n");
function openSettings(first) {
  openSheet(); $("sheet").querySelector(".panel").classList.add("wide"); const p = { ...profile() }; const f = {};
  const inp = (k, label, ph, type = "text") => { const i = h("input", { type, placeholder: ph || "", autocomplete: "off" }); i.value = p[k] || ""; i.addEventListener("input", () => { p[k] = i.value; prev(); }); f[k] = i; return h("label", {}, label, i); };
  const area = (k, label, ph, rows = 3, get = (x) => x || "", set = (v) => v) => { const t = h("textarea", { rows, placeholder: ph || "" }); t.value = get(p[k]); t.addEventListener("input", () => { p[k] = set(t.value); prev(); }); f[k] = t; return h("label", {}, label, t); };
  const off = h("select", {}, OFFERS.map((o) => h("option", { value: o.id }, o.label))); off.value = p.offerId; off.addEventListener("change", () => { p.offerId = off.value; prev(); });
  // where you send from + which rules to apply (compliance.js decides what is actually enforced for each email)
  const pick = (k, label, opts, note) => { const sel = h("select", {}, opts.map(([v, t]) => h("option", { value: v }, t))); sel.value = String(p[k] ?? opts[0][0]); sel.addEventListener("change", () => { p[k] = k === "usTouches" ? Number(sel.value) : sel.value; regionNote(); prev(); }); return h("label", {}, label, sel, note ? h("span", { class: "fine" }, note) : null); };
  const regionNoteEl = h("p", { class: "fine", "aria-live": "polite" });
  const regionNote = () => { const ca = effectiveMode({ profile: p, lead: { country: "ca" } }), us = effectiveMode({ profile: p, lead: { country: "us" } }), pol = policyFor(us.mode, p);
    regionNoteEl.textContent = `Canadian businesses: ${ca.law}. U.S. businesses: ${us.law}. Follow-ups: up to ${pol.maxTouches} emails each for U.S. businesses, ${policyFor("CA_CASL", p).maxTouches} for Canadian ones. Those caps are LazyLeads policy, not law. ${senderCountry(p) === "ca" ? "You send from Canada, so CASL covers every email you send, even to the U.S." : ""}`; };
  const regionBox = h("div", { class: "sh-sec" }, h("h3", {}, "Where you send from"),
    pick("senderCountry", "Your country", [["", "Work it out from my address"], ["ca", "Canada"], ["us", "United States"]]),
    pick("regionMode", "Rules for U.S. businesses", [["CA_CASL", "Canadian rules everywhere (strictest)"], ["US_CANSPAM", "U.S. rules (CAN-SPAM)"]]),
    pick("usTouches", "Emails per U.S. business", US_TOUCH_CHOICES.map((n) => [n, `${n} emails (a first email, then follow-ups)`])), regionNoteEl);
  regionNote();
  const hex = h("input", { placeholder: "#0b1020", "aria-label": "Brand colour hex code", maxlength: "7", autocomplete: "off", spellcheck: "false" }); hex.value = p.accent || "";
  const cp = h("input", { type: "color", class: "cpick", "aria-label": "Pick a brand colour" });
  const swBox = h("div", { class: "sw" }), brandBox = h("div", { class: "bprev" }), contrastEl = h("div", { class: "fine", "aria-live": "polite" });
  const setAccent = (c, typed) => { p.accent = c; if (!typed) hex.value = c; sw(); prev(); };
  hex.addEventListener("input", () => { const n = normHex(hex.value); setAccent(n || hex.value.trim(), true); });
  hex.addEventListener("change", () => { const n = normHex(hex.value); if (n) { hex.value = n; setAccent(n); } });
  cp.addEventListener("input", () => setAccent(cp.value));
  // shows the colour the way the email will: header colour with the logo (or business name) straight on it, and a button
  const brandPrev = () => {
    const ok = hexOk(p.accent), bg = ok ? p.accent : "#0b1020", fg = textOn(bg), ratio = contrast(bg, fg);
    brandBox.style.background = bg; brandBox.style.color = fg;
    const mark = /^https:\/\//.test(p.logoUrl || "") ? h("img", { src: p.logoUrl, alt: "Your logo", referrerpolicy: "no-referrer", onerror: (e) => e.target.replaceWith(h("b", {}, p.business || "Your business")) }) : h("b", {}, p.business || "Your business");
    brandBox.replaceChildren(mark, h("span", { class: "bbtn", style: `background:${fg};color:${bg}` }, "Button"));
    contrastEl.textContent = !ok ? "Type a colour like #0f766e, or pick one above." : ratio >= 4.5 ? `Text on this colour is easy to read (${ratio.toFixed(1)}:1).` : `Text on this colour is hard to read (${ratio.toFixed(1)}:1). Try a darker or lighter one.`;
    contrastEl.className = "fine" + (ok && ratio < 4.5 ? " bad" : "");
  };
  const sw = () => { swBox.replaceChildren(...SWATCHES.map(([c, n]) => h("button", { type: "button", style: `background:${c};border-color:${c}`, title: n, "aria-label": n, "aria-pressed": String((p.accent || "").toLowerCase() === c), onclick: () => setAccent(c) }))); if (hexOk(p.accent)) cp.value = p.accent.toLowerCase(); brandPrev(); }; sw();
  const att = h("input", { type: "checkbox" }); att.checked = !!p.attested; att.addEventListener("change", () => { p.attested = att.checked; p.attestedAt = att.checked ? new Date().toISOString() : null; prev(); });
  const status = h("div", {}), frameEl = h("iframe", { class: "prev", sandbox: "", title: "Live email preview" });
  const supp = h("textarea", { rows: 4, placeholder: "One per line: an email, a domain, or a website" }); supp.value = S.suppress.join("\n");
  function prev() {
    if (typeof noteHint === "function") noteHint();
    brandPrev(); // the logo link or business name may have changed
    const pr = profileProblems(p); status.replaceChildren(pr.length ? h("div", { class: "warn" }, h("b", {}, "Still needed: "), pr.map((x) => x.text).join("; ")) : h("div", { class: "warn ok" }, "Profile complete. You can email."));
    clearTimeout(prev.t); prev.t = setTimeout(() => {
      const lead = { id: "sample", name: "Maple Leaf Bakery", catId: "bakery", catLabel: "Bakeries & pastry shops", city: "Guelph", website: "", email: "hello@mapleleafbakery.ca" };
      const sc = scoreLead(lead, null, { now: new Date(), general: !offerById(p.offerId).scan });
      try { frameEl.srcdoc = frame(buildEmail({ lead, enrich: null, scored: sc, profile: { ...p, name: p.name || "Your Name", business: p.business || "Your Business" }, to: [lead.email], now: new Date() }).html); } catch { /* keep last preview */ }
    }, 200);
  }
  const hint = offerById(p.offerId);
  // --- autofill from the sender's own website
  const urlIn = h("input", { type: "url", placeholder: "yourbusiness.ca", autocomplete: "url", inputmode: "url", "aria-label": "Your website address" }); urlIn.value = p.website || "";
  const found = h("div", { class: "found", "aria-live": "polite" }); const logoPrev = h("div", { class: "logo-prev" });
  const showLogo = () => { logoPrev.replaceChildren(); if (/^https:\/\//.test(p.logoUrl || "")) logoPrev.append(h("img", { src: p.logoUrl, alt: "Your logo", referrerpolicy: "no-referrer", onerror: (e) => { e.target.replaceWith(h("span", { class: "fine" }, "Logo link didn't load. Paste a different one below.")); } })); };
  const setF = (k, v) => { p[k] = v; if (f[k]) f[k].value = v; };
  const pull = h("button", { type: "button", class: "lime", onclick: async () => {
    const v = urlIn.value.trim(); if (!v) { found.textContent = "Type your website address first."; return; }
    pull.disabled = true; pull.textContent = "Reading your site…"; found.textContent = "";
    try {
      const r = await fetch("/api/ll-brand", { method: "POST", headers: headers(), body: JSON.stringify({ url: v }) }); const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Couldn't read that site (${r.status}).`);
      if (j.status !== "ok") throw new Error(j.status === "bad_url" ? "That doesn't look like a website address." : "Couldn't open that site. Check the address, or fill the fields in by hand.");
      const got = [];
      const fillIf = (k, v2, label) => { if (v2 && !String(p[k] || "").trim()) { setF(k, v2); got.push(label); } };
      setF("website", j.website); fillIf("business", j.business, "business name"); fillIf("name", j.name, "your name"); fillIf("email", j.email, "email"); fillIf("phone", j.phone, "phone"); fillIf("address", j.address, "address"); fillIf("tagline", j.tagline, "tagline");
      if (j.logoUrl) { setF("logoUrl", j.logoUrl); got.push("logo"); showLogo(); }
      if (j.accent) { p.accent = j.accent; hex.value = j.accent; sw(); got.push("brand colour"); }
      if (j.offerId && p.offerId === "web" && !p.pitch) { p.offerId = j.offerId; off.value = j.offerId; got.push("offer type"); }
      if (!(p.work || []).length) { p.work = [{ name: j.business || hostOf(j.website), url: j.website, blurb: j.tagline || "" }]; got.push("your site in the work list"); }
      { // sites your own site links to as your work: only ones not already in your list are added, nothing you wrote is changed or removed
        const key = (u) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };
        const have = new Set((p.work || []).map((w) => key(w.url)));
        const add = []; for (const w of Array.isArray(j.work) ? j.work : []) { if (add.length + (p.work || []).length >= 12) break; if (!w || !w.name || !/^https:\/\//i.test(w.url || "") || have.has(key(w.url))) continue; have.add(key(w.url)); add.push({ name: String(w.name).slice(0, 60), url: w.url, blurb: String(w.blurb || "").slice(0, 160) }); }
        if (add.length) { p.work = [...(p.work || []), ...add]; got.push(`${add.length} site${add.length === 1 ? "" : "s"} you've built`); }
        if (f.work) f.work.value = toLines(p.work, true);
      }
      const miss = []; if (!j.logoUrl) miss.push(j.logoNote || "logo"); if (!j.accent) miss.push("brand colour"); if (!j.email) miss.push("email"); if (!j.address) miss.push("mailing address");
      found.replaceChildren(...[h("div", { class: "warn ok" }, got.length ? "Found: " + got.join(", ") + "." : "Nothing new to fill in."), miss.length ? h("div", { class: "warn" }, "Couldn't find: " + miss.join("; ") + ". Add by hand below.") : null].filter(Boolean));
      prev();
    } catch (e) { found.replaceChildren(h("div", { class: "warn block" }, String(e.message || e))); }
    finally { pull.disabled = false; pull.textContent = "Pull my details"; }
  } }, "Pull my details");
  urlIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); pull.click(); } });
  // "tell me when they open it" (HindSited report sent through LazyLeads) + optional AI key. Both explained plainly.
  const openChk = h("input", { type: "checkbox" }); openChk.checked = p.notifyOpen !== false;
  const openHint = h("p", { class: "fine", "aria-live": "polite" });
  function noteHint() { openHint.textContent = !openChk.checked ? "Off. You won't be told when a report you sent is opened." : isEmailAddr(p.email) ? `On. We email ${String(p.email).trim()} once when the business opens the report you sent. Nothing else about them is shared.` : "On, but add your reply-to email above first. That's where the one email goes."; }
  openChk.addEventListener("change", () => { p.notifyOpen = openChk.checked; noteHint(); });
  const openBox = h("div", { class: "sh-sec" }, h("h3", {}, "Tell me when they open it"),
    h("label", { class: "chk" }, openChk, "Email me once when a business opens the website report I sent"), openHint,
    h("p", { class: "fine" }, "Works only for reports sent through LazyLeads. You hear about the first open only, with no device, location or visit count. If it's off, report links carry nothing that points back to you."));
  // weekly fresh-leads email (Starter, Growth, Pro and owner). Double opt-in: the address gets a confirmation link before anything is sent.
  const wkBox = h("div", { class: "sh-sec" }, h("h3", {}, "Weekly email: new leads"), h("p", { class: "fine" }, "Loading…"));
  (async () => {
    const call = async (body) => { const r = await fetch("/api/ll-digest", { method: "POST", headers: headers(), body: JSON.stringify(body) }).catch(() => null); const j = r ? await r.json().catch(() => ({})) : {}; return { ok: !!(r && r.ok), j }; };
    const draw = async (note) => {
      const { ok, j } = await call({ action: "get" });
      if (!ok) { wkBox.replaceChildren(h("h3", {}, "Weekly email: new leads"), h("p", { class: "fine" }, "Couldn't load this right now.")); return; }
      if (!j.eligible) { wkBox.replaceChildren(h("h3", {}, "Weekly email: new leads"), h("p", { class: "fine" }, "Every Monday we email you the best businesses from your search that you haven't been shown before. It comes with Starter, Growth and Pro.")); return; }
      const mail = h("input", { type: "email", autocomplete: "email", placeholder: "you@example.com", "aria-label": "Email for the weekly email" }); mail.value = j.email || (isEmailAddr(p.email) ? p.email.trim() : "");
      const msg = h("p", { class: "fine", "aria-live": "polite" }, note || "");
      const mine = S.lastSearch ? S.lastSearch.plan.label + " near " + String(S.lastSearch.place.label || "").split(",")[0] : "";
      const on = j.enabled;
      const state = on ? (j.confirmed ? `On. Mondays to ${j.email}, from "${j.label}" near ${String(j.place).split(",")[0]}. Only businesses you haven't been shown before.` : `Waiting for you to confirm. We emailed ${j.email}; tap the link in it to start.`) : "Off. Every Monday we email the best businesses from your search that you haven't been shown before. Nothing is sent to them.";
      const go = h("button", { type: "button", class: "sm primary", onclick: async () => {
        go.disabled = true; const r = await call({ action: "enable", email: mail.value.trim(), request: S.lastSearch || undefined }); go.disabled = false;
        if (!r.ok) { msg.textContent = r.j.error || "Couldn't turn it on."; return; }
        draw(r.j.confirmed ? "Saved." : "Check your inbox and tap the confirmation link."); } }, on ? "Update" : "Email me new leads every Monday");
      const stop = on ? h("button", { type: "button", class: "sm", onclick: async () => { await call({ action: "disable" }); draw("Stopped."); } }, "Stop") : null;
      wkBox.replaceChildren(h("h3", {}, "Weekly email: new leads"), h("p", { class: "fine" }, state), h("label", {}, "Send it to", mail),
        h("p", { class: "fine" }, mine ? `Uses your latest search: ${mine}.` : on ? "Uses the search you saved when you turned it on. Run a new search and press Update to change it." : "Run a search first, then come back and turn this on for it."),
        h("div", { class: "actions" }, go, stop), msg);
    };
    draw();
  })();
  const aiKeys = keyStore(localStorage, acctKey());
  const aiNote = h("p", { class: "fine", "aria-live": "polite" });
  const aiRows = AI_IDS.map((pid) => {
    const P = AI[pid], inp2 = h("input", { type: "password", autocomplete: "off", spellcheck: "false", placeholder: P.keyHint, "aria-label": P.label + " key" });
    const state = h("span", { class: "fine" }), row = h("div", { class: "airow2" });
    const draw = () => { const k = aiKeys.get(pid); state.textContent = k ? `Saved: ${maskKey(k)}` : "No key saved"; row.replaceChildren(h("b", {}, P.label), state, ...(k ? [h("button", { type: "button", class: "sm danger", onclick: () => { aiKeys.clear(pid); if (p.aiProvider === pid) p.aiProvider = ""; draw(); drawPref(); } }, "Remove key")] : [inp2, h("button", { type: "button", class: "sm", onclick: () => { if (!validKey(pid, inp2.value)) { aiNote.textContent = `That doesn't look like a ${P.label} key. ${P.keyHint}.`; return; } if (!aiKeys.set(pid, inp2.value)) { aiNote.textContent = "Your browser wouldn't save the key."; return; } inp2.value = ""; aiNote.textContent = ""; draw(); drawPref(); } }, "Save key"), link(P.getKeyUrl, "Get a free key", { class: "fine" })])); };
    draw(); return row;
  });
  const prefSel = h("select", { "aria-label": "Which AI to use" }), prefBox = h("label", {}, "Use");
  prefSel.addEventListener("change", () => { p.aiProvider = prefSel.value; });
  function drawPref() { const have = AI_IDS.filter((x) => aiKeys.get(x)); prefSel.replaceChildren(...have.map((x) => h("option", { value: x }, AI[x].label))); prefSel.value = have.includes(p.aiProvider) ? p.aiProvider : (have[0] || ""); if (have.length) p.aiProvider = prefSel.value; prefBox.replaceChildren("Use", prefSel); prefBox.classList.toggle("hidden", have.length < 2); }
  drawPref(); noteHint();
  const aiBox = h("div", { class: "sh-sec" }, h("h3", {}, "AI help for your personal line (optional)"),
    h("p", { class: "fine" }, "Paste your own free Gemini or Groq key. It stays in this browser and requests go straight from your browser to Google or Groq, never through LazyLeads. It drafts one opening line from the business's public details. It never touches your subject, address or opt-out line."),
    ...aiRows, prefBox, aiNote);
  const magic = h("div", { class: "magic" }, h("h3", {}, "Start with your website"), h("p", { class: "fine" }, "We'll pull your logo, brand colours, contact details and address from it. Check what we found, then adjust anything."), h("div", { class: "magic-row" }, urlIn, pull), found, logoPrev);
  showLogo();
  $("sheetBody").replaceChildren(
    h("div", { class: "sh-head" }, h("div", {}), h("div", {}, h("h2", { id: "sheetTitle" }, first ? "Set up your email" : "Settings"), h("div", { class: "fine" }, first ? "Two minutes. Your emails will look like the preview." : "Your sender profile and preferences")), h("button", { class: "x", type: "button", "aria-label": "Close", onclick: closeSheet }, "✕")),
    h("div", { class: "tp" }, magic, h("div", { class: "prof-grid" },
      h("div", {},
        h("h3", {}, "Who's sending"), inp("name", "Your name", "Sam Rivera"), inp("business", "Business name", "Rivera Photo"), inp("email", "Reply-to email", "sam@riveraphoto.ca", "email"), inp("phone", "Phone (optional)", ""), inp("website", "Website (optional)", "https://"),
        h("label", {}, "Mailing address (required by CASL and CAN-SPAM)", (() => { const i = h("input", { placeholder: "123 King St W, Toronto, ON M5H 1A1", autocomplete: "off" }); i.value = p.address || ""; i.addEventListener("input", () => { p.address = i.value; prev(); }); return i; })()),
        regionBox,
        h("h3", { class: "sec" }, "What you offer"), h("label", {}, "Type", off),
        area("pitch", "Your pitch (optional)", "Leave blank to use a ready-made one. Blank line = new paragraph. Use {business} {city} {category}.", 4),
        area("bullets", "Bullet points (optional, one per line)", "", 3),
        inp("ctaLabel", "Button text", "Reply to this email"), inp("ctaUrl", "Button link (optional, https://)", "https://calendly.com/you"),
        h("h3", { class: "sec" }, "Look"), h("div", { class: "cpick-wrap" }, h("span", { class: "lbl" }, "Brand colour (email header and buttons)"), h("div", { class: "cprow" }, cp, hex), swBox, brandBox, contrastEl), inp("logoUrl", "Logo link (optional, https://…png)", "https://"),
        area("work", "Your work (one per line: Name | https://link | short description)", "Smith Bakery site | https://smithbakery.ca | Site and photos", 4, (a) => toLines(a, true), (v) => parseLines(v, true)),
        area("cases", "Case studies (Name | https://link)", "", 3, (a) => toLines(a, false), (v) => parseLines(v, false)),
        h("div", { class: "sh-sec" }, h("label", { class: "chk", style: "margin:0" }, att, "I'll only email businesses that publish their address, I'll honour opt-outs within 10 business days (CASL and CAN-SPAM), and what I offer is relevant to them."))),
      h("div", {}, h("h3", {}, "Live preview"), status, frameEl, h("p", { class: "fine" }, "Sample business shown. Real emails use what's found on each business's site."))),
      openBox, aiBox,
      wkBox,
      h("div", { class: "sh-sec" }, h("h3", {}, "Do not contact"), h("p", { class: "fine" }, "Anyone here is blocked from every email, now and later."), supp),
      h("div", { class: "actions" }, isOwnerRole() ? h("a", { class: "btn", href: "/admin/" }, "Admin") : null,
        h("button", { type: "button", onclick: () => { S.cred = null; store.del("cred"); closeSheet(); showGate(); } }, "Sign out"),
        h("button", { type: "button", class: "danger", onclick: () => { if (!confirm("Delete all saved businesses, notes and scans from this browser? Your profile and consent log stay.")) return; S.leads = {}; S.enrich = {}; S.meta = {}; S.ids = []; S.scores = {}; save(); pq(async () => { const p = getPipe(); if (p) await p.clear(); await countPipe(); }).catch(() => {}); renderList(); $("results").classList.add("hidden"); closeSheet(); } }, "Clear saved leads")),
      h("p", { class: "fine" }, `Offer: ${hint.label}. LazyLeads is a tool, not legal advice.`)),
    h("div", { class: "quick" }, h("button", { type: "button", onclick: closeSheet }, "Close"), h("button", { type: "button", class: "lime", id: "saveSet", onclick: () => {
        S.profile = p; store.set("profile", p);
        S.suppress = supp.value.split("\n").map((x) => x.trim().toLowerCase()).filter(Boolean); save(); rescoreAll(); renderList(); closeSheet(); toast(profileProblems(p).length ? "Saved. Profile still incomplete." : "Saved.");
      } }, "Save")));
  prev();
}

// Export chooser: the basic list plus the CRM / audit layouts in crm-export.js. Exports what's shown (filters apply).
function openExport() {
  const ids = visibleIds(); if (!ids.length) { toast("Nothing to export in this view."); return; }
  const records = ids.map((id) => ({ lead: S.leads[id], score: S.scores[id], enrich: S.enrich[id] || null, meta: S.meta[id] || {}, audit: S.audit[id] || null,
    emails: emailsOf(id), phone: phoneOf(id), suppressed: isSuppressed(emailsOf(id)[0] || "", targetOf(id), suppressSet()),
    log: S.log.filter((r) => r.business === S.leads[id].name && (!r.email || emailsOf(id).map((e) => e.toLowerCase()).includes(String(r.email).toLowerCase()))) }));
  const pick = (presetId) => { const out = crmCsv(presetId, records); download(out.filename, out.text); toast(`Exported ${out.count}${out.skipped ? `. Left out ${out.skipped} on your do-not-contact list` : ""}.`); closeSheet(); };
  S.open = null; openSheet();
  $("sheetBody").replaceChildren(
    h("div", { class: "sh-head" }, h("div", {}), h("div", {}, h("h2", { id: "sheetTitle" }, "Export CSV"), h("div", { class: "fine" }, `${ids.length} business${ids.length === 1 ? "" : "es"} in this view`)), h("button", { class: "x", type: "button", "aria-label": "Close", onclick: closeSheet }, "✕")),
    h("div", { class: "tp" },
      h("div", { class: "actions col" },
        h("button", { type: "button", class: "primary", onclick: () => pick("full") }, CSV_PRESETS.full.label),
        h("button", { type: "button", onclick: () => pick("hubspot") }, CSV_PRESETS.hubspot.label),
        h("button", { type: "button", onclick: () => pick("pipedrive") }, CSV_PRESETS.pipedrive.label),
        h("button", { type: "button", onclick: () => pick("zoho") }, CSV_PRESETS.zoho.label),
        h("button", { type: "button", class: "ghost", onclick: () => { exportCsv(); closeSheet(); } }, "Basic list (as before)")),
      h("p", { class: "fine" }, "CRM files leave out anyone who unsubscribed or is on your do-not-contact list. The Full Audit file keeps them, marked, as your record.")));
  $("sheetBody").querySelector(".x").focus({ preventScroll: true });
}
function exportCsv() {
  const head = ["Score", "Tier", "Business", "Category", "Type", "Email", "Phone", "Website", "City", "Province", "Facebook", "Instagram", "People", "Status", "Best move", "Notes"];
  const rows = visibleIds().map((id) => { const l = S.leads[id], s = S.scores[id], en = S.enrich[id], m = S.meta[id] || {}; return [s.total, s.tier, l.name, l.catLabel, s.trackLabel, emailsOf(id).join("; "), phoneOf(id), (en && en.finalUrl) || l.website, l.city, l.province, (en && en.socials && en.socials.facebook) || l.facebook, (en && en.socials && en.socials.instagram) || l.instagram, ((en && en.people) || []).map((p) => p.name).join("; "), m.status || "New", s.bestMove.label, m.notes || ""]; });
  download("lazyleads.csv", csv(head, rows));
}

// ---------- boot
function init() {
  initForm();
  $("gateForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const v = $("gateIn").value.trim(); if (!v) return;
    $("gateMsg").textContent = "Checking…"; $("gateMsg").className = "msg";
    try { await enter({ kind: /^LL-/i.test(v) ? "code" : "key", value: /^LL-/i.test(v) ? v.toUpperCase() : v }); } catch (err) { showGate(String(err.message)); }
  });
  $("btnSettings").onclick = () => openSettings(false);
  $("btnWork").onclick = () => ($("work").classList.contains("hidden") ? openWork() : closeWork()); $("workClose").onclick = () => closeWork(); $("workBack").onclick = () => closeWork(); document.addEventListener("keydown", trapWork);
  $("btnEnrichAll").onclick = enrichVisible; $("btnStop").onclick = () => { S.stop = true; };
  $("btnCsv").onclick = openExport;
  $("btnLog").onclick = () => { if (!S.log.length) { toast("Nothing logged yet."); return; } download("lazyleads-consent-log.csv", csv(CONSENT_HEAD, S.log.map(consentRow))); };
  $("sheet").addEventListener("click", (e) => { if (e.target === $("sheet")) closeSheet(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("sheet").classList.contains("hidden")) closeSheet(); });
  const qs = new URLSearchParams(location.search), fromMail = (qs.get("code") || "").trim().toUpperCase();
  if (/^LL-[A-Z0-9-]{4,24}$/.test(fromMail)) { // arrived from the invite email: fill the code in and sign in, then tidy the address bar
    qs.delete("code"); history.replaceState(null, "", location.pathname + (qs.toString() ? "?" + qs : "") + location.hash);
    $("gateIn").value = fromMail; $("gateMsg").textContent = "Checking…"; $("gateMsg").className = "msg";
    enter({ kind: "code", value: fromMail }).catch((err) => showGate(String(err.message)));
  } else if (S.cred) enter(S.cred).catch((err) => showGate(/Failed to fetch|NetworkError/i.test(err.message) ? "Couldn't reach the server. Check your connection." : err.message));
  else showGate();
}
init();
window.__LL = { S, runSearch, openCard, enter }; // handy for tests

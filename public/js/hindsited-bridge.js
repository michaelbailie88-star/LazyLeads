// LazyLeads <-> HindSited bridge (browser side).
// Gets HindSited's mini-audit for a prospect through LazyLeads' own server (/api/ll-audit, which holds the
// shared secret), and draws the "What's costing them customers" list on the prospect card.
// The results are saved by app.js in the account's own browser storage (S.audit), never on our server.

export const AUDIT_TTL_MS = 24 * 3600 * 1000;      // matches HindSited's cache: older proof gets re-checked
export const SPEED_POLL_MS = [20000, 45000];       // Google's speed test finishes in the background; ask again at these times
export const SPEED_GIVE_UP_MS = 10 * 60 * 1000;    // after this, stop waiting for a speed score
export const MAX_BADGES = 3;
const HS_LINK = /^https:\/\/(?:www\.)?hindsited\.com\//i;

export const auditFresh = (a, now = Date.now()) => !!(a && a.savedAt && now - a.savedAt < AUDIT_TTL_MS);
export const waitingForSpeed = (a, now = Date.now()) => !!(a && a.speedPending && a.savedAt && now - a.savedAt < SPEED_GIVE_UP_MS);
// partner:false removes the Hot Lead code (the "lp" part), so a report link made while the alert was on stops alerting once it is switched off.
export function fullScanLink(a, { partner = true } = {}) {
  if (!a || typeof a.fullScanUrl !== "string" || !HS_LINK.test(a.fullScanUrl)) return "";
  if (partner) return a.fullScanUrl;
  try { const u = new URL(a.fullScanUrl); u.searchParams.delete("lp"); return u.toString(); } catch { return a.fullScanUrl; }
}

// Calls /api/ll-audit. Returns {ok, audit, quota} or {ok:false, status, error}.
export async function fetchAudit(url, { headers = {}, fetcher = fetch, now = Date.now(), notify = "", biz = "", market = null } = {}) {
  let r, j;
  try { r = await fetcher("/api/ll-audit", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ url, ...(notify ? { notify, biz } : {}), ...(market && market.city && market.cat ? { market } : {}) }) }); j = await r.json().catch(() => ({})); }
  catch { return { ok: false, status: 0, error: "Couldn't reach the server. Check your connection." }; }
  if (!r.ok) {
    const error = r.status === 401 || r.status === 403 ? "Your code isn't valid any more." : r.status === 429 ? (j.error || "No scans left this month.") : (j && j.error) || `HindSited check failed (${r.status}).`;
    return { ok: false, status: r.status, error, quota: j && j.quota };
  }
  const { quota, charged, ...audit } = j || {};
  audit.savedAt = now;
  return { ok: true, audit, quota: quota || null, charged: !!charged };
}

// Keeps a waiting speed score from being lost when a re-check comes back from cache before Google is done.
export function mergeAudit(prev, next) {
  if (!prev || !next) return next || prev || null;
  if (next.mobileSpeedScore == null && prev.mobileSpeedScore != null && prev.checkedAt === next.checkedAt) return { ...next, mobileSpeedScore: prev.mobileSpeedScore, speedPending: false };
  return next;
}

export function speedText(score) {
  if (score == null) return "";
  return score < 50 ? `Slow on phones (${score}/100)` : score < 75 ? `Could be faster on phones (${score}/100)` : `Fast on phones (${score}/100)`;
}
// The few most important findings, worded for the card.
export function badges(a, max = MAX_BADGES) {
  if (!a || !Array.isArray(a.topIssues)) return [];
  return a.topIssues.slice(0, max).map((i) => ({ label: i.plainEnglish, severity: i.severity === "high" || i.severity === "medium" ? i.severity : "low", hook: i.emailHook, evidence: i.evidence || "" }));
}
// The short preview shown on each business in the list: {tone, text} or null when HindSited hasn't checked them.
// tone: high | medium | low | good | warn (drives the colour). Text is always plain, never markup.
export function previewOf(a, now = Date.now()) {
  if (!a) return null;
  if (a.reachable === false) return { tone: "warn", text: "Their site didn't load for HindSited. Check it by hand." };
  const n = a.issueCount || (a.topIssues || []).length, top = badges(a, 1)[0];
  const speed = a.mobileSpeedScore != null ? `Phone speed ${a.mobileSpeedScore}/100` : waitingForSpeed(a, now) ? "Phone speed coming" : "";
  const head = n && top ? `${n} problem${n === 1 ? "" : "s"}: ${top.label}` : n ? `${n} problem${n === 1 ? "" : "s"} found` : "No major problems on their homepage";
  const looks = a.looks ? `Looks ${a.looks.score}/100` : "";
  return { tone: n && top ? top.severity : n ? "low" : "good", text: [head, speed, looks].filter(Boolean).join(" · ") };
}
// One line under the heading: what was checked and when.
export function summaryLine(a, now = Date.now()) {
  if (!a) return "";
  if (a.reachable === false) return "Their site didn't load for HindSited.";
  const n = a.issueCount || (a.topIssues || []).length;
  const parts = [n ? `${n} problem${n === 1 ? "" : "s"} found on their homepage` : "No problems found on their homepage"];
  if (a.mobileSpeedScore != null) parts.push(speedText(a.mobileSpeedScore).toLowerCase());
  else if (waitingForSpeed(a, now)) parts.push("phone speed score still coming");
  if (a.thinHtml) parts.push("their page is built by scripts, so some checks need the full audit");
  return parts.join(" · ") + ".";
}

// Draws the section with the page's own safe element builder (h) and link helper, so scraped text only ever
// reaches the page as text. state: undefined | "loading" | {error}. onRun(force): starts or refreshes the check.
export function renderAudit(a, { h, link, state, onRun, now = Date.now() }) {
  const kids = [h("h3", {}, "What's costing them customers")];
  if (state === "loading") kids.push(h("div", { class: "stat-line" }, "Checking their site with HindSited…"));
  else if (state && state.error) kids.push(h("div", { class: "stat-line err" }, h("span", {}, "HindSited check failed: " + state.error), h("button", { type: "button", class: "sm", onclick: () => onRun(true) }, "Retry")));
  if (!a) {
    if (state !== "loading" && !(state && state.error)) kids.push(h("div", { class: "stat-line" }, h("span", {}, "No HindSited proof yet."), h("button", { type: "button", class: "sm primary", onclick: () => onRun(false) }, "Get HindSited proof")));
    return h("div", { class: "sh-sec hs-proof" }, kids);
  }
  kids.push(h("p", { class: "fine" }, summaryLine(a, now)));
  const list = badges(a);
  if (list.length) kids.push(h("div", { class: "hs-badges" }, list.map((b) => h("div", { class: "hs-badge " + b.severity, title: b.hook }, h("span", { class: "hs-sev" }, b.severity === "high" ? "Fix now" : b.severity === "medium" ? "Fix soon" : "Worth fixing"), h("span", {}, b.label)))));
  else if (a.reachable !== false) kids.push(h("div", { class: "find good" }, "HindSited found nothing major on their homepage."));
  if (a.looks) kids.push(h("div", { class: "hs-looks" }, h("b", {}, "How their site looks: " + a.looks.score + "/100 · " + a.looks.label), a.looks.issues && a.looks.issues.length ? h("span", {}, " " + a.looks.issues.join(" · ")) : null));
  const full = fullScanLink(a);
  kids.push(h("div", { class: "actions" },
    full ? link(full, "Run Full 25-Page Mobile Audit on HindSited →", { class: "btn sm primary" }) : null,
    h("button", { type: "button", class: "sm", disabled: state === "loading", onclick: () => onRun(true) }, auditFresh(a, now) ? "Check again" : "Re-check (older than a day)")));
  return h("div", { class: "sh-sec hs-proof" }, kids);
}

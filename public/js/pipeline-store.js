// Mini-CRM pipeline, kept in the browser's own IndexedDB (one database per account, so accounts never mix and nothing
// goes to our server). Five stages, in order:
//   Found -> Email 1 Sent -> Follow-Up Ready -> Replied -> Won/Closed
// "Email 1 Sent" means outreach has gone out and we're waiting; it stays there after later emails. A lead moves to
// "Follow-Up Ready" by itself when the next email is allowed (CASL: 2 emails, 4 days apart; CAN-SPAM: 3 or 4 emails,
// 3 / 5 / 7 days apart), and never when the cap is reached, the person replied, or the lead was closed.
// The storage is injected (IndexedDB in the app, a Map in tests), so all the logic is testable without a browser.
import { policyFor, nextEmailAt, DEFAULT_MODE, MODES } from "./compliance.js";

export const STAGES = ["Found", "Email 1 Sent", "Follow-Up Ready", "Replied", "Won/Closed"];
export const OUTCOMES = ["won", "lost", "unsubscribed"];
export const DB_PREFIX = "lazyleads-pipeline:";
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString();

// ---- follow-up date math ------------------------------------------------------------------------------
// When may the next email go out? null = the cap for that region's rules is reached (no more emails).
export function followUpDate({ regionMode = DEFAULT_MODE, usTouches = 3, sentCount = 0, lastSentAt = null } = {}) {
  const mode = MODES[regionMode] ? regionMode : DEFAULT_MODE;
  const policy = policyFor(mode, { usTouches });
  const d = nextEmailAt(policy, { emailCount: sentCount, emailedAt: lastSentAt });
  return { policy, at: d && d.getTime() > 0 ? d : null, exhausted: d == null, maxTouches: policy.maxTouches };
}

// ---- mapping to the app's existing status list (so the two never disagree) ------------------------------
export function stageForStatus(status) {
  switch (status) {
    case "New": return { stage: "Found" };
    case "Emailed": case "Called": return { stage: "Email 1 Sent" };
    case "Replied": case "Meeting": return { stage: "Replied" };
    case "Won": return { stage: "Won/Closed", outcome: "won" };
    case "Not interested": return { stage: "Won/Closed", outcome: "lost" };
    case "Unsubscribed": return { stage: "Won/Closed", outcome: "unsubscribed" };
    default: return null;
  }
}
export function statusForStage(stage, outcome) {
  if (stage === "Found") return "New";
  if (stage === "Email 1 Sent" || stage === "Follow-Up Ready") return "Emailed";
  if (stage === "Replied") return "Replied";
  if (stage === "Won/Closed") return outcome === "won" ? "Won" : outcome === "unsubscribed" ? "Unsubscribed" : "Not interested";
  return "New";
}

// ---- storage backends ---------------------------------------------------------------------------------
export function memoryBackend() {
  const m = new Map();
  return {
    async get(id) { return m.has(id) ? structuredClone(m.get(id)) : null; },
    async put(rec) { m.set(rec.id, structuredClone(rec)); },
    async delete(id) { m.delete(id); },
    async all() { return [...m.values()].map((r) => structuredClone(r)); },
    async clear() { m.clear(); },
  };
}
export function idbBackend(account, idb = globalThis.indexedDB) {
  if (!idb) throw new Error("This browser can't keep a pipeline (no IndexedDB).");
  const name = DB_PREFIX + String(account || "owner");
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = idb.open(name, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("leads", { keyPath: "id" }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error || new Error("Couldn't open the pipeline.")); };
  }));
  const run = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const tx = db.transaction("leads", mode); const rq = fn(tx.objectStore("leads")); tx.oncomplete = () => res(rq && "result" in rq ? rq.result : undefined); tx.onerror = tx.onabort = () => rej(tx.error || new Error("Pipeline write failed.")); }); };
  return {
    get: async (id) => (await run("readonly", (s) => s.get(id))) || null,
    put: (rec) => run("readwrite", (s) => s.put(rec)),
    delete: (id) => run("readwrite", (s) => s.delete(id)),
    all: async () => (await run("readonly", (s) => s.getAll())) || [],
    clear: () => run("readwrite", (s) => s.clear()),
    close: async () => { if (dbp) (await dbp).close(); dbp = null; },
    destroy: async () => { if (dbp) (await dbp).close(); dbp = null; await new Promise((res) => { const r = idb.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = () => res(); }); },
  };
}

// ---- touches on every channel ---------------------------------------------------------------------------
// A lead can be reached by email and by Facebook and Instagram messages. Each channel keeps its own count and its own follow-up gap, and the
// lead's next follow-up is the earliest one still allowed. It's exhausted only when every channel used has reached its cap.
export const NETWORKS = ["facebook", "instagram"];
const channelsOf = (r) => [{ list: r.emails || [] }, ...NETWORKS.map((n) => ({ list: (r.social || []).filter((x) => x.network === n) }))].filter((c) => c.list.length);
export function followOf(r) {
  const fs = channelsOf(r).map((c) => followUpDate({ regionMode: r.regionMode, usTouches: r.usTouches, sentCount: c.list.length, lastSentAt: c.list[c.list.length - 1].at }));
  if (!fs.length) return { at: null, exhausted: false, touched: false };
  const open = fs.filter((f) => !f.exhausted && f.at);
  return open.length ? { at: new Date(Math.min(...open.map((f) => f.at.getTime()))), exhausted: false, touched: true } : { at: null, exhausted: fs.every((f) => f.exhausted), touched: true };
}
export const touchCount = (r) => ((r && r.emails) || []).length + ((r && r.social) || []).length;

// ---- the pipeline ---------------------------------------------------------------------------------------
export function createPipeline(backend, { now = () => Date.now() } = {}) {
  const stamp = (rec, stage, at) => { if (rec.stage !== stage) { rec.history.push({ stage, at: iso(at) }); rec.stage = stage; } rec.stageAt = iso(at); };
  const need = async (id) => { const r = await backend.get(id); if (!r) throw new Error("That lead isn't in the pipeline."); return r; };

  // Adds a lead as "Found" (or refreshes its name/rules without touching its stage).
  async function upsertFound(lead, { regionMode, usTouches } = {}) {
    const t = now(); let r = await backend.get(lead.id);
    if (!r) r = { id: lead.id, name: lead.name || "", stage: "", stageAt: iso(t), createdAt: iso(t), history: [], emails: [], nextFollowUpAt: null, exhausted: false, outcome: null, note: "", regionMode: DEFAULT_MODE, usTouches: 3 };
    if (lead.name) r.name = lead.name;
    if (regionMode && MODES[regionMode]) r.regionMode = regionMode;
    if (usTouches) r.usTouches = usTouches;
    if (!r.stage) stamp(r, "Found", t);
    await backend.put(r); return r;
  }

  // An email went out (the user sent it). Moves Found -> Email 1 Sent and works out the follow-up date.
  async function emailSent(id, { at = now(), regionMode, usTouches, lead = null } = {}) {
    let r = await backend.get(id);
    if (!r) r = await upsertFound(lead || { id, name: "" }, { regionMode, usTouches });
    if (r.outcome === "unsubscribed") return { ok: false, blocked: "unsubscribed", rec: r };
    if (regionMode && MODES[regionMode]) r.regionMode = regionMode;
    if (usTouches) r.usTouches = usTouches;
    r.emails.push({ at: iso(at), n: r.emails.length + 1 });
    if (r.stage === "Found" || r.stage === "Follow-Up Ready") stamp(r, "Email 1 Sent", at);
    const f = followUpDate({ regionMode: r.regionMode, usTouches: r.usTouches, sentCount: r.emails.length, lastSentAt: iso(at) }), all = followOf(r);
    const live = r.stage === "Email 1 Sent";
    r.nextFollowUpAt = live && all.at ? all.at.toISOString() : null;
    r.exhausted = live && all.exhausted;
    await backend.put(r); return { ok: true, rec: r, followUp: f };
  }

  // A Facebook or Instagram message went out (the user sent it from their own account). Same stage moves as an email.
  async function socialSent(id, { network, at = now(), regionMode, usTouches, lead = null } = {}) {
    if (!NETWORKS.includes(network)) throw new Error("Unknown network.");
    let r = await backend.get(id);
    if (!r) r = await upsertFound(lead || { id, name: "" }, { regionMode, usTouches });
    if (r.outcome === "unsubscribed") return { ok: false, blocked: "unsubscribed", rec: r };
    if (regionMode && MODES[regionMode]) r.regionMode = regionMode;
    if (usTouches) r.usTouches = usTouches;
    r.social = r.social || []; r.social.push({ at: iso(at), n: r.social.filter((x) => x.network === network).length + 1, network });
    if (r.stage === "Found" || r.stage === "Follow-Up Ready") stamp(r, "Email 1 Sent", at);
    const all = followOf(r), live = r.stage === "Email 1 Sent";
    r.nextFollowUpAt = live && all.at ? all.at.toISOString() : null; r.exhausted = live && all.exhausted;
    await backend.put(r); return { ok: true, rec: r };
  }

  // Promotes leads whose follow-up time has come. Call it whenever the pipeline is shown.
  async function refresh(at = now()) {
    const moved = [];
    for (const r of await backend.all()) {
      if (r.stage === "Email 1 Sent" && r.nextFollowUpAt && Date.parse(r.nextFollowUpAt) <= at) { stamp(r, "Follow-Up Ready", at); await backend.put(r); moved.push(r.id); }
    }
    return moved;
  }

  async function replied(id, { at = now() } = {}) { const r = await need(id); if (r.stage !== "Won/Closed") { stamp(r, "Replied", at); r.nextFollowUpAt = null; r.exhausted = false; await backend.put(r); } return r; }
  async function close(id, outcome = "lost", { at = now() } = {}) {
    if (!OUTCOMES.includes(outcome)) throw new Error("Unknown outcome.");
    const r = await need(id); stamp(r, "Won/Closed", at); r.outcome = outcome; r.nextFollowUpAt = null; r.exhausted = false; await backend.put(r); return r;
  }
  // Manual move (dragging a card). Re-opening a closed lead clears its outcome; a stage that needs a date gets one.
  async function move(id, stage, { at = now() } = {}) {
    if (!STAGES.includes(stage)) throw new Error("Unknown stage.");
    const r = await need(id);
    if (r.outcome === "unsubscribed" && stage !== "Won/Closed") throw new Error("They unsubscribed. Don't email them again.");
    if (stage === "Won/Closed") return close(id, r.outcome || "lost", { at });
    r.outcome = null; stamp(r, stage, at);
    if (stage === "Email 1 Sent" && touchCount(r)) { const f = followOf(r); r.nextFollowUpAt = f.at ? f.at.toISOString() : null; r.exhausted = f.exhausted; }
    else { r.nextFollowUpAt = null; r.exhausted = false; }
    await backend.put(r); return r;
  }
  async function setNote(id, note) { const r = await need(id); r.note = String(note || "").slice(0, 2000); await backend.put(r); return r; }
  // What the deal is worth in dollars (0 clears it), and whether a call or meeting is booked. Both are the user's own entries.
  async function setValue(id, v) {
    const n = v === "" || v == null ? 0 : Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 10000000) throw new Error("Enter a dollar amount of 0 or more.");
    const r = await need(id); r.value = Math.round(n * 100) / 100; await backend.put(r); return r;
  }
  async function setBooked(id, on, { at = now() } = {}) { const r = await need(id); r.booked = on ? iso(at) : null; await backend.put(r); return r; }

  const all = () => backend.all();
  async function byStage() { const out = Object.fromEntries(STAGES.map((s) => [s, []])); for (const r of await backend.all()) (out[r.stage] || (out[r.stage] = [])).push(r); for (const s of STAGES) out[s].sort((a, b) => (a.nextFollowUpAt || a.stageAt).localeCompare(b.nextFollowUpAt || b.stageAt)); return out; }
  async function counts() { const o = Object.fromEntries(STAGES.map((s) => [s, 0])); let won = 0, closed = 0; for (const r of await backend.all()) { o[r.stage] = (o[r.stage] || 0) + 1; if (r.stage === "Won/Closed") { closed++; if (r.outcome === "won") won++; } } return { ...o, total: Object.values(o).reduce((a, b) => a + b, 0), won, closed }; }
  return { upsertFound, emailSent, socialSent, refresh, replied, close, move, setNote, setValue, setBooked, get: (id) => backend.get(id), all, byStage, counts, remove: (id) => backend.delete(id), clear: () => backend.clear() };
}

// "Follow up with Joe's Plumbing today" / "in 3 days" / "2 days overdue", for the card.
export function dueText(rec, at = Date.now()) {
  if (!rec) return "";
  if (rec.stage === "Follow-Up Ready") { const d = Math.floor((at - Date.parse(rec.nextFollowUpAt || rec.stageAt)) / DAY); return d <= 0 ? "Follow-up ready today" : `Follow-up ready, ${d} day${d === 1 ? "" : "s"} waiting`; }
  if (rec.stage === "Email 1 Sent") {
    if (rec.exhausted) return rec.social && rec.social.length ? "All follow-ups used on the channels you tried. Wait for a reply" : "All emails sent. Wait for a reply";
    if (!rec.nextFollowUpAt) return "";
    const d = Math.ceil((Date.parse(rec.nextFollowUpAt) - at) / DAY); return d <= 0 ? "Follow-up ready today" : `Follow up in ${d} day${d === 1 ? "" : "s"}`;
  }
  return "";
}

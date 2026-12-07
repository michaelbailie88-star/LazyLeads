// Numbers for the "Your work" sidebar. Pure: takes the pipeline's records, returns plain data. Nothing leaves the browser.
// Every figure comes from what the user actually did (emails and messages they sent, replies and wins they marked, values they typed).
import { touchCount } from "./pipeline-store.js";

const DAY = 86400000;
const ms = (s) => { const n = Date.parse(s); return Number.isFinite(n) ? n : null; };
const first = (r) => { const t = [...(r.emails || []), ...(r.social || [])].map((x) => ms(x.at)).filter((x) => x != null); return t.length ? Math.min(...t) : null; };
const reachedStage = (r, st) => (r.history || []).some((h) => h.stage === st);

// A follow-up is due when it has been promoted, or its date has passed but the pipeline hasn't been opened since.
export const isDue = (r, now = Date.now()) => r.outcome == null && (r.stage === "Follow-Up Ready" || (r.stage === "Email 1 Sent" && !r.exhausted && r.nextFollowUpAt != null && ms(r.nextFollowUpAt) != null && ms(r.nextFollowUpAt) <= now));
export const dueList = (recs, now = Date.now()) => recs.filter((r) => isDue(r, now)).sort((a, b) => (ms(a.nextFollowUpAt || a.stageAt) || 0) - (ms(b.nextFollowUpAt || b.stageAt) || 0));

export function pipelineStats(recs, { now = Date.now(), catOf = () => "" } = {}) {
  const o = { tracked: recs.length, contacted: 0, replied: 0, booked: 0, won: 0, lost: 0, unsubscribed: 0, valueWon: 0, valueOpen: 0, touches7: 0, touches30: 0, avgDaysToReply: null, avgDeal: null, replyRate: null, winRate: null, due: [], cats: [] };
  const days = [], cats = new Map();
  for (const r of recs) {
    const won = r.outcome === "won", val = Number(r.value) || 0;
    const contacted = touchCount(r) > 0 || ["Email 1 Sent", "Follow-Up Ready", "Replied"].some((st) => reachedStage(r, st)) || won;
    const replied = reachedStage(r, "Replied") || won;
    if (contacted) o.contacted++; if (replied) o.replied++; if (r.booked) o.booked++;
    if (won) { o.won++; o.valueWon += val; } else if (r.outcome === "lost") o.lost++; else if (r.outcome === "unsubscribed") o.unsubscribed++;
    if (r.outcome == null) o.valueOpen += val;
    for (const t of [...(r.emails || []), ...(r.social || [])]) { const at = ms(t.at); if (at == null) continue; if (now - at <= 7 * DAY && at <= now) o.touches7++; if (now - at <= 30 * DAY && at <= now) o.touches30++; }
    const f = first(r), rh = (r.history || []).find((h) => h.stage === "Replied"), ra = rh && ms(rh.at);
    if (f != null && ra != null && ra >= f) days.push((ra - f) / DAY);
    const c = catOf(r.id) || "Other", g = cats.get(c) || { cat: c, contacted: 0, replied: 0, won: 0, valueWon: 0 };
    if (contacted) g.contacted++; if (replied) g.replied++; if (won) { g.won++; g.valueWon += val; } cats.set(c, g);
  }
  o.valueWon = Math.round(o.valueWon * 100) / 100; o.valueOpen = Math.round(o.valueOpen * 100) / 100;
  if (o.contacted) o.replyRate = o.replied / o.contacted;
  if (o.replied) o.winRate = o.won / o.replied;
  if (days.length) o.avgDaysToReply = Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10;
  if (o.won) o.avgDeal = Math.round((o.valueWon / o.won) * 100) / 100;
  o.due = dueList(recs, now).map((r) => ({ id: r.id, name: r.name, at: r.nextFollowUpAt || r.stageAt }));
  o.cats = [...cats.values()].filter((g) => g.contacted > 0).sort((a, b) => b.won - a.won || b.replied - a.replied || b.contacted - a.contacted || a.cat.localeCompare(b.cat));
  return o;
}

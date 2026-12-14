// Owner stats, worked out from the access-code records only (no tracking scripts, no cookies, no page-view logging).
// People = one invite code each. Stage = how far they got: waiting (code never opened) > opened > searched > scanned > paid.
const DAY = 864e5;
const dayKey = (d) => new Date(d).toISOString().slice(0, 10);
const isAuto = (c) => /^auto-issued/i.test(c.note || "");
export const stageOf = (c) => (c.tier === "starter" || c.tier === "growth" || c.tier === "pro" ? "paid" : c.totalUsed > 0 ? "scanned" : c.searches > 0 ? "searched" : (c.firstSeenAt || c.lastUsed) ? "opened" : "waiting");
const RANK = { waiting: 0, opened: 1, searched: 2, scanned: 3, paid: 4 };
// "label" for auto codes is "Name · email"
const who = (label) => { const i = String(label || "").lastIndexOf(" · "); return i < 0 ? { name: label || "(no label)", email: "" } : { name: label.slice(0, i), email: label.slice(i + 3) }; };

export function buildStats(codes, now = new Date(), days = 30) {
  const list = codes.map((c) => ({ ...c, stage: stageOf(c), auto: isAuto(c) }));
  const reached = (stage) => list.filter((c) => RANK[c.stage] >= RANK[stage]).length;
  const seenAt = (c) => c.lastSeenAt || c.lastUsed || null;
  const within = (c, ms) => { const t = seenAt(c); return !!t && now - new Date(t) <= ms; };
  const series = Array.from({ length: days }, (_, i) => dayKey(now - (days - 1 - i) * DAY)).map((date) => ({ date, requested: 0, opened: 0 }));
  const idx = new Map(series.map((d, i) => [d.date, i]));
  for (const c of list) {
    const r = c.createdAt && idx.get(dayKey(c.createdAt)); if (r !== undefined && c.createdAt) series[r].requested++;
    const f = c.firstSeenAt && idx.get(dayKey(c.firstSeenAt)); if (f !== undefined && c.firstSeenAt) series[f].opened++;
  }
  const live = list.filter((c) => !c.revoked && !(c.expiresAt && new Date(c.expiresAt) < now));
  return {
    totals: { people: list.length, requested: list.filter((c) => c.auto).length, added: list.filter((c) => !c.auto).length, active7: list.filter((c) => within(c, 7 * DAY)).length, active30: list.filter((c) => within(c, 30 * DAY)).length, paused: list.filter((c) => c.revoked).length, live: live.length, searchesAll: list.reduce((n, c) => n + c.searches, 0), scansAll: list.reduce((n, c) => n + c.totalUsed, 0) },
    funnel: [["Got a code", list.length], ["Opened the app", reached("opened")], ["Ran a search", reached("searched")], ["Scanned a site", reached("scanned")], ["Paying", reached("paid")]].map(([label, n]) => ({ label, n, pct: list.length ? Math.round((n / list.length) * 100) : 0 })),
    tiers: { free: list.filter((c) => c.tier === "free").length, starter: list.filter((c) => c.tier === "starter").length, growth: list.filter((c) => c.tier === "growth").length, pro: list.filter((c) => c.tier === "pro").length, legacy: list.filter((c) => c.tier === "legacy").length },
    series,
    people: list.sort((a, b) => String(seenAt(b) || b.createdAt).localeCompare(String(seenAt(a) || a.createdAt))).map((c) => ({ ...who(c.label), code: c.code, stage: c.stage, auto: c.auto, tier: c.tier, searches: c.searches, scans: c.totalUsed, createdAt: c.createdAt, firstSeenAt: c.firstSeenAt, lastSeenAt: seenAt(c), paused: c.revoked })),
  };
}

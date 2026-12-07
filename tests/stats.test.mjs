import test from "node:test";
import assert from "node:assert/strict";
import sessionHandler from "../netlify/functions/ll-session.mjs";
import adminHandler from "../netlify/functions/ll-admin.mjs";
import { __setStore, createCode, recordSearch, recordUse, authorize, recordSeen } from "../netlify/lib/access.mjs";
import { buildStats, stageOf } from "../netlify/lib/stats.mjs";

class FakeStore { constructor() { this.m = new Map(); this.writes = 0; }
  async get(k) { const v = this.m.get(k); return v ? JSON.parse(v) : null; }
  async setJSON(k, v) { this.writes++; this.m.set(k, JSON.stringify(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { blobs: [...this.m.keys()].map((key) => ({ key })) }; } }
const OWNER = "owner-key-long-enough-123";
const req = (h, body) => new Request("http://x/api/x", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body || {}) });

test("stats: opening the app is recorded once, then at most hourly, and never blocks sign-in", async () => {
  const st = new FakeStore(); __setStore(st); process.env.LAZYLEADS_KEY = OWNER;
  const c = await createCode({ label: "Ann · ann@example.com", tier: "free", note: "Auto-issued. Sells: sites" });
  const t0 = new Date("2026-12-01T10:00:00Z");
  const auth = await authorize(req({ "x-ll-code": c.code }), t0);
  assert.equal(await recordSeen(auth, t0), true);
  const w = st.writes;
  assert.equal(await recordSeen(await authorize(req({ "x-ll-code": c.code }), t0), new Date(t0.getTime() + 5 * 60e3)), false); // 5 min later: no write
  assert.equal(st.writes, w);
  assert.equal(await recordSeen(await authorize(req({ "x-ll-code": c.code }), t0), new Date(t0.getTime() + 2 * 3600e3)), true);
  const rec = JSON.parse(st.m.get(c.code)); assert.equal(rec.firstSeenAt, t0.toISOString()); assert.ok(rec.lastSeenAt > rec.firstSeenAt);
  assert.equal(await recordSeen({ role: "owner" }), false); // the owner is never counted as a person
  assert.equal((await sessionHandler(req({ "x-ll-code": c.code }))).status, 200);
});
test("stats: funnel, stages and people list come from the code records", async () => {
  const now = new Date("2026-12-07T12:00:00Z"), d = (n) => new Date(now - n * 864e5).toISOString();
  const codes = [
    { code: "A", label: "Ann · ann@example.com", note: "Auto-issued. Sells: x", tier: "free", searches: 0, totalUsed: 0, createdAt: d(1), firstSeenAt: null },
    { code: "B", label: "Bo · bo@example.com", note: "Auto-issued. Sells: y", tier: "free", searches: 2, totalUsed: 0, createdAt: d(3), firstSeenAt: d(3), lastSeenAt: d(1) },
    { code: "C", label: "Cy · cy@example.com", note: "Auto-issued. Sells: z", tier: "free", searches: 3, totalUsed: 4, createdAt: d(40), firstSeenAt: d(39), lastSeenAt: d(20), lastUsed: d(20) },
    { code: "D", label: "Dee, friend", note: "", tier: "pro", searches: 9, totalUsed: 50, createdAt: d(2), firstSeenAt: d(2), lastSeenAt: d(0) },
    { code: "E", label: "Old legacy", note: "", tier: "legacy", searches: 0, totalUsed: 1, createdAt: d(90), lastUsed: d(60), revoked: true },
  ];
  const s = buildStats(codes, now);
  assert.deepEqual(codes.map(stageOf), ["waiting", "searched", "scanned", "paid", "scanned"]);
  assert.equal(s.totals.people, 5); assert.equal(s.totals.requested, 3); assert.equal(s.totals.added, 2);
  assert.equal(s.totals.active7, 2); assert.equal(s.totals.active30, 3); assert.equal(s.totals.paused, 1);
  assert.deepEqual(s.funnel.map((f) => f.n), [5, 4, 4, 3, 1]);
  assert.equal(s.funnel[0].pct, 100); assert.equal(s.funnel[4].pct, 20);
  assert.equal(s.series.length, 30); assert.equal(s.series[29].date, "2026-12-07");
  assert.equal(s.series.reduce((n, x) => n + x.requested, 0), 3); // C (40 days ago) and E fall outside the 30-day window
  assert.equal(s.series.reduce((n, x) => n + x.opened, 0), 2);
  assert.equal(s.people[0].code, "D"); assert.equal(s.people[0].email, ""); assert.equal(s.people.find((p) => p.code === "A").email, "ann@example.com");
  assert.equal(s.tiers.pro, 1);
});
test("stats: admin 'stats' action is owner-only and returns the numbers", async () => {
  __setStore(new FakeStore()); process.env.LAZYLEADS_KEY = OWNER;
  const c = await createCode({ label: "Zed · z@example.com", tier: "free", note: "Auto-issued. Sells: q" });
  await recordSearch({ role: "user", code: c.code }, "fp1");
  assert.equal((await adminHandler(req({ "x-ll-key": "nope-nope-nope-1" }, { action: "stats" }))).status, 401);
  assert.equal((await adminHandler(req({ "x-ll-code": c.code }, { action: "stats" }))).status, 401);
  const j = await (await adminHandler(req({ "x-ll-key": OWNER }, { action: "stats" }))).json();
  assert.equal(j.totals.people, 1); assert.equal(j.funnel[2].n, 1); assert.equal(j.people[0].stage, "searched");
});

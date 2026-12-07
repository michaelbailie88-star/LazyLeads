import test from "node:test";
import assert from "node:assert/strict";
import { createPipeline, memoryBackend } from "../public/js/pipeline-store.js";
import { pipelineStats, isDue, dueList } from "../public/js/work-stats.js";
import { scoreLead, SCORE_WEIGHTS, TIER_CUTS } from "../public/js/score.js";

const D = 86400000, T0 = Date.UTC(2026, 11, 1, 15, 0, 0);
const mk = () => { let now = T0; const p = createPipeline(memoryBackend(), { now: () => now }); return { p, at: (n) => { now = n; } }; };
const rules = { regionMode: "CA_CASL" };

test("empty pipeline: zeros and no made-up rates", async () => {
  const s = pipelineStats([]);
  assert.equal(s.tracked, 0); assert.equal(s.replyRate, null); assert.equal(s.winRate, null); assert.equal(s.avgDaysToReply, null); assert.equal(s.avgDeal, null);
  assert.deepEqual(s.due, []); assert.deepEqual(s.cats, []);
});

test("setValue and setBooked store the user's own entries and reject bad input", async () => {
  const { p } = mk(); await p.upsertFound({ id: "a", name: "A" }, rules);
  assert.equal((await p.setValue("a", "1250.456")).value, 1250.46);
  assert.equal((await p.setValue("a", "")).value, 0);
  for (const bad of [-1, "abc", NaN, 1e9]) await assert.rejects(() => p.setValue("a", bad), /dollar amount/);
  assert.equal((await p.get("a")).value, 0, "a rejected value leaves the record alone");
  assert.ok((await p.setBooked("a", true)).booked);
  assert.equal((await p.setBooked("a", false)).booked, null);
  await assert.rejects(() => p.setValue("nope", 5), /isn't in the pipeline/);
});

test("funnel, rates, values and timing add up from real pipeline actions", async () => {
  const { p, at } = mk();
  for (const [id, name] of [["a", "A"], ["b", "B"], ["c", "C"], ["d", "D"], ["e", "E"]]) await p.upsertFound({ id, name }, rules);
  // a: emailed, replied 2 days later, booked, won for $1,000
  await p.emailSent("a", { at: T0, ...rules }); at(T0 + 2 * D); await p.replied("a"); await p.setBooked("a", true, { at: T0 + 2 * D }); await p.setValue("a", 1000); await p.close("a", "won");
  // b: emailed, replied 4 days later, still open worth $500
  await p.emailSent("b", { at: T0, ...rules }); at(T0 + 4 * D); await p.replied("b"); await p.setValue("b", 500);
  // c: emailed, nothing back. d: emailed then closed as not interested without replying. e: never contacted
  await p.emailSent("c", { at: T0, ...rules }); await p.emailSent("d", { at: T0, ...rules }); await p.close("d", "lost");
  const now = T0 + 5 * D, s = pipelineStats(await p.all(), { now, catOf: (id) => (id === "a" || id === "b" ? "Plumbers" : id === "e" ? "" : "Bakeries") });
  assert.equal(s.tracked, 5); assert.equal(s.contacted, 4); assert.equal(s.replied, 2); assert.equal(s.booked, 1); assert.equal(s.won, 1); assert.equal(s.lost, 1);
  assert.equal(s.replyRate, 0.5); assert.equal(s.winRate, 0.5);
  assert.equal(s.valueWon, 1000); assert.equal(s.valueOpen, 500); assert.equal(s.avgDeal, 1000);
  assert.equal(s.avgDaysToReply, 3, "(2 + 4) / 2");
  assert.equal(s.touches7, 4); assert.equal(s.touches30, 4);
  assert.deepEqual(s.cats.map((g) => [g.cat, g.contacted, g.replied, g.won, g.valueWon]), [["Plumbers", 2, 2, 1, 1000], ["Bakeries", 2, 0, 0, 0]], "never-contacted leads don't count toward a type's reply rate");
});

test("touch windows only count real, past touches", async () => {
  const { p } = mk(); await p.emailSent("x", { at: T0 - 40 * D, ...rules, lead: { id: "x", name: "X" } }); await p.emailSent("x", { at: T0 - 3 * D, ...rules });
  const s = pipelineStats(await p.all(), { now: T0 }); assert.equal(s.touches7, 1); assert.equal(s.touches30, 1);
  const f = pipelineStats(await p.all(), { now: T0 - 50 * D }); assert.equal(f.touches7, 0, "future-dated touches are ignored");
});

test("follow-ups due: promoted, date passed, never for closed, replied or capped leads", async () => {
  const { p, at } = mk();
  await p.emailSent("a", { at: T0, ...rules, lead: { id: "a", name: "A" } });
  const rec = await p.get("a");
  assert.equal(isDue(rec, T0 + 3 * D), false, "CASL gap is 4 days");
  assert.equal(isDue(rec, T0 + 4 * D), true, "due once the date passes, even before the pipeline tab is opened");
  at(T0 + 5 * D); await p.refresh(); assert.equal(isDue(await p.get("a"), T0 + 5 * D), true, "and after it's promoted");
  await p.replied("a"); assert.equal(isDue(await p.get("a"), T0 + 9 * D), false);
  await p.emailSent("b", { at: T0, ...rules, lead: { id: "b", name: "B" } }); await p.emailSent("b", { at: T0, ...rules });
  assert.equal(isDue(await p.get("b"), T0 + 30 * D), false, "CASL cap of 2 emails reached");
  assert.deepEqual(dueList(await p.all(), T0 + 30 * D), []);
});

test("score guide numbers match the engine", () => {
  assert.equal(Object.values(SCORE_WEIGHTS).reduce((a, b) => a + b, 0), 100);
  assert.ok(TIER_CUTS.hot > TIER_CUTS.warm && TIER_CUTS.warm > TIER_CUTS.cool && TIER_CUTS.cool > 0);
  // a no-reach, no-site lead can't beat its caps; and the best possible reach/need hit exactly their stated maximums
  const sig = { https: false, viewport: false, freeSubdomain: true, copyrightAge: 9, descriptionLen: 0, titleLen: 0, h1: false, hasForm: false, telLink: false, fetchMs: 5000, legacy: true, thin: true, localBusinessSchema: false };
  const lead = { id: "z", name: "Z Plumbing", catId: "plumber", website: "http://z.example", email: "z@gmail.com", phone: "+15195550100" };
  const s = scoreLead(lead, { status: "ok", kind: "site", finalUrl: "http://z.example/", signals: sig, emails: [{ email: "z@z.example", ownDomain: true }], people: [{ name: "Zed", role: "Owner" }] }, { now: new Date(Date.UTC(2026, 11, 1)) });
  assert.equal(s.parts.need, SCORE_WEIGHTS.need); assert.equal(s.parts.reach, SCORE_WEIGHTS.reach);
  for (const k of Object.keys(SCORE_WEIGHTS)) assert.ok(s.parts[k] <= SCORE_WEIGHTS[k], k);
});

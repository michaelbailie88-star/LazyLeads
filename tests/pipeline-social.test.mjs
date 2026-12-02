import test from "node:test";
import assert from "node:assert/strict";
import { createPipeline, memoryBackend, followOf, touchCount, dueText } from "../public/js/pipeline-store.js";

const D = 86400000, T0 = Date.parse("2026-12-01T12:00:00Z"); let clock = T0;
const mk = () => createPipeline(memoryBackend(), { now: () => clock });
test("a Facebook message moves Found to Email 1 Sent and sets a follow-up from CASL's gap", async () => {
  clock = T0; const p = mk(); await p.upsertFound({ id: "a", name: "A" });
  const r = await p.socialSent("a", { network: "facebook" }); assert.equal(r.ok, true);
  assert.equal(r.rec.stage, "Email 1 Sent"); assert.equal(r.rec.social.length, 1); assert.equal(r.rec.emails.length, 0);
  assert.equal(r.rec.nextFollowUpAt, new Date(T0 + 4 * D).toISOString());
});
test("channels keep separate counts: one email and one Facebook message are not 2 touches on one channel", async () => {
  clock = T0; const p = mk();
  await p.emailSent("b", { lead: { id: "b", name: "B" } }); const r = await p.socialSent("b", { network: "facebook" });
  assert.equal(r.rec.exhausted, false); assert.ok(r.rec.nextFollowUpAt); assert.equal(touchCount(r.rec), 2);
});
test("exhausted only when every channel used has hit its cap (CASL: 2 each)", async () => {
  clock = T0; const p = mk();
  await p.socialSent("c", { network: "facebook", lead: { id: "c", name: "C" } }); await p.socialSent("c", { network: "facebook" });
  let r = await p.get("c"); assert.equal(r.exhausted, true); assert.equal(r.nextFollowUpAt, null); assert.match(dueText(r, T0), /All follow-ups used/);
  const r2 = await p.socialSent("c", { network: "instagram" }); assert.equal(r2.rec.exhausted, false, "Instagram is a separate channel with its own cap");
});
test("follow-up becomes ready by itself, and the earliest channel date wins", async () => {
  clock = T0; const p = mk();
  await p.socialSent("d", { network: "instagram", lead: { id: "d", name: "D" } });
  clock = T0 + 2 * D; await p.socialSent("d", { network: "facebook" });
  const r = await p.get("d"); assert.equal(r.nextFollowUpAt, new Date(T0 + 4 * D).toISOString());
  assert.deepEqual(await p.refresh(T0 + 4 * D + 1), ["d"]); assert.equal((await p.get("d")).stage, "Follow-Up Ready");
});
test("unsubscribed leads can't be messaged; unknown networks are rejected; replied and close still work", async () => {
  clock = T0; const p = mk(); await p.upsertFound({ id: "e", name: "E" }); await p.close("e", "unsubscribed");
  assert.equal((await p.socialSent("e", { network: "facebook" })).blocked, "unsubscribed");
  await assert.rejects(() => p.socialSent("e", { network: "tiktok" }));
  await p.upsertFound({ id: "f", name: "F" }); await p.socialSent("f", { network: "facebook" }); await p.replied("f"); assert.equal((await p.get("f")).stage, "Replied");
});
test("moving back to Email 1 Sent recomputes from social touches; email-only behaviour is unchanged", async () => {
  clock = T0; const p = mk(); await p.socialSent("g", { network: "facebook", lead: { id: "g", name: "G" } }); await p.move("g", "Replied");
  const r = await p.move("g", "Email 1 Sent", { at: T0 + 6 * D }); assert.ok(r.nextFollowUpAt);
  const e = await p.emailSent("h", { lead: { id: "h", name: "H" } }); assert.equal(e.rec.nextFollowUpAt, new Date(T0 + 4 * D).toISOString()); assert.equal(followOf({ emails: [] }).touched, false);
});

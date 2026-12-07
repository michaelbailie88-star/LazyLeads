import test from "node:test";
import assert from "node:assert/strict";
import { previewOf } from "../public/js/hindsited-bridge.js";

const T = Date.UTC(2026, 11, 7, 12);
const issue = (severity, plainEnglish) => ({ rule: "r", plainEnglish, severity, emailHook: "h", evidence: "e" });
test("no audit: no preview (nothing is invented)", () => { assert.equal(previewOf(null), null); assert.equal(previewOf(undefined), null); });
test("site didn't load: says so, never calls it a finding", () => { assert.deepEqual(previewOf({ reachable: false }), { tone: "warn", text: "Their site didn't load for HindSited. Check it by hand." }); });
test("problems: count, worst one first, and phone speed when known", () => {
  const a = { reachable: true, issueCount: 3, mobileSpeedScore: 41, topIssues: [issue("high", "No phone-friendly layout"), issue("low", "x")], savedAt: T };
  assert.deepEqual(previewOf(a, T), { tone: "high", text: "3 problems: No phone-friendly layout · Phone speed 41/100" });
  assert.equal(previewOf({ ...a, issueCount: 1, topIssues: [issue("medium", "Old footer")], mobileSpeedScore: null }, T).text, "1 problem: Old footer");
});
test("waiting for speed shows 'coming', and gives up after ten minutes", () => {
  const a = { reachable: true, issueCount: 1, topIssues: [issue("low", "Old footer")], speedPending: true, savedAt: T };
  assert.match(previewOf(a, T + 60000).text, /Phone speed coming$/);
  assert.doesNotMatch(previewOf(a, T + 11 * 60000).text, /coming/);
});
test("clean site: positive tone; unknown severity is treated as low", () => {
  assert.deepEqual(previewOf({ reachable: true, issueCount: 0, topIssues: [] }, T), { tone: "good", text: "No major problems on their homepage" });
  assert.equal(previewOf({ reachable: true, issueCount: 2, topIssues: [issue("nuclear", "Odd")] }, T).tone, "low");
});

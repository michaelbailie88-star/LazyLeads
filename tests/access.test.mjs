import test from "node:test";
import assert from "node:assert/strict";
import enrichHandler from "../netlify/functions/ll-enrich.mjs";
import sessionHandler from "../netlify/functions/ll-session.mjs";
import adminHandler from "../netlify/functions/ll-admin.mjs";
import { __setStore, CODE_RE, monthKey } from "../netlify/lib/access.mjs";

class FakeStore { constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v ? JSON.parse(v) : null; }
  async setJSON(k, v) { this.m.set(k, JSON.stringify(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { blobs: [...this.m.keys()].map((key) => ({ key })) }; } }
const OWNER = "owner-key-long-enough-123";
const req = (h, path, body, method = "POST") => new Request("http://x/api/" + path, { method, headers: { "content-type": "application/json", ...h }, body: method === "POST" ? JSON.stringify(body || {}) : undefined });
const admin = (action, extra = {}, key = OWNER) => adminHandler(req({ "x-ll-key": key }, "ll-admin", { action, ...extra }));

test("access: admin is owner-only; codes are well-formed and listed with usage", async () => {
  __setStore(new FakeStore()); process.env.LAZYLEADS_KEY = OWNER;
  assert.equal((await admin("list", {}, "wrong")).status, 401);
  assert.equal((await adminHandler(req({}, "ll-admin", { action: "list" }))).status, 401);
  const c = (await (await admin("create", { label: "Facebook group #1", limit: 3 })).json()).code;
  assert.match(c.code, CODE_RE); assert.equal(c.limit, 3); assert.equal(c.used, 0);
  const l = await (await admin("list")).json(); assert.equal(l.codes.length, 1); assert.equal(l.totals.active, 1);
  assert.equal((await admin("nope")).status, 400);
  // a user code must never open the admin API
  assert.equal((await adminHandler(req({ "x-ll-key": c.code }, "ll-admin", { action: "list" }))).status, 401);
  assert.equal((await adminHandler(req({ "x-ll-code": c.code }, "ll-admin", { action: "list" }))).status, 401);
});
test("access: session accepts owner key and valid codes, refuses junk, revoked and expired", async () => {
  const st = new FakeStore(); __setStore(st); process.env.LAZYLEADS_KEY = OWNER;
  const c = (await (await admin("create", { label: "Ann", limit: 2 })).json()).code.code;
  const s = (h) => sessionHandler(req(h, "ll-session"));
  assert.equal((await (await s({ "x-ll-key": OWNER })).json()).role, "owner");
  const ok = await (await s({ "x-ll-code": c.toLowerCase() })).json(); assert.equal(ok.role, "user"); assert.equal(ok.quota.limit, 2); assert.equal(ok.label, "Ann");
  assert.equal((await s({ "x-ll-code": "LL-AAAA-BBBB" })).status, 401);
  assert.equal((await s({ "x-ll-code": "garbage" })).status, 401);
  assert.equal((await s({})).status, 401);
  assert.equal((await s({ "x-ll-key": "wrong-wrong-wrong" })).status, 401);
  await admin("update", { code: c, patch: { revoked: true } }); assert.equal((await s({ "x-ll-code": c })).status, 403);
  await admin("update", { code: c, patch: { revoked: false, expiresAt: "2020-01-01T00:00:00Z" } }); assert.equal((await s({ "x-ll-code": c })).status, 403);
  await admin("update", { code: c, patch: { expiresAt: null } }); assert.equal((await s({ "x-ll-code": c })).status, 200);
});
test("access: store outage refuses codes but the owner key still works", async () => {
  __setStore({ get: async () => { throw new Error("down"); }, setJSON: async () => { throw new Error("down"); }, list: async () => { throw new Error("down"); }, delete: async () => {} });
  process.env.LAZYLEADS_KEY = OWNER;
  assert.equal((await sessionHandler(req({ "x-ll-code": "LL-AAAA-BBBB" }, "ll-session"))).status, 503);
  assert.equal((await sessionHandler(req({ "x-ll-key": OWNER }, "ll-session"))).status, 200);
  assert.equal((await admin("list")).status, 503);
});
test("enrich: quota is enforced per code, only counts real lookups, owner is unlimited, reset works", async () => {
  __setStore(new FakeStore()); process.env.LAZYLEADS_KEY = OWNER;
  const code = (await (await admin("create", { label: "Bo", limit: 2 })).json()).code.code;
  const e = (h, url) => enrichHandler(req(h, "ll-enrich", { url }));
  // bad_url / blocked hosts cost nothing and never touch the network
  const bad = await (await e({ "x-ll-code": code }, "http://localhost")).json(); assert.equal(bad.status, "bad_url"); assert.equal(bad.quota.used, 0);
  assert.equal((await (await e({ "x-ll-code": code }, "http://10.0.0.1")).json()).quota.used, 0);
  assert.equal((await e({}, "x.ca")).status, 401);
  // burn the quota by writing usage directly (real lookups need network)
  const { recordUse, authorize } = await import("../netlify/lib/access.mjs");
  const a = await authorize(req({ "x-ll-code": code }, "x")); assert.equal(a.quota.used, 0);
  await recordUse(a, 2);
  const over = await e({ "x-ll-code": code }, "x.ca"); assert.equal(over.status, 429);
  assert.equal((await (await e({ "x-ll-key": OWNER }, "http://localhost")).json()).status, "bad_url"); // owner not blocked
  await admin("update", { code, patch: { resetUsage: true } });
  assert.equal((await e({ "x-ll-code": code }, "http://localhost")).status, 200);
  assert.equal(monthKey(new Date("2026-12-31T23:00:00Z")), "2026-12");
});
test("access: month rollover resets usage; delete removes the code", async () => {
  __setStore(new FakeStore()); process.env.LAZYLEADS_KEY = OWNER;
  const { recordUse, authorize } = await import("../netlify/lib/access.mjs");
  const code = (await (await admin("create", { limit: 5 })).json()).code.code;
  const a = await authorize(req({ "x-ll-code": code }, "x"));
  await recordUse(a, 4, new Date("2026-11-20T12:00:00Z"));
  const b = await authorize(req({ "x-ll-code": code }, "x"), new Date("2026-12-02T12:00:00Z"));
  assert.equal(b.quota.used, 0); // new month
  await admin("delete", { code });
  assert.equal((await sessionHandler(req({ "x-ll-code": code }, "ll-session"))).status, 401);
});

// A code the owner marks as his own (admin page) gets the owner role: unlimited scans and searches, no plan locks.
import test from "node:test";
import assert from "node:assert/strict";
import { __setStore, createCode, updateCode, authorize, quotaLeft, searchAllowed } from "../netlify/lib/access.mjs";
import sessionHandler from "../netlify/functions/ll-session.mjs";
import adminHandler from "../netlify/functions/ll-admin.mjs";

class FakeStore { constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v ? JSON.parse(v) : null; }
  async setJSON(k, v) { this.m.set(k, JSON.stringify(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { blobs: [...this.m.keys()].map((key) => ({ key })) }; } }
const req = (code) => new Request("http://x/api/x", { method: "POST", headers: { "x-ll-code": code } });

test("a free code with no scans left is a normal user; marked owner it becomes the owner; unmarking puts it back", async () => {
  __setStore(new FakeStore());
  const { code } = await createCode({ label: "Michael · michaelbailie31@gmail.com", limit: 5, tier: "free" });
  await updateCode(code, { limit: 0 });
  let a = await authorize(req(code));
  assert.equal(a.role, "user"); assert.equal(quotaLeft(a), 0); assert.equal(searchAllowed({ ...a, search: { used: 1, limit: 1 } }, "city"), false);
  await updateCode(code, { owner: true });
  a = await authorize(req(code));
  assert.equal(a.ok, true); assert.equal(a.role, "owner"); assert.equal(quotaLeft(a), Infinity); assert.equal(searchAllowed(a, "50"), true);
  const j = await (await sessionHandler(req(code))).json();
  assert.equal(j.role, "owner"); assert.equal(j.label, "Michael · michaelbailie31@gmail.com");
  await updateCode(code, { owner: false });
  assert.equal((await authorize(req(code))).role, "user");
});
test("a revoked or expired owner code is still refused", async () => {
  __setStore(new FakeStore());
  const { code } = await createCode({ label: "o", limit: 5 });
  await updateCode(code, { owner: true, revoked: true });
  const a = await authorize(req(code)); assert.equal(a.ok, false); assert.equal(a.status, 403);
  await updateCode(code, { revoked: false, expiresAt: "2020-01-01T00:00:00Z" });
  assert.equal((await authorize(req(code))).status, 403);
});
test("nobody can make a code owner without the owner key (admin endpoint refuses)", async () => {
  __setStore(new FakeStore());
  const { code } = await createCode({ label: "x", limit: 5 });
  for (const h of [{}, { "x-ll-key": "wrong-wrong-wrong-key" }, { "x-ll-code": code }]) {
    const r = await adminHandler(new Request("http://x/api/ll-admin", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify({ action: "update", code, patch: { owner: true } }) }));
    assert.ok(r.status === 401 || r.status === 403 || r.status === 503, "status " + r.status);
  }
  assert.equal((await authorize(req(code))).role, "user");
});

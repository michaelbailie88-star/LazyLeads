import test from "node:test";
import assert from "node:assert/strict";
import handler, { config } from "../netlify/functions/ll-enrich.mjs";
const call = (method, key, body) => handler(new Request("http://x/api/ll-enrich", { method, headers: { "content-type": "application/json", ...(key ? { "x-ll-key": key } : {}) }, body: method === "POST" ? JSON.stringify(body) : undefined }));
test("handler: fails closed without a key, rejects wrong keys, POST only, never fetches private hosts", async () => {
  delete process.env.LAZYLEADS_KEY;
  assert.equal((await call("POST", "whatever-long-key", { url: "x.ca" })).status, 503);
  process.env.LAZYLEADS_KEY = "short"; assert.equal((await call("POST", "short", { url: "x.ca" })).status, 503);
  process.env.LAZYLEADS_KEY = "a-proper-long-owner-key";
  assert.equal((await call("POST", "", { url: "x.ca" })).status, 401);
  assert.equal((await call("POST", "a-proper-long-owner-keX", { url: "x.ca" })).status, 401);
  assert.equal((await call("GET", "a-proper-long-owner-key")).status, 405);
  const ok = await call("POST", "a-proper-long-owner-key", { url: "http://169.254.169.254/latest" });
  assert.equal(ok.status, 200); assert.equal((await ok.json()).status, "bad_url");
  assert.equal((await call("POST", "a-proper-long-owner-key", { url: "http://localhost:8080" }).then((r) => r.json())).status, "bad_url");
  assert.deepEqual(config, { path: "/api/ll-enrich", method: "POST" });
});

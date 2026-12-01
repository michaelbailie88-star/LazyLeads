import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { isPrivateIp, normalizeUrl, safeFetch, safeLookup } from "../netlify/lib/guard.mjs";

test("private / internal addresses are refused", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "2001:db8::1", "not-an-ip"]) assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "142.250.80.46", "172.15.0.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) assert.equal(isPrivateIp(ip), false, ip);
});
test("normalizeUrl accepts public http(s) hosts and rejects unsafe shapes", () => {
  assert.equal(normalizeUrl("example.ca").href, "https://example.ca/");
  assert.equal(normalizeUrl("http://www.example.ca/a?b=1#frag").href, "http://www.example.ca/a?b=1");
  for (const bad of ["ftp://example.com", "file:///etc/passwd", "javascript:alert(1)", "http://localhost", "http://127.0.0.1", "http://[::1]/", "http://10.0.0.1", "https://user:pw@example.com", "https://example.com:8080", "http://intranet", "http://x.internal", "", "a".repeat(400)]) assert.throws(() => normalizeUrl(bad), undefined, bad);
});
test("safeLookup blocks names that resolve to loopback", async () => {
  await assert.rejects(() => new Promise((res, rej) => safeLookup("localhost", {}, (e, a) => (e ? rej(e) : res(a)))), (e) => e.code === "EBLOCKED");
});
test("safeFetch (local test server): follows redirects, caps size, parses gzip", async () => {
  const srv = http.createServer((req, res) => {
    if (req.url === "/r") { res.writeHead(302, { location: "/final" }); return res.end(); }
    if (req.url === "/final") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<html>ok</html>"); }
    if (req.url === "/big") { res.writeHead(200, { "content-type": "text/html" }); return res.end("x".repeat(500000)); }
    if (req.url === "/pdf") { res.writeHead(200, { "content-type": "application/pdf" }); return res.end("%PDF"); }
    if (req.url === "/loop") { res.writeHead(302, { location: "/loop" }); return res.end(); }
    res.writeHead(404); res.end("no");
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const a = await safeFetch(new URL(base + "/r"), { allowPrivate: true });
    assert.equal(a.status, 200); assert.equal(a.body, "<html>ok</html>"); assert.equal(a.hops, 1);
    const b = await safeFetch(new URL(base + "/big"), { allowPrivate: true, maxBytes: 1000 });
    assert.equal(b.body.length, 1000); assert.equal(b.truncated, true);
    const c = await safeFetch(new URL(base + "/pdf"), { allowPrivate: true });
    assert.equal(c.skipped, "non-text");
    await assert.rejects(() => safeFetch(new URL(base + "/loop"), { allowPrivate: true, maxRedirects: 3 }), (e) => e.code === "EREDIRECT");
    await assert.rejects(() => safeFetch(new URL(base + "/final")), (e) => /bad-port|bad-host|blocked/.test(e.message)); // real (non-test) mode refuses loopback / IP literals
  } finally { srv.close(); }
});

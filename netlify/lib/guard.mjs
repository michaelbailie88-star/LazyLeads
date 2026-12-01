// SSRF-safe fetching for the enrich function.
// Every connection is made through a validating DNS lookup, so a hostname that
// resolves (or later re-resolves) to a private/internal address is refused.
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";

export function ipv4ToInt(ip) {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}
const V4_BLOCKS = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
function inV4Block(n, base, bits) {
  const b = ipv4ToInt(base);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return ((n & mask) >>> 0) === ((b & mask) >>> 0);
}
function expandV6(ip) {
  let s = ip.toLowerCase().split("%")[0];
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const n = ipv4ToInt(v4[1]);
    if (n === null) return null;
    s = s.slice(0, -v4[1].length) + ((n >>> 16) & 0xffff).toString(16) + ":" + (n & 0xffff).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const parts = [...head, ...Array(fill).fill("0"), ...tail].map((h) => parseInt(h || "0", 16));
  return parts.length === 8 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? parts : null;
}
export function isPrivateIp(ip) {
  if (!ip) return true;
  if (ip.includes(":")) {
    const h = expandV6(ip);
    if (!h) return true;
    if (h.every((n) => n === 0)) return true; // ::
    if (h.slice(0, 7).every((n) => n === 0) && h[7] === 1) return true; // ::1
    if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((h[0] & 0xff00) === 0xff00) return true; // multicast
    if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // documentation
    // IPv4-mapped / translated: check the embedded v4
    const mapped = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff;
    const nat64 = h[0] === 0x64 && h[1] === 0xff9b;
    if (mapped || nat64) return isPrivateIp(`${h[6] >> 8}.${h[6] & 255}.${h[7] >> 8}.${h[7] & 255}`);
    return false;
  }
  const n = ipv4ToInt(ip);
  if (n === null) return true;
  return V4_BLOCKS.some(([base, bits]) => inV4Block(n, base, bits));
}

export function normalizeUrl(input) {
  let s = String(input || "").trim();
  if (!s || s.length > 300) throw new Error("bad-url");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
  const u = new URL(s);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("bad-protocol");
  if (u.username || u.password) throw new Error("bad-credentials");
  if (u.port && u.port !== "80" && u.port !== "443") throw new Error("bad-port");
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) throw new Error("bad-host");
  if (/^[\d.]+$/.test(host) || host.includes(":") || host.startsWith("[")) throw new Error("bad-host"); // no IP literals
  u.hash = "";
  return u;
}

// dns.lookup replacement that refuses private addresses (also defeats DNS rebinding,
// because the socket connects to the address that was validated here).
export function safeLookup(hostname, options, cb) {
  if (typeof options === "function") { cb = options; options = {}; }
  dns.lookup(hostname, { all: true, family: options && options.family ? options.family : 0 }, (err, addrs) => {
    if (err) return cb(err);
    if (!addrs || !addrs.length) return cb(Object.assign(new Error("no address"), { code: "ENOTFOUND" }));
    if (addrs.some((a) => isPrivateIp(a.address))) return cb(Object.assign(new Error("blocked-host"), { code: "EBLOCKED" }));
    if (options && options.all) return cb(null, addrs);
    cb(null, addrs[0].address, addrs[0].family);
  });
}

const UA = "LazyLeadsBot/1.0 (+https://thelazycreatorcompany.com; one-off business website lookup)";

function once(url, { timeoutMs, maxBytes, lookup, headers }) {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === "https:" ? https : http;
    const req = mod.request(
      {
        protocol: url.protocol, hostname: url.hostname, port: url.port || undefined, path: url.pathname + url.search, method: "GET",
        lookup, timeout: timeoutMs,
        headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5,*/*;q=0.1", "accept-language": "en-CA,en;q=0.8", "accept-encoding": "gzip, deflate, br", ...headers },
      },
      (res) => {
        const status = res.statusCode || 0;
        const ctype = String(res.headers["content-type"] || "").toLowerCase();
        const loc = res.headers.location;
        if (status >= 300 && status < 400 && loc) { res.resume(); return resolve({ status, redirect: loc, headers: res.headers }); }
        const textual = !ctype || /text\/|xml|json/.test(ctype);
        if (!textual) { res.resume(); return resolve({ status, headers: res.headers, body: "", skipped: "non-text" }); }
        let stream = res;
        const enc = String(res.headers["content-encoding"] || "").toLowerCase();
        if (enc === "gzip") stream = res.pipe(zlib.createGunzip());
        else if (enc === "deflate") stream = res.pipe(zlib.createInflate());
        else if (enc === "br") stream = res.pipe(zlib.createBrotliDecompress());
        const chunks = []; let size = 0; let done = false;
        const finish = (truncated) => { if (done) return; done = true; resolve({ status, headers: res.headers, body: Buffer.concat(chunks).toString("utf8"), truncated: !!truncated }); };
        stream.on("data", (c) => {
          size += c.length;
          if (size > maxBytes) { chunks.push(c.subarray(0, Math.max(0, c.length - (size - maxBytes)))); req.destroy(); finish(true); return; }
          chunks.push(c);
        });
        stream.on("end", () => finish(false));
        stream.on("error", (e) => { if (!done) { done = true; reject(e); } });
      }
    );
    req.on("timeout", () => req.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
    req.on("error", (e) => reject(e));
    req.end();
  });
}

// Fetch with manual redirect handling (max 4 hops, each hop re-validated), size cap and timeout.
export async function safeFetch(startUrl, { timeoutMs = 6000, maxBytes = 600000, maxRedirects = 4, allowPrivate = false } = {}) {
  const lookup = allowPrivate ? dns.lookup : safeLookup; // allowPrivate exists for local tests only; never exposed by the function
  let url = allowPrivate && startUrl instanceof URL ? startUrl : normalizeUrl(startUrl instanceof URL ? startUrl.href : startUrl); // always re-validated outside tests (IP literals skip DNS lookup, so they must be refused here)
  const started = Date.now();
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const t0 = Date.now();
    const r = await once(url, { timeoutMs, maxBytes, lookup, headers: {} });
    if (r.redirect) {
      let next;
      try { next = new URL(r.redirect, url); } catch { throw Object.assign(new Error("bad-redirect"), { code: "EREDIRECT" }); }
      if (next.protocol !== "http:" && next.protocol !== "https:") throw Object.assign(new Error("bad-redirect"), { code: "EREDIRECT" });
      if (!allowPrivate) normalizeUrl(next.href); // re-applies protocol/credential/port/host-shape rules
      url = next; continue;
    }
    return { ...r, finalUrl: url.href, fetchMs: Date.now() - t0, totalMs: Date.now() - started, hops: hop };
  }
  throw Object.assign(new Error("too-many-redirects"), { code: "EREDIRECT" });
}

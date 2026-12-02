// One front door for every lead source. A provider = { id, label, hint, search(opts, deps) -> { leads, errors } }.
// Every lead, from any provider, carries the same core fields the rest of the app already reads
// (id, name, website, phone, email, city, province, country, source ...), plus `vertical`.
import { searchSaas } from "./saas-provider.js";

export const localProvider = {
  id: "local", label: "Local businesses", hint: "Shops, trades and services on the map, found by place and category.",
  // The map search needs the place plan the app already builds, so the app passes its own runner in.
  async search(opts, { run } = {}) {
    if (typeof run !== "function") throw new Error("Local search needs the map runner");
    const leads = await run(opts);
    return { leads: (leads || []).map((l) => ({ vertical: "local", ...l })), errors: [] };
  },
};

export const saasProvider = {
  id: "saas", label: "SaaS & startups", hint: "Software companies that recently launched or are growing, from Hacker News and GitHub.",
  async search(opts = {}, deps = {}) { return searchSaas(opts.query, { fetcher: deps.fetcher, signal: opts.signal, sources: opts.sources, perPage: opts.perPage, now: deps.now }); },
};

export const PROVIDERS = { local: localProvider, saas: saasProvider };
export const VERTICALS = Object.values(PROVIDERS).map(({ id, label, hint }) => ({ id, label, hint }));
export const providerFor = (id) => PROVIDERS[id] || null;

export async function runProvider(id, opts, deps) {
  const p = providerFor(id);
  if (!p) return { leads: [], errors: [`Unknown lead source: ${id}`] };
  return p.search(opts, deps);
}

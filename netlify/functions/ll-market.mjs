// GET /api/ll-market  -> the market reports that have reached the publishing threshold (public, counts only).
// GET /api/ll-market?progress=1 with the owner key -> every market with how many sites it still needs.
import { authorize, J } from "../lib/access.mjs";
import { listMarkets } from "../lib/market.mjs";

export default async (req) => {
  if (req.method !== "GET") return J({ error: "Use GET." }, 405);
  const wantAll = new URL(req.url).searchParams.get("progress") === "1";
  if (wantAll) {
    const auth = await authorize(req);
    if (!auth.ok || auth.role !== "owner") return J({ error: "Owner only." }, 403);
    return J({ markets: await listMarkets({ all: true }) });
  }
  const markets = await listMarkets().catch(() => []);
  const r = J({ markets });
  r.headers.set("cache-control", "public, max-age=300");
  return r;
};

export const config = { path: "/api/ll-market", method: "GET" };

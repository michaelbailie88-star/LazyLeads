// POST /api/ll-team {action:"list"|"add"|"remove", label?, code?} -> team seats for a Pro account (up to 3 teammates, one shared scan pool).
// Only the owner of a Pro code can manage seats; a seat can't create seats.
import { authorize, J, listSeats, addSeat, removeSeat, SEATS_MAX } from "../lib/access.mjs";

export default async (req) => {
  if (req.method !== "POST") return J({ error: "Use POST." }, 405);
  const auth = await authorize(req);
  if (!auth.ok) return J({ error: auth.error }, auth.status);
  let b; try { b = await req.json(); } catch { b = {}; }
  const can = auth.role === "user" && !auth.seat && auth.tier === "pro";
  if (b.action === "list") return J({ eligible: can, seat: !!auth.seat, max: SEATS_MAX, seats: can ? await listSeats(auth.code) : [] });
  if (!can) return J({ error: auth.seat ? "Only the account owner can manage team seats." : "Team seats come with the Pro plan." }, 403);
  if (b.action === "add") { const r = await addSeat(auth.code, b.label); return r.error ? J({ error: r.error }, r.status) : J({ seat: r.seat, seats: await listSeats(auth.code), max: SEATS_MAX }); }
  if (b.action === "remove") { const ok = await removeSeat(auth.code, b.code); return ok ? J({ seats: await listSeats(auth.code), max: SEATS_MAX }) : J({ error: "That seat isn't on your team." }, 404); }
  return J({ error: "Unknown action." }, 400);
};
export const config = { path: "/api/ll-team", method: "POST" };

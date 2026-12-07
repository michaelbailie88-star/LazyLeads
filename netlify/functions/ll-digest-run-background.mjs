// Background worker (up to 15 minutes): runs the weekly email for ONE account. Only the Monday job can call it (signed with the owner key).
import { cronToken, tokenOk, runOne } from "../lib/digest.mjs";
export default async (req) => {
  if (req.method !== "POST") return new Response("", { status: 405 });
  let b; try { b = await req.json(); } catch { b = null; }
  const id = b && typeof b.id === "string" ? b.id.slice(0, 40) : "";
  if (!id || !tokenOk(req.headers.get("x-ll-cron"), cronToken(id))) return new Response("", { status: 404 });
  await runOne(id).catch(() => {});
  return new Response("", { status: 202 });
};

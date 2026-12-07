// Scheduled: Mondays 13:00 UTC (8am Toronto). Starts the weekly email worker for each confirmed account, a few seconds apart.
import { listActive, cronToken, APP_URL } from "../lib/digest.mjs";
export default async () => {
  const ids = (await listActive().catch(() => [])).slice(0, 40);
  for (const id of ids) {
    await fetch(APP_URL() + "/.netlify/functions/ll-digest-run-background", { method: "POST", headers: { "content-type": "application/json", "x-ll-cron": cronToken(id) }, body: JSON.stringify({ id }) }).catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
  }
};
export const config = { schedule: "0 13 * * 1" };

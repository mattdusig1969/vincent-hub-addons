/**
 * Makers that make every app register before their customers may link an account (Bosch Home Connect, Husqvarna,
 * Honeywell Home...). Home Assistant calls what such a maker hands out "application credentials".
 *
 * Vincent's are kept by Vincent's own service (services/cloud/api/link.js). When a household starts such a maker's
 * sign-in and the hub has none for it, the hub asks the service and puts them into Home Assistant; the sign-in then
 * starts again and opens the maker's website. A maker that has not approved Vincent yet is said plainly.
 */
import type { HA } from "./ha.ts";
import { linkCredentials } from "./cloud.ts";

export async function ensureCredentials(ha: HA, driver: string): Promise<"ok" | "none" | "refused"> {
  const have = (await ha.call({ type: "application_credentials/list" }).catch(() => [])) as { domain?: string }[];
  if (Array.isArray(have) && have.some((c) => c.domain === driver)) return "ok";
  const got = await linkCredentials(driver);
  if (!got) return "refused";
  const made = await ha.call({ type: "application_credentials/create", domain: driver, client_id: got.client_id, client_secret: got.client_secret, name: "Vincent" }).catch((e: Error) => { console.log(`[link] ${driver}: Home Assistant would not keep the registration (${e.message})`); return null; });
  if (!made) return "refused";
  console.log(`[link] ${driver}: Vincent's registration is on the hub`);
  return "ok";
}

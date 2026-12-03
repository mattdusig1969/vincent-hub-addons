/**
 * Parts of Home Assistant the community makes (not Home Assistant's own): fetched once, the first time a household asks
 * for the brand that needs one, then Home Assistant is restarted to load it. Amazon Echo (echo.ts) and Alarm.com use it.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HA } from "./ha.ts";

export type Sup = (method: string, path: string, data?: unknown, timeout?: number) => Promise<any>;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export interface Part {
  /** Home Assistant's name for it (the folder under custom_components). */
  domain: string;
  /** The release zip. Moved forward by hand, after trying it on the test hub. */
  zip: string;
  /** "nested" = the zip holds a folder named after the domain; "flat" = its files sit at the top. */
  /** "repo" = the whole project as its makers keep it: the part is inside, at custom_components/<domain>. */
  layout: "nested" | "flat" | "repo";
  /** For the log and for messages: "Echo speakers", "an Alarm.com alarm". */
  what: string;
  tag: string;
}

export class CustomPart {
  private ha: HA;
  private sup: Sup;
  private part: Part;
  /** Home Assistant's own settings folder, shared with this service ("/homeassistant" on a hub). */
  private dir: string;
  private work: Promise<void> | null = null;
  state: "idle" | "working" | "ready" | "failed" = "idle";
  message = "";

  constructor(ha: HA, sup: Sup, part: Part, dir = process.env.VINCENT_HA_CONFIG ?? "/homeassistant") { this.ha = ha; this.sup = sup; this.part = part; this.dir = dir; }

  /** Whether Home Assistant can already start this sign-in. */
  async has(): Promise<boolean> {
    const r = await this.ha.restRaw("GET", "/config/config_entries/flow_handlers").catch(() => null);
    return Array.isArray(r?.body) && r!.body.includes(this.part.domain);
  }

  /** Fetches it and restarts Home Assistant to load it. Safe to call again while it runs. */
  prepare(): void {
    if (this.work) return;
    this.state = "working"; this.message = "";
    this.work = this.install().then(
      () => { this.state = "ready"; },
      (e: Error) => { this.state = "failed"; this.message = e.message; console.log(`[${this.part.tag}] could not be made ready: ${e.message}`); },
    ).finally(() => { this.work = null; });
  }

  private async install(): Promise<void> {
    const { domain, zip: url, layout, what, tag } = this.part;
    if (await this.has()) return;
    if (!existsSync(this.dir)) throw new Error(`This hub needs its latest update before ${what} can be added. Update it under Settings, Updates, then try again.`);
    const parts = join(this.dir, "custom_components"), into = join(parts, domain);
    if (!existsSync(join(into, "manifest.json"))) {
      console.log(`[${tag}] fetching ${domain} ${url.split("/").slice(-2, -1)[0] ?? ""}`);
      const r = await fetch(url, { signal: AbortSignal.timeout(90_000) }).catch(() => null);
      if (!r?.ok) throw new Error(`The hub could not reach the internet to get what it needs for ${what}. Check its connection and try again.`);
      const zip = join(this.dir, `.vincent-${domain}.zip`), tmp = join(this.dir, `.vincent-${domain}`);
      writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
      rmSync(tmp, { recursive: true, force: true });
      mkdirSync(tmp, { recursive: true });
      try {
        await new Promise<void>((ok, fail) => execFile("unzip", ["-o", "-q", zip, "-d", tmp], (e) => (e ? fail(e) : ok())));
        // A whole project unpacks into one folder named after it; the part sits inside at custom_components/<domain>.
        const inRepo = () => { for (const top of readdirSync(tmp)) { const at = join(tmp, top, "custom_components", domain); if (existsSync(join(at, "manifest.json"))) return at; } return join(tmp, "custom_components", domain); };
        const from = layout === "nested" ? join(tmp, domain) : layout === "repo" ? inRepo() : tmp;
        if (!existsSync(join(from, "manifest.json"))) throw new Error("it was not what was expected");
        mkdirSync(parts, { recursive: true });
        rmSync(into, { recursive: true, force: true });
        renameSync(from, into);
      } catch (e) { rmSync(into, { recursive: true, force: true }); throw new Error(`The hub could not unpack what it fetched (${(e as Error).message}).`); }
      finally { rmSync(zip, { force: true }); rmSync(tmp, { recursive: true, force: true }); }
    }
    console.log(`[${tag}] restarting Home Assistant to load it`);
    // The restart call itself often never answers (the thing answering it is what restarts).
    await this.sup("POST", "/core/restart", undefined, 5 * 60_000).catch(() => {});
    for (let i = 0; i < 90; i++) { await sleep(4000); if (await this.has()) { console.log(`[${tag}] ready`); return; } }
    throw new Error("The hub took too long to come back. Give it a few minutes and try again.");
  }
}

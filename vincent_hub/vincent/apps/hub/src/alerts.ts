/**
 * Notifications to the household's phones and tablets: a scene that lets people know ("The garage door has been open
 * for 15 minutes"). Each iPhone or iPad with the Vincent app gives the hub its push token once it is allowed to notify;
 * the hub keeps one per device and sends through Vincent's service, which holds Apple's push key (cloud.ts).
 *
 * Which of Apple's two lines a token belongs to (a build from the App Store or TestFlight, or one made in Xcode) is not
 * told: the first send tries the usual one, then the other, and remembers whichever took.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir } from "./store.ts";
import { applePush } from "./cloud.ts";

type Env = "production" | "sandbox";
interface Reg { token: string; env?: Env; at: number }
const FILE = join(dir, "alerts.json");

export class Alerts {
  private regs: Record<string, Reg> = {};
  recent: { at: string; device: string; status: number; reason?: string }[] = [];
  constructor() { try { if (existsSync(FILE)) this.regs = JSON.parse(readFileSync(FILE, "utf8")); } catch { this.regs = {}; } }
  private save() { try { writeFileSync(FILE, JSON.stringify(this.regs)); } catch { /* next time */ } }

  /** A device's push token, as its app reports it. */
  register(device: string, token: unknown): boolean {
    const t = typeof token === "string" && /^[0-9a-f]{32,400}$/i.test(token) ? token.toLowerCase() : "";
    if (!t) return false;
    if (this.regs[device]?.token !== t) {
      // The same phone under an older name (it joined again, or the app was put on afresh): one entry, or it is told twice.
      for (const [other, r] of Object.entries(this.regs)) if (other !== device && r.token === t) delete this.regs[other];
      this.regs[device] = { token: t, at: Date.now() }; this.save(); console.log(`[alerts] ${device.slice(0, 6)} can be sent notifications`);
    }
    return true;
  }
  forget(device: string) { if (this.regs[device]) { delete this.regs[device]; this.save(); } }
  /** A silent message to every phone: "the home changed, let your widgets look again". Nothing is shown or sounded. */
  async nudge(): Promise<void> {
    const seen = new Set<string>();
    const who = Object.keys(this.regs).filter((d) => !seen.has(this.regs[d].token) && !!seen.add(this.regs[d].token));
    await Promise.all(who.map(async (d) => {
      const reg = this.regs[d];
      for (const env of (reg.env ? [reg.env] : ["production", "sandbox"]) as Env[]) {
        const r = await applePush(env, reg.token, { aps: { "content-available": 1 }, widget: 1 }, 5, "widget");
        if (r.status === 200 || (r.reason !== "BadDeviceToken" && r.reason !== "BadEnvironmentKeyInToken")) return;
      }
    }));
  }

  /** The devices that can be reached. */
  reachable(): string[] { return Object.keys(this.regs); }

  /** Sends to the named devices (none named = every one that can be reached). Returns how many it reached. */
  async send(to: string[], title: string, body: string, scene?: string): Promise<number> {
    // One per phone: two entries with the same token are the same phone, and it is told once.
    const seen = new Set<string>();
    const who = (to.length ? to : Object.keys(this.regs)).filter((d) => this.regs[d] && !seen.has(this.regs[d].token) && !!seen.add(this.regs[d].token));
    const payload = { aps: { alert: { title, body } }, ...(scene ? { scene } : {}) };
    let reached = 0;
    await Promise.all(who.map(async (d) => {
      const reg = this.regs[d];
      const tries: Env[] = reg.env ? [reg.env] : ["production", "sandbox"];
      for (const env of tries) {
        const r = await applePush(env, reg.token, payload, 10, "alert");
        this.recent = [{ at: new Date().toISOString(), device: d.slice(0, 6), status: r.status, reason: r.reason }, ...this.recent].slice(0, 20);
        if (r.status === 200) { reached++; if (reg.env !== env) { reg.env = env; this.save(); } return; }
        // The phone no longer has the app, or turned notifications off for it: forgotten until it reports again.
        if (r.status === 410 || r.reason === "Unregistered") { this.forget(d); return; }
        if (r.reason !== "BadDeviceToken" && r.reason !== "BadEnvironmentKeyInToken") return;
      }
    }));
    console.log(`[alerts] "${title}": reached ${reached} of ${who.length}`);
    return reached;
  }
}

/**
 * Following a device whose home address changed.
 *
 * A router hands a device a new address now and then. A setup that was given the device's address (a camera added by
 * its stream address, a light strip, a TV) goes on knocking at the old one and the device reads as unreachable for good.
 *
 * While a setup works, the hub notes the hardware address of the machine at its address: that never changes. When the
 * setup stops answering, the hub looks for that hardware address at another address on the home network. If the same
 * machine answers somewhere else, the setup is pointed there, by answering Home Assistant's own "change this setup"
 * form with everything as it was and the new address in place of the old one.
 *
 * It only ever moves a setup to the very machine it was made for (the same hardware address, answering right now).
 * LG televisions have their own keeper (tvpower.ts): they are also found while they announce themselves, and woken.
 */

/** A setup that carries a home address. */
export interface Setup { entry: string; domain: string; title: string; host: string; /** Ports named beside the address (a camera's stream port), knocked on to see whether the machine is there. */ ports: number[] }

interface Entry { entry_id: string; domain: string; title: string; state: string; disabled_by?: string | null; supports_reconfigure?: boolean; supports_options?: boolean }
interface Field { name: string; type?: string; required?: boolean; default?: unknown; description?: { suggested_value?: unknown }; schema?: Field[] }

export interface AddressDeps {
  /** Home Assistant's own record of its setups (the text of core.config_entries). "" when it cannot be read. */
  setupsText(): Promise<string>;
  entries(): Promise<Entry[]>;
  entities(): Promise<{ entity_id: string; config_entry_id?: string | null; disabled_by?: string | null }[]>;
  state(entityId: string): string | undefined;
  rest(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }>;
  /** address -> hardware address, for everything the hub has spoken to lately. */
  table(): Promise<Map<string, string>>;
  /** Whether a machine answers at an address right now (it accepts or refuses on one of the ports; silence is no answer). */
  alive(ip: string, ports: number[]): Promise<boolean>;
  /** Knocks on every address of the home network once, which fills the table. */
  walk(): Promise<void>;
  /** The hub's own addresses: a setup pointing at the hub itself is not a device. */
  own(): string[];
  mac(entry: string): string | undefined;
  setMac(entry: string, mac: string): void;
  log(line: string): void;
  now(): number;
}

/** Setups looked after elsewhere, or that keep no device address. */
const NOT_OURS = new Set(["webostv", "hassio", "go2rtc", "music_assistant", "matter", "thread", "otbr"]);
const HOME_IP = /(?<![\d.])(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?![\d.])/;
const MIN = 60_000;

/** The setups in Home Assistant's record that carry a home address, each with the first one it names. */
export function readSetups(text: string, own: string[] = []): Setup[] {
  const out: Setup[] = [];
  let all: any[] = [];
  try { all = JSON.parse(text)?.data?.entries ?? []; } catch { return out; }
  for (const e of all) {
    if (!e || typeof e.entry_id !== "string" || NOT_OURS.has(e.domain) || e.disabled_by) continue;
    // The address itself ("host"), or inside a stream or page address; looked for in what the setup keeps, one level deep.
    const texts: string[] = [];
    for (const part of [e.data, e.options]) for (const v of Object.values(part ?? {})) {
      if (typeof v === "string") texts.push(v);
      else if (v && typeof v === "object") for (const w of Object.values(v)) if (typeof w === "string") texts.push(w);
    }
    const hit = texts.map((t) => ({ t, ip: HOME_IP.exec(t)?.[0] })).find((x) => x.ip && !own.includes(x.ip));
    if (!hit?.ip) continue;
    const ports = [...new Set(texts.filter((t) => t.includes(hit.ip!)).map((t) => Number(new RegExp(`${hit.ip!.replace(/\./g, "\\.")}:(\\d{2,5})`).exec(t)?.[1])).filter((n) => n > 0))];
    for (const key of ["port"]) { const p = Number(e.data?.[key]); if (p > 0 && p < 65536 && !ports.includes(p)) ports.push(p); }
    out.push({ entry: e.entry_id, domain: String(e.domain), title: String(e.title ?? ""), host: hit.ip, ports });
  }
  return out;
}

/**
 * The answer to a "change this setup" form: every field as the form itself suggests (which is how it is set now), with
 * the new address wherever the old one stood. `touched` says whether the old address was found at all; `missing` names
 * a field that must be answered and has nothing to answer it with.
 */
export function fillForm(schema: Field[], from: string, to: string): { answer: Record<string, unknown>; touched: boolean; missing?: string } {
  const answer: Record<string, unknown> = {};
  let touched = false, missing: string | undefined;
  const old = new RegExp(`(?<![\\d.])${from.replace(/\./g, "\\.")}(?![\\d.])`, "g");
  for (const f of schema) {
    if (Array.isArray(f.schema)) { const inner = fillForm(f.schema, from, to); answer[f.name] = inner.answer; touched ||= inner.touched; missing ??= inner.missing; continue; }
    let v = f.description?.suggested_value ?? f.default;
    if (typeof v === "string" && old.test(v)) { old.lastIndex = 0; v = v.replace(old, to); touched = true; }
    old.lastIndex = 0;
    // A step that only asks "does this look right?" is answered yes: the machine was already checked by its hardware address.
    if (v === undefined && f.type === "boolean" && /confirm/i.test(f.name)) v = true;
    if (v !== undefined) answer[f.name] = v;
    else if (f.required) missing ??= f.name;
  }
  return { answer, touched, ...(missing ? { missing } : {}) };
}

export class AddressKeeper {
  private d: AddressDeps;
  private downSince = new Map<string, number>();
  private learned = new Map<string, number>();
  private tried = new Map<string, number>(); // "setup>address" -> when a move there was last tried
  private said = new Map<string, number>();
  private walkedAt = 0;
  private walks = 0;
  private ents: { at: number; by: Map<string, string[]> } = { at: 0, by: new Map() };
  private announced = "";
  private busy = false;
  constructor(deps: AddressDeps) { this.d = deps; }

  private say(key: string, line: string, everyMs = 60 * MIN): void {
    if (this.d.now() - (this.said.get(key) ?? 0) < everyMs) return;
    this.said.set(key, this.d.now());
    this.d.log(line);
  }

  private async entitiesOf(entry: string): Promise<string[]> {
    if (this.d.now() - this.ents.at > 10 * MIN || !this.ents.at) {
      const by = new Map<string, string[]>();
      for (const e of await this.d.entities()) if (e.config_entry_id && !e.disabled_by) by.set(e.config_entry_id, [...(by.get(e.config_entry_id) ?? []), e.entity_id]);
      this.ents = { at: this.d.now(), by };
    }
    return this.ents.by.get(entry) ?? [];
  }

  /** One look at every setup with an address. Called every minute; does nothing while all of them answer. */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try { await this.look(); } finally { this.busy = false; }
  }

  private async look(): Promise<void> {
    const setups = readSetups(await this.d.setupsText(), this.d.own());
    const names = setups.map((s) => `${s.domain} "${s.title}" at ${s.host}`).join("; ");
    if (names !== this.announced) { this.announced = names; this.d.log(`[address] setups with a home address, followed if it changes: ${names || "none"}`); }
    if (!setups.length) return;
    const entries = new Map((await this.d.entries()).map((e) => [e.entry_id, e]));
    let table: Map<string, string> | undefined;
    for (const s of setups) {
      const e = entries.get(s.entry);
      if (!e || e.disabled_by) continue;
      const ents = await this.entitiesOf(s.entry);
      const states = ents.map((id) => this.d.state(id));
      const failing = e.state === "setup_retry" || e.state === "setup_error";
      const down = failing || (ents.length > 0 && states.every((st) => st === "unavailable" || st === undefined));
      if (!down) {
        this.downSince.delete(s.entry);
        if (e.state !== "loaded" || this.d.now() - (this.learned.get(s.entry) ?? 0) < 10 * MIN) continue;
        // Working right now, so the machine at its address is the device: its hardware address is noted (or noted afresh if the device was replaced).
        this.learned.set(s.entry, this.d.now());
        const mac = (table ??= await this.d.table()).get(s.host);
        if (mac && mac !== this.d.mac(s.entry)) { this.d.setMac(s.entry, mac); this.d.log(`[address] ${s.domain} "${s.title}": noted which machine answers at ${s.host}`); }
        continue;
      }
      const since = this.downSince.get(s.entry) ?? this.d.now();
      this.downSince.set(s.entry, since);
      if (this.d.now() - since < 2 * MIN) continue; // a restart or a blink of the Wi-Fi is not a move
      const mac = this.d.mac(s.entry);
      if (!mac) { this.say(`nomac:${s.entry}`, `[address] ${s.domain} "${s.title}" does not answer at ${s.host}; it was never seen working by this hub, so it cannot be looked for elsewhere`, 6 * 60 * MIN); continue; }
      const ports = [...s.ports, 80, 443];
      table = await this.d.table();
      // Still the same machine at the same address: it has not moved; it is off, asleep or refusing. Nothing to follow.
      if (table.get(s.host) === mac && (await this.d.alive(s.host, ports))) continue;
      const elsewhere = async () => { const t = await this.d.table(); const out: string[] = []; for (const [ip, m] of t) if (m === mac && ip !== s.host && (await this.d.alive(ip, ports))) out.push(ip); return out; };
      let found = await elsewhere();
      if (!found.length) {
        // Not in the network's own table: every address is knocked on, rarely (some routers take a burst of it badly), and less often the longer nothing turns up.
        const gap = Math.min(10 * 2 ** this.walks, 360) * MIN;
        if (this.d.now() - this.walkedAt >= gap) { this.walkedAt = this.d.now(); this.walks++; await this.d.walk(); found = await elsewhere(); }
      }
      if (!found.length) { this.say(`gone:${s.entry}`, `[address] ${s.domain} "${s.title}" does not answer at ${s.host}, and its machine is nowhere else on the home network: it is off or unplugged`, 6 * 60 * MIN); continue; }
      this.walks = 0;
      const to = found[0], key = `${s.entry}>${to}`;
      if (this.d.now() - (this.tried.get(key) ?? 0) < 30 * MIN) continue;
      this.tried.set(key, this.d.now());
      const how = await this.move(s, e, to).catch((err: Error) => `failed (${err.message})`);
      this.d.log(`[address] ${s.domain} "${s.title}" was at ${s.host}; the same machine now answers at ${to}: ${how === "moved" ? "its setup now points there" : `its setup could not be pointed there by the hub (${how}). Removing it and adding it again will find it`}`);
      if (how === "moved") { this.downSince.delete(s.entry); this.learned.delete(s.entry); }
    }
  }

  /** Points a setup at a new address through Home Assistant's own forms. "moved", or why not. */
  private async move(s: Setup, e: Entry, to: string): Promise<string> {
    const ways: [string, string, Record<string, unknown>][] = [];
    if (e.supports_reconfigure) ways.push(["reconfigure", "/config/config_entries/flow", { handler: s.domain, entry_id: s.entry, show_advanced_options: false }]);
    if (e.supports_options) ways.push(["options", "/config/config_entries/options/flow", { handler: s.entry }]);
    let why = "it has no form for changing its address";
    for (const [, path, open] of ways) {
      let step = (await this.d.rest("POST", path, open)).body as { flow_id?: string; type?: string; reason?: string; errors?: Record<string, string> | null; data_schema?: Field[] } | null;
      const flow = step?.flow_id;
      const close = async () => { if (flow) await this.d.rest("DELETE", `${path}/${flow}`).catch(() => {}); };
      let touched = false;
      for (let n = 0; n < 3 && step?.type === "form" && flow; n++) {
        const filled = fillForm(step.data_schema ?? [], s.host, to);
        touched ||= filled.touched;
        // A form that never mentions the old address is not the one that changes it: it is closed unanswered.
        if (!touched) { why = "its form does not hold the address"; break; }
        if (filled.missing) { why = `its form asks for "${filled.missing}", which the hub does not know`; break; }
        step = (await this.d.rest("POST", `${path}/${flow}`, filled.answer)).body;
        if (step?.type === "form" && step.errors && Object.keys(step.errors).length) { why = `refused: ${Object.values(step.errors).join(", ")}`; break; }
      }
      if (touched && (step?.type === "create_entry" || (step?.type === "abort" && /successful/.test(step.reason ?? "")))) return "moved";
      if (step?.type === "abort" && step.reason) why = `refused: ${step.reason}`;
      // Anything left open would sit in Home Assistant as an unanswered question.
      if (step?.type === "form") await close();
    }
    return why;
  }
}

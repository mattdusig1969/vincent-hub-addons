/**
 * Control from away: the hub's side.
 *
 * The hub keeps one outgoing connection to AWS IoT Core (MQTT over TLS, port 8883, its own certificate) and listens on
 * its own commands topic. Nothing on the home network is opened. A phone away from home asks Vincent's service, which
 * checks who it is and publishes the command; the hub checks it AGAIN (whose phone, the owner's rules, what may be done
 * from away, how old it is, whether it ran already), asks Home Assistant, and reports how it went over HTTPS to the
 * service (kept in an outbox until taken, so a report is never lost to a dropped line).
 *
 * The hub also keeps its "shadow" up to date: a heartbeat, whether Home Assistant is up and each added control's value,
 * so the phone sees the home as it is, with how fresh each value is.
 *
 * The certificate's private key is made here and never leaves the hub: the service is sent a certificate request.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Action, Control, ControlRequest, Device } from "../../../packages/core/src/index.ts";
import { ruleFor } from "../../../packages/core/src/index.ts";
import { Mqtt, type MqttOptions } from "./mqtt.ts";

// ---------------------------------------------------------------------------------------------------------------------
// What may be done from away, by kind. The service has its own list of verbs; this is the one that counts.
// Unlocking, turning an alarm off and opening a garage door or gate are allowed only when the person confirmed them on
// the phone (the command carries that mark, and the service will not send these without it). Never from away: a TV
// remote's keys, robots and valves.

export function remoteActions(c: Control): Action[] {
  switch (c.kind) {
    case "light": return ["on", "off", ...(c.dimmable ? (["brightness"] as Action[]) : []), ...(c.colors ? (["color"] as Action[]) : []), ...(c.whites ? (["white"] as Action[]) : [])];
    case "switch": return ["on", "off"];
    case "media": return ["play", "pause", "volume", "louder", "quieter", "mute", "next", "previous", "on", "off"];
    case "climate": return ["target", "low", "high", "mode"];
    case "lock": return ["lock", "unlock"];
    case "alarm": return ["arm", "disarm"];
    case "cover": return ["open", "close"];
    default: return [];
  }
}
const REASON: Record<string, string> = { key: "The TV remote only works at home." };
/** Lets someone in or stops the alarm watching: needs the person's confirmation on the phone. */
export const needsConfirm = (c: Control, action: string): boolean => action === "unlock" || action === "disarm" || (action === "open" && c.kind === "cover" && !!c.door);

/** Never from away, whatever the service lets through (it has the same list): wiping or setting up the home, joining a
 *  phone, moving the home, adding Matter devices, the live event stream, live camera video. */
const HOME_ONLY = [/^\/api\/erase\b/, /^\/api\/pair\b/, /^\/api\/setup\b/, /^\/api\/backup\b/, /^\/api\/restore\b/, /^\/api\/matter\b/, /^\/api\/events\b/, /^\/api\/cameras\/live\/[^/]+\/events\b/, /^\/api\/cameras\/[^/]+\/frame\b/, /^\/api\/update\b/];

/** What a phone away from home is shown for one control: a small value, never more than the screen needs. */
export function valueOf(c: Control): unknown {
  if (!c.available) return { off: 1 };
  switch (c.kind) {
    case "light": return { on: c.on ? 1 : 0, ...(c.dimmable && c.on ? { b: c.brightness } : {}) };
    case "switch": return { on: c.on ? 1 : 0 };
    case "media": return { s: c.state, ...(typeof c.volume === "number" ? { v: c.volume } : {}), ...(c.title ? { t: String(c.title).slice(0, 40) } : {}) };
    case "climate": return { m: c.mode, ...(c.current !== undefined ? { c: c.current } : {}), ...(c.target !== undefined ? { t: c.target } : {}), ...(c.low !== undefined ? { l: c.low, h: c.high } : {}), ...(c.doing ? { d: c.doing } : {}) };
    case "lock": return { locked: c.locked ? 1 : 0, ...(c.jammed ? { jam: 1 } : {}) };
    case "alarm": return { s: c.state };
    case "cover": return { open: c.open ? 1 : 0 };
    default: return undefined;
  }
}

/** The catalog the service shows phones: names, kinds, rooms and what may be done from away. Added devices only. */
export function catalogOf(devices: Device[], rooms: { id: string; name: string }[]): { rooms: { id: string; name: string }[]; controls: { id: string; name: string; kind: string; rooms: string[]; can: string[]; modes?: string[]; door?: boolean; code?: boolean }[] } {
  const controls = [];
  for (const d of devices) {
    if (d.status !== "added") continue;
    for (const c of d.controls) {
      const can = remoteActions(c);
      if (!can.length && valueOf(c) === undefined) continue;
      const name = c.name === d.name || d.controls.length === 1 ? d.name : `${d.name} ${c.name}`;
      controls.push({ id: c.id, name, kind: c.kind, rooms: d.rooms, can, ...(c.kind === "climate" && c.modes ? { modes: c.modes } : c.kind === "alarm" ? { modes: c.modes } : {}), ...(c.kind === "cover" && c.door ? { door: true } : {}), ...(c.kind === "alarm" && c.needsCode ? { code: true } : {}) });
    }
  }
  return { rooms: rooms.map((r) => ({ id: r.id, name: r.name })), controls };
}

// ---------------------------------------------------------------------------------------------------------------------
// A command as it arrives, checked.

export interface Command { schemaVersion: number; env: string; hub: string; commandId: string; device: string; issuedAt: string; expiresAt: string; action: string; target: string; args: { action: string; value?: number; mode?: string; rgb?: number; kelvin?: number; confirmed?: boolean; code?: string } }
export function parseCommand(payload: Buffer | string, expect: { env: string; hub: string }): { ok: true; cmd: Command } | { ok: false; why: string; id?: string; device?: string } {
  let m: any;
  try { m = JSON.parse(String(payload)); } catch { return { ok: false, why: "not JSON" }; }
  const id = typeof m?.commandId === "string" && /^[A-Za-z0-9-]{8,64}$/.test(m.commandId) ? m.commandId : undefined;
  const device = typeof m?.device === "string" && /^[a-f0-9]{16}$/.test(m.device) ? m.device : undefined;
  if (m?.schemaVersion !== 1) return { ok: false, why: "unknown schema", id, device };
  if (m.env !== expect.env || m.hub !== expect.hub) return { ok: false, why: "meant for another home", id, device };
  if (!id || !device) return { ok: false, why: "no id or device", id, device };
  if (m.action !== "control" || typeof m.target !== "string" || !/^[A-Za-z0-9_.:-]{1,64}$/.test(m.target) || !m.args || typeof m.args.action !== "string") return { ok: false, why: "not understood", id, device };
  if (!Number.isFinite(Date.parse(m.expiresAt)) || !Number.isFinite(Date.parse(m.issuedAt))) return { ok: false, why: "no times", id, device };
  return { ok: true, cmd: m as Command };
}

// ---------------------------------------------------------------------------------------------------------------------
// Commands already seen, here and at home: one key per (device, command id), kept a day. A command the app tried at home
// and then again from away (it could not tell whether the first went through) runs once.

export class Ledger {
  private seen = new Map<string, { state: string; at: number }>();
  private file?: string;
  constructor(file?: string) {
    this.file = file;
    if (file && existsSync(file)) { try { for (const [k, v] of Object.entries(JSON.parse(readFileSync(file, "utf8")))) this.seen.set(k, v as any); } catch { /* start afresh */ } }
  }
  private key(device: string, id: string) { return `${device}:${id}`; }
  get(device: string, id: string) { return this.seen.get(this.key(device, id)); }
  /** True when this is the first time: the command may run. */
  claim(device: string, id: string, now = Date.now()): boolean {
    const k = this.key(device, id);
    if (this.seen.has(k)) return false;
    this.seen.set(k, { state: "received", at: now });
    this.save(now);
    return true;
  }
  finish(device: string, id: string, state: string, now = Date.now()): void { const k = this.key(device, id), was = this.seen.get(k); this.seen.set(k, { state, at: was?.at ?? now }); this.save(now); }
  private save(now: number): void {
    for (const [k, v] of this.seen) if (now - v.at > 24 * 3_600_000) this.seen.delete(k);
    while (this.seen.size > 3000) this.seen.delete(this.seen.keys().next().value!);
    if (!this.file) return;
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.seen))); renameSync(tmp, this.file);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The certificate request, made here with Node's own crypto (no openssl on the hub). EC P-256, signed with SHA-256.

const der = (tag: number, body: Buffer) => {
  const n = body.length;
  const len = n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]);
  return Buffer.concat([Buffer.from([tag]), len, body]);
};
const seq = (...p: Buffer[]) => der(0x30, Buffer.concat(p));
const oid = (dotted: string) => {
  const [a, b, ...rest] = dotted.split(".").map(Number);
  const out = [a * 40 + b];
  for (let v of rest) { const bytes = [v & 0x7f]; v >>= 7; while (v > 0) { bytes.unshift((v & 0x7f) | 0x80); v >>= 7; } out.push(...bytes); }
  return der(0x06, Buffer.from(out));
};
const pem = (label: string, b: Buffer) => `-----BEGIN ${label}-----\n${b.toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END ${label}-----\n`;

export function makeKey(): string { return generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }) as string; }
export function makeCsr(keyPem: string, commonName: string): string {
  const key = createPrivateKey(keyPem);
  const spki = createPublicKey(key).export({ type: "spki", format: "der" }) as Buffer;
  const name = seq(der(0x31, seq(oid("2.5.4.3"), der(0x0c, Buffer.from(commonName, "utf8")))));
  const info = seq(der(0x02, Buffer.from([0])), name, spki, der(0xa0, Buffer.alloc(0)));
  const sig = cryptoSign("sha256", info, key); // DER (r, s) for an EC key
  return pem("CERTIFICATE REQUEST", seq(info, seq(oid("1.2.840.10045.4.3.2")), der(0x03, Buffer.concat([Buffer.from([0]), sig]))));
}

// ---------------------------------------------------------------------------------------------------------------------

export interface RemoteDeps {
  dir: string;
  /** Vincent's service: api/remote?op=… */
  call: (op: string, body: unknown) => Promise<{ status: number; j: any }>;
  hub: () => Promise<string>;
  devices: () => Promise<Device[]>;
  rooms: () => { id: string; name: string }[];
  phones: () => { id: string; keyHash: string; name: string; person: string; deny: string[]; owner: boolean }[];
  control: (req: ControlRequest) => Promise<void>;
  haUp: () => boolean;
  version: () => string;
  log: (who: string, what: string, kind: string) => void;
  words: (name: string, kind: string, action: string, value?: number, mode?: string) => string;
  /** The port this hub's own app service listens on: the app's requests from away are run against it, as the phone. */
  localPort?: number;
  /** For tests: the connection. */
  mqtt?: (o: MqttOptions) => Pick<Mqtt, "connect" | "subscribe" | "publish" | "close" | "connected"> & { onMessage: Mqtt["onMessage"]; onClose: Mqtt["onClose"] };
  now?: () => number;
  /** How long to wait after a control before reading it back for the report. */
  settleMs?: number;
}

interface Info { env: string; thing: string; endpoint: string; topics: { commands: string; responses: string; status: string }; hub: string }
interface Report { id: string; device: string; state: string; at: string; error?: string; observed?: unknown }

export class Remote {
  state: "off" | "waiting" | "provisioning" | "connecting" | "connected" | "retrying" = "off";
  lastError = "";
  connectedSince = "";
  handled = 0;
  private info?: Info;
  private conn?: ReturnType<NonNullable<RemoteDeps["mqtt"]>>;
  private stopped = true;
  private backoff = 2000;
  private timer?: NodeJS.Timeout;
  private beatTimer?: NodeJS.Timeout;
  private shadowTimer?: NodeJS.Timeout;
  private lastShadow = 0;
  private outbox: Report[] = [];
  private flushing = false;
  private sigs = { devices: "", catalog: "", values: "" };
  readonly ledger: Ledger;
  private files: { key: string; cert: string; info: string; outbox: string; ledger: string };

  private d: RemoteDeps;
  constructor(d: RemoteDeps) {
    this.d = d;
    const at = join(d.dir, "remote");
    mkdirSync(at, { recursive: true, mode: 0o700 });
    this.files = { key: join(at, "key.pem"), cert: join(at, "cert.pem"), info: join(at, "info.json"), outbox: join(at, "outbox.json"), ledger: join(at, "ledger.json") };
    this.ledger = new Ledger(this.files.ledger);
    try { this.outbox = JSON.parse(readFileSync(this.files.outbox, "utf8")); } catch { this.outbox = []; }
  }
  private now() { return (this.d.now ?? Date.now)(); }

  status() { return { state: this.state, env: this.info?.env, thing: this.info?.thing, connectedSince: this.connectedSince || undefined, lastError: this.lastError || undefined, handled: this.handled, waitingReports: this.outbox.length }; }

  start(): void { if (!this.stopped) return; this.stopped = false; this.run(); }
  stop(): void {
    this.stopped = true; this.state = "off";
    clearTimeout(this.timer); clearInterval(this.beatTimer); clearTimeout(this.shadowTimer);
    this.conn?.close("stopped"); this.conn = undefined;
  }

  /** Something in the home changed (a value, a device, a phone): brought up to date shortly. */
  changed(): void {
    if (this.state !== "connected" || this.shadowTimer) return;
    const wait = Math.max(1500, 5000 - (this.now() - this.lastShadow));
    this.shadowTimer = setTimeout(() => { this.shadowTimer = undefined; this.sync().catch((e) => this.note(`sync: ${e.message}`)); }, wait);
  }

  /** The home was erased or handed on: the service revokes every phone and the certificate; the hub forgets its own. */
  async reset(): Promise<void> {
    this.stop();
    const r = await this.d.call("reset", {});
    if (r.status !== 200) console.log(`[remote] reset not taken by the service (${r.status || "unreachable"}): ${r.j?.error ?? ""}`);
    rmSync(join(this.d.dir, "remote"), { recursive: true, force: true });
    this.info = undefined;
  }

  private note(why: string) { this.lastError = why; console.log(`[remote] ${why}`); }

  private later(ms: number) {
    clearTimeout(this.timer);
    if (this.stopped) return;
    this.timer = setTimeout(() => this.run(), ms); this.timer.unref?.();
  }
  private retry(why: string) {
    this.note(why);
    this.state = "retrying";
    const wait = Math.round(this.backoff * (0.7 + Math.random() * 0.6));
    this.backoff = Math.min(this.backoff * 2, 5 * 60_000);
    this.later(wait);
  }

  private async run(): Promise<void> {
    if (this.stopped) return;
    try {
      if (!(await this.provisioned())) return;
      this.state = "connecting";
      const key = readFileSync(this.files.key, "utf8"), cert = readFileSync(this.files.cert, "utf8"), info = this.info!;
      const conn = (this.d.mqtt ?? ((o) => new Mqtt(o)))({ host: info.endpoint, clientId: info.thing, key, cert, keepalive: 60 });
      this.conn = conn;
      conn.onMessage = (m) => { if (m.topic === info.topics.commands) this.onCommand(m.payload, m.ack).catch((e) => this.note(`command: ${e.message}`)); else m.ack(); };
      conn.onClose = (why) => {
        if (this.conn !== conn) return;
        this.conn = undefined; clearInterval(this.beatTimer);
        if (!this.stopped) this.retry(`connection lost: ${why}`);
      };
      await conn.connect();
      await conn.subscribe(info.topics.commands, 1);
      this.state = "connected"; this.connectedSince = new Date(this.now()).toISOString(); this.backoff = 2000; this.lastError = "";
      console.log(`[remote] connected to AWS IoT as ${info.thing}`);
      this.sigs.values = "";
      await this.sync();
      this.flush();
      clearInterval(this.beatTimer);
      this.beatTimer = setInterval(() => { this.sync(true).catch((e) => this.note(`heartbeat: ${e.message}`)); this.flush(); }, 4 * 60_000); this.beatTimer.unref?.();
    } catch (e) {
      this.conn?.close("failed"); this.conn = undefined;
      this.retry((e as Error).message);
    }
  }

  /** Has a certificate (asks for one when not). False = try again later; the reason is in lastError. */
  private async provisioned(): Promise<boolean> {
    const hub = await this.d.hub();
    if (existsSync(this.files.info) && existsSync(this.files.cert) && existsSync(this.files.key)) {
      try { const i = JSON.parse(readFileSync(this.files.info, "utf8")) as Info; if (i.hub === hub) { this.info = i; return true; } } catch { /* ask again */ }
    }
    this.state = "provisioning";
    if (!existsSync(this.files.key)) writeFileSync(this.files.key, makeKey(), { mode: 0o600 });
    const csr = makeCsr(readFileSync(this.files.key, "utf8"), `vincent-hub-${hub}`);
    let r = await this.d.call("provision", { csr });
    // The service already has a certificate for this home, but this hub lost its copy (a restore, a wiped disk): replace it.
    if (r.status === 409 && r.j?.code === "has-cert") r = await this.d.call("provision", { csr, rotate: true });
    if (r.status === 503 && r.j?.code === "off") { this.state = "waiting"; this.note("control from away is not switched on at Vincent's service yet"); this.later(60 * 60_000); return false; }
    if (r.status !== 200 || !r.j?.certificatePem || !r.j?.endpoint) { this.retry(`no certificate (${r.status || "service unreachable"}${r.j?.error ? `: ${r.j.error}` : ""})`); return false; }
    writeFileSync(this.files.cert, r.j.certificatePem, { mode: 0o600 });
    const info: Info = { env: r.j.env, thing: r.j.thing, endpoint: r.j.endpoint, topics: r.j.topics, hub };
    writeFileSync(this.files.info, JSON.stringify(info), { mode: 0o600 });
    this.info = info;
    this.sigs.devices = this.sigs.catalog = "";
    console.log(`[remote] certificate issued for ${info.thing} (${info.env})`);
    return true;
  }

  /** Phones, catalog and values, each sent only when it changed (values at least every few minutes, as the heartbeat). */
  private async sync(beat = false): Promise<void> {
    const info = this.info, conn = this.conn;
    if (!info || !conn?.connected) return;
    const phones = this.d.phones().map((p) => ({ id: p.id, keyHash: p.keyHash, name: p.name, person: p.person, deny: p.deny, owner: p.owner, remote: !p.deny.includes("remote") }));
    const ps = JSON.stringify(phones);
    if (ps !== this.sigs.devices) { const r = await this.d.call("devices", { devices: phones }); if (r.status === 200) this.sigs.devices = ps; else this.note(`phones not registered (${r.status})`); }
    const devices = await this.d.devices().catch(() => [] as Device[]);
    const catalog = catalogOf(devices, this.d.rooms());
    const cs = JSON.stringify(catalog);
    let fresh = false;
    if (cs !== this.sigs.catalog) { const r = await this.d.call("catalog", { ...catalog, connector: "1" }); if (r.status === 200) { this.sigs.catalog = cs; fresh = true; } else this.note(`catalog not sent (${r.status})`); }
    const ids = new Set(catalog.controls.map((c) => c.id));
    const values: Record<string, unknown> = {};
    let size = 0, trunc = false;
    for (const d of devices) for (const c of d.controls) {
      if (!ids.has(c.id)) continue;
      const v = valueOf(c); if (v === undefined) continue;
      const s = JSON.stringify(v).length + c.id.length + 4;
      if (size + s > 6000) { trunc = true; continue; } // a shadow holds 8 KB
      size += s; values[c.id] = v;
    }
    const vs = JSON.stringify(values);
    if (!beat && vs === this.sigs.values) return;
    const shadow = `$aws/things/${info.thing}/shadow/update`;
    // A new catalog replaces the old values outright, so a removed device does not linger.
    if (fresh) await conn.publish(shadow, JSON.stringify({ state: { reported: { devices: null } } }), 1);
    await conn.publish(shadow, JSON.stringify({ state: { reported: { beat: Math.floor(this.now() / 1000), connected: true, ha: this.d.haUp(), connector: "1", version: this.d.version(), trunc, devices: values } } }), 1);
    this.sigs.values = vs; this.lastShadow = this.now();
  }

  private report(r: Report): void {
    this.outbox.push(r);
    if (this.outbox.length > 500) this.outbox.splice(0, this.outbox.length - 500);
    this.saveOutbox();
    this.flush();
  }
  private saveOutbox() { const tmp = `${this.files.outbox}.tmp`; writeFileSync(tmp, JSON.stringify(this.outbox)); renameSync(tmp, this.files.outbox); }
  private flush(delay = 0): void {
    if (this.flushing || !this.outbox.length) return;
    this.flushing = true;
    setTimeout(async () => {
      let wait = 0;
      try {
        const batch = this.outbox.slice(0, 50);
        const r = await this.d.call("report", { reports: batch });
        if (r.status === 200) { this.outbox.splice(0, batch.length); this.saveOutbox(); } else wait = 15_000;
      } catch { wait = 15_000; }
      this.flushing = false;
      if (this.outbox.length) this.flush(wait || 0);
    }, delay).unref?.();
  }

  /**
   * One of the app's own requests, from a phone away from home: run against this hub's app service exactly as the phone
   * would at home (its own key, so its rules, PIN and refusals all hold), and the answer sent back to the service.
   */
  private async onHttp(m: any, ack: () => void): Promise<void> {
    ack();
    const info = this.info!;
    const id = typeof m.commandId === "string" && /^[A-Za-z0-9-]{8,64}$/.test(m.commandId) ? m.commandId : "", device = typeof m.device === "string" && /^[a-f0-9]{16}$/.test(m.device) ? m.device : "";
    if (!id || !device) return;
    const answer = (status: number, body: unknown) => this.d.call("reply", { requestId: id, device, status, body: typeof body === "string" ? body : JSON.stringify(body) }).then((r) => { if (r.status !== 200) this.note(`answer not taken (${r.status})`); });
    if (m.schemaVersion !== 1 || m.env !== info.env || m.hub !== info.hub) return void answer(400, { error: "That was meant for another home." });
    if (this.now() > Date.parse(m.expiresAt)) return; // the phone has stopped waiting
    if (!this.ledger.claim(device, id, this.now())) return;
    const key = String(m.key ?? ""), method = m.method === "POST" ? "POST" : "GET", path = String(m.path ?? "");
    const phone = this.d.phones().find((p) => p.id === device);
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(key) || createHash("sha256").update(key).digest("hex") !== phone?.keyHash) return void answer(401, { code: "pair", error: "This phone is no longer joined to the home." });
    if (phone.deny.includes("remote")) return void answer(403, { code: "rule", error: "The home's owner has turned off control from away for this phone." });
    if (!/^\/api\/[A-Za-z0-9_\-/.%?=&:,+~]{0,400}$/.test(path) || path.includes("..") || HOME_ONLY.some((r) => r.test(path))) return void answer(403, { code: "home-only", error: "That can only be done at home." });
    // Letting someone in or stopping the alarm, from away: only once the person said yes on the phone.
    if (method === "POST" && path === "/api/control" && m.confirmed !== true) {
      let b: any = {}; try { b = JSON.parse(String(m.body ?? "{}")); } catch { /* the hub's own answer says so */ }
      const c = (await this.d.devices().catch(() => [] as Device[])).flatMap((d) => d.controls).find((x) => x.id === b.id);
      if (c && needsConfirm(c, String(b.action))) return void answer(409, { code: "confirm", error: "Please confirm that first." });
    }
    this.handled++;
    try {
      const r = await fetch(`http://127.0.0.1:${this.d.localPort ?? 8870}${path}`, { method, headers: { Authorization: `Bearer ${key}`, "X-Vincent-Away": "1", ...(method === "POST" ? { "Content-Type": "application/json" } : {}) }, body: method === "POST" ? String(m.body ?? "{}") : undefined, signal: AbortSignal.timeout(12_000) });
      // A picture (a camera's still) travels as text: base64, with its kind, for the app to turn back into a picture.
      const type = r.headers.get("content-type") ?? "";
      let text = /^image\//.test(type) ? JSON.stringify({ picture: { type: type.split(";")[0], data: Buffer.from(await r.arrayBuffer()).toString("base64") } }) : await r.text();
      if (text.length > 3_400_000) text = JSON.stringify({ error: "That answer is too big to send away from home." });
      await answer(r.status, text);
      if (method === "POST") this.changed();
    } catch (e) { await answer(502, { error: `The hub could not do that: ${(e as Error).message}` }); }
  }

  private async onCommand(payload: Buffer, ack: () => void): Promise<void> {
    let peek: any; try { peek = JSON.parse(String(payload)); } catch { /* parseCommand says why */ }
    if (peek?.action === "http") return this.onHttp(peek, ack);
    const info = this.info!, at = () => new Date(this.now()).toISOString();
    const p = parseCommand(payload, { env: info.env, hub: info.hub });
    if (!p.ok) {
      ack();
      this.note(`command refused: ${p.why}`);
      if (p.id && p.device) this.report({ id: p.id, device: p.device, state: "failed", at: at(), error: "The hub did not understand that command." });
      return;
    }
    const cmd = p.cmd;
    // Written down before anything runs, so a second delivery (MQTT may deliver twice) is one command.
    const first = this.ledger.claim(cmd.device, cmd.commandId, this.now());
    ack();
    if (!first) { const was = this.ledger.get(cmd.device, cmd.commandId); console.log(`[remote] ${cmd.commandId} seen before (${was?.state}): not run again`); if (was && was.state !== "received") this.report({ id: cmd.commandId, device: cmd.device, state: was.state === "local" ? "succeeded" : was.state, at: at() }); return; }
    this.handled++;
    const done = (state: "succeeded" | "failed" | "expired", extra: Partial<Report> = {}) => { this.ledger.finish(cmd.device, cmd.commandId, state, this.now()); this.report({ id: cmd.commandId, device: cmd.device, state, at: at(), ...extra }); };
    this.report({ id: cmd.commandId, device: cmd.device, state: "received", at: at() });
    if (this.now() > Date.parse(cmd.expiresAt)) return done("expired", { error: "It reached the hub too late, so it was not done." });

    const phone = this.d.phones().find((x) => x.id === cmd.device);
    if (!phone) return done("failed", { error: "This phone is no longer joined to the home." });
    if (phone.deny.includes("remote")) return done("failed", { error: "The home's owner has turned off control from away for this phone." });
    let found: { c: Control; d: Device } | undefined;
    for (const d of await this.d.devices()) { const c = d.controls.find((x) => x.id === cmd.target); if (c && d.status === "added") { found = { c, d }; break; } }
    if (!found) return done("failed", { error: "That device is no longer in the home." });
    const { c, d } = found;
    const action = cmd.args.action as Action;
    if (!remoteActions(c).includes(action)) return done("failed", { error: REASON[action] ?? `${d.name} cannot do that from away.` });
    const rule = ruleFor(c.kind);
    if (rule && phone.deny.includes(rule)) return done("failed", { error: "This phone is not allowed to control that. The home's owner can change it in Settings." });
    if (!c.available) return done("failed", { error: `${d.name} is not responding.` });
    if (needsConfirm(c, action) && cmd.args.confirmed !== true) return done("failed", { error: "That needs confirming on the phone first." });
    const code = typeof cmd.args.code === "string" && /^[0-9]{4,8}$/.test(cmd.args.code) ? cmd.args.code : undefined;
    if (c.kind === "alarm" && c.needsCode && !code) return done("failed", { error: "The alarm wants its code for that." });
    if (action === "arm" && !(c.kind === "alarm" && c.modes.includes(cmd.args.mode as never))) return done("failed", { error: "The alarm cannot be set that way." });
    if (action === "mode" && c.kind === "climate" && c.modes && !c.modes.includes(String(cmd.args.mode))) return done("failed", { error: "That thermostat has no such mode." });

    this.report({ id: cmd.commandId, device: cmd.device, state: "executing", at: at() });
    try {
      await this.d.control({ id: c.id, action, ...(cmd.args.value !== undefined ? { value: cmd.args.value } : {}), ...(cmd.args.mode ? { mode: cmd.args.mode } : {}), ...(cmd.args.rgb !== undefined ? { rgb: cmd.args.rgb } : {}), ...(cmd.args.kelvin !== undefined ? { kelvin: cmd.args.kelvin } : {}), ...(code ? { code } : {}) });
    } catch (e) {
      return done("failed", { error: `${d.name} did not take it: ${String((e as Error).message).slice(0, 120)}` });
    }
    const words = this.d.words(c.name === d.name || d.controls.length === 1 ? d.name : `${d.name} ${c.name}`, c.kind, action, cmd.args.value, cmd.args.mode);
    if (words) this.d.log(`${phone.person || phone.name} (away)`, words, rule ?? "settings");
    // What the device says now, when it has had a moment: the phone shows it beside "done".
    await new Promise((r) => setTimeout(r, this.d.settleMs ?? 1500));
    const after = (await this.d.devices().catch(() => [] as Device[])).flatMap((x) => x.controls).find((x) => x.id === c.id);
    done("succeeded", after ? { observed: valueOf(after) } : {});
    this.changed();
  }
}

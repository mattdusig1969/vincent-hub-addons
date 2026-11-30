/**
 * Guest passes on the hub. A guest's phone opens the pass's link (or types its code) on the home's Wi-Fi, says a first
 * name and is given a key of its own. That key opens ONLY the routes here: the stay, the Wi-Fi, the owner's notes, and
 * the lights, music, TV, thermostat and shades of the rooms on the pass, while the stay is on. Checked on every
 * request, so a pass that ends, or that the owner ends early, stops working at that moment.
 */
import { randomInt, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { GUEST_USES, guestMay, stayState, type Control, type Device, type GuestPass, type GuestUse } from "../../../packages/core/src/index.ts";

const ACTIONS: Record<string, string[]> = {
  light: ["on", "off", "brightness", "color", "white"], switch: ["on", "off"],
  media: ["on", "off", "play", "pause", "volume", "louder", "quieter", "mute", "next", "previous"],
  climate: ["target", "low", "high", "mode"], cover: ["open", "close"],
};
/** Wrong codes, by where they came from: five in a row and that address waits a few minutes. Six digits do not survive guessing otherwise. */
const misses = new Map<string, { n: number; until: number }>();

export interface GuestDeps {
  store: {
    passes(): GuestPass[]; savePass(p: GuestPass): void; pairGuest(pass: string, name: string): string;
    guestInfo: { wifi?: { name: string; password: string }; notes?: string }; homeName: string; character: string; rooms(): { id: string; name: string }[];
  };
  devices: { all(): Promise<Device[]>; control(r: any): Promise<void> };
  zone: () => string;
  json: (res: ServerResponse, code: number, body: unknown) => void;
  body: (req: IncomingMessage) => Promise<any>;
  log: (who: string, what: string) => void;
}

const byCode = (d: GuestDeps, code: string) => d.store.passes().find((p) => p.code === code && stayState(p) !== "ended");
const ip = (req: IncomingMessage) => String(req.socket.remoteAddress ?? "");
function tooMany(req: IncomingMessage): boolean { const m = misses.get(ip(req)); return !!m && m.until > Date.now(); }
function missed(req: IncomingMessage) { const m = misses.get(ip(req)) ?? { n: 0, until: 0 }; m.n++; if (m.n >= 5) { m.n = 0; m.until = Date.now() + 5 * 60_000; } misses.set(ip(req), m); }
const stay = (d: GuestDeps, p: GuestPass) => ({ name: p.name, from: p.from, to: p.to, state: stayState(p), home: d.store.homeName, zone: d.zone() });

/** Before joining: a code typed or carried by the link. Answers who the stay is for and when, nothing more. */
export async function guestPublic(req: IncomingMessage, res: ServerResponse, path: string, d: GuestDeps): Promise<boolean> {
  if (path === "/api/guest/peek" || path === "/api/guest/join") {
    if (tooMany(req)) { d.json(res, 429, { code: "wait", error: "Too many wrong codes. Try again in a few minutes." }); return true; }
    const b = req.method === "POST" ? await d.body(req) : {};
    const code = String(b.code ?? new URL(req.url ?? "/", "http://hub").searchParams.get("c") ?? "").replace(/\D/g, "");
    const p = /^\d{6}$/.test(code) ? byCode(d, code) : undefined;
    if (!p) { missed(req); d.json(res, 404, { code: "none", error: "That code is not a stay at this home, or the stay has ended." }); return true; }
    misses.delete(ip(req));
    if (path === "/api/guest/peek") { d.json(res, 200, { ok: true, stay: stay(d, p) }); return true; }
    const name = String(b.name ?? "").trim().slice(0, 30) || "A guest";
    d.log(`${name} (guest)`, `Joined as a guest of "${p.name}"`);
    d.json(res, 200, { ok: true, key: d.store.pairGuest(p.id, name), stay: stay(d, p) });
    return true;
  }
  return false;
}

/** A joined guest's own routes. Anything else is refused: a guest key opens nothing of the household's. */
export async function guestApi(req: IncomingMessage, res: ServerResponse, path: string, guest: { pass: string; name: string }, d: GuestDeps): Promise<void> {
  const p = d.store.passes().find((x) => x.id === guest.pass);
  if (!p || stayState(p) === "ended") return d.json(res, 401, { code: "ended", error: "This stay has ended. Thank you for staying." });
  const on = stayState(p) === "active";
  // What the guest may touch: the things in the pass's rooms that its uses allow, and nothing that is a way into the house.
  const allowed = async () => (await d.devices.all())
    .filter((x) => x.status === "added" && x.rooms.some((r) => p.rooms.includes(r)))
    .map((x) => ({ ...x, controls: x.controls.filter((c) => c.available !== false && guestMay(p.use, c as Control & { door?: boolean })) }))
    .filter((x) => x.controls.length);
  if (req.method === "GET" && path === "/api/guest/home") {
    const info = d.store.guestInfo;
    return d.json(res, 200, {
      stay: stay(d, p), guest: guest.name, character: d.store.character, info: { wifi: info.wifi, notes: info.notes ?? "" },
      use: p.use.map((u) => GUEST_USES.find((x) => x.id === u)?.name).filter(Boolean),
      rooms: d.store.rooms().filter((r) => p.rooms.includes(r.id)), devices: on ? await allowed() : [],
    });
  }
  if (req.method === "POST" && path === "/api/guest/control") {
    if (!on) return d.json(res, 403, { code: "upcoming", error: "The controls open when your stay begins." });
    const b = await d.body(req);
    const c = (await allowed()).flatMap((x) => x.controls).find((x) => x.id === String(b.id ?? ""));
    if (!c || !(ACTIONS[c.kind] ?? []).includes(String(b.action))) return d.json(res, 403, { code: "rule", error: "That is not part of your stay." });
    await d.devices.control({ id: c.id, action: b.action, ...(Number.isFinite(Number(b.value)) ? { value: Number(b.value) } : {}), ...(typeof b.mode === "string" ? { mode: b.mode.slice(0, 20) } : {}), ...(Number.isFinite(Number(b.rgb)) ? { rgb: Number(b.rgb) } : {}), ...(Number.isFinite(Number(b.kelvin)) ? { kelvin: Number(b.kelvin) } : {}) });
    return d.json(res, 200, { ok: true });
  }
  return d.json(res, 403, { code: "guest", error: "A guest pass opens only the guest page." });
}

/** The owner's side: make, change, end and remove passes, and say what guests see. Behind the admin PIN. */
export async function guestOwner(req: IncomingMessage, res: ServerResponse, path: string, d: GuestDeps & { setInfo(i: { wifi?: { name: string; password: string }; notes?: string }): void; remove(id: string): void; say(what: string): void }): Promise<boolean> {
  if (path === "/api/guests" && req.method === "GET") { d.json(res, 200, { passes: d.store.passes(), info: d.store.guestInfo }); return true; }
  if (path === "/api/guests/info" && req.method === "POST") {
    const b = await d.body(req);
    const name = String(b.wifi?.name ?? "").trim().slice(0, 64), password = String(b.wifi?.password ?? "").slice(0, 64);
    d.setInfo({ ...(name ? { wifi: { name, password } } : {}), ...(String(b.notes ?? "").trim() ? { notes: String(b.notes).trim().slice(0, 1500) } : {}) });
    d.say("Changed what guests see");
    d.json(res, 200, { ok: true }); return true;
  }
  if (path === "/api/guests" && req.method === "POST") {
    const b = await d.body(req);
    const from = Date.parse(String(b.from)), to = Date.parse(String(b.to));
    if (!String(b.name ?? "").trim()) { d.json(res, 400, { error: "Who is the stay for?" }); return true; }
    if (!(from > 0) || !(to > from)) { d.json(res, 400, { error: "Check-out has to come after check-in." }); return true; }
    const rooms = (Array.isArray(b.rooms) ? b.rooms : []).map(String).filter((id: string) => d.store.rooms().some((r) => r.id === id));
    const use = (Array.isArray(b.use) ? b.use : []).filter((u: string) => GUEST_USES.some((x) => x.id === u)) as GuestUse[];
    const was = b.id ? d.store.passes().find((x) => x.id === String(b.id)) : undefined;
    if (b.id && !was) { d.json(res, 404, { error: "That pass is gone." }); return true; }
    // A fresh six-digit code, not one any stay still running holds.
    let code = was?.code ?? "";
    while (!code || d.store.passes().some((x) => x.code === code && x.id !== was?.id && stayState(x) !== "ended")) code = String(randomInt(100000, 1000000));
    const pass: GuestPass = { id: was?.id ?? randomBytes(6).toString("hex"), name: String(b.name).trim().slice(0, 40), code, from: new Date(from).toISOString(), to: new Date(to).toISOString(), rooms, use, ...(was?.joined ? { joined: was.joined } : {}) };
    d.store.savePass(pass);
    d.say(`${was ? "Changed" : "Made"} a guest pass for ${pass.name}`);
    d.json(res, 200, { ok: true, pass }); return true;
  }
  const one = /^\/api\/guests\/([a-f0-9]+)\/(end|delete)$/.exec(path);
  if (one && req.method === "POST") {
    const p = d.store.passes().find((x) => x.id === one[1]);
    if (!p) { d.json(res, 404, { error: "That pass is gone." }); return true; }
    if (one[2] === "end") { d.store.savePass({ ...p, ended: true }); d.say(`Ended the guest pass for ${p.name}`); }
    else { d.remove(p.id); d.say(`Deleted the guest pass for ${p.name}`); }
    d.json(res, 200, { ok: true }); return true;
  }
  return false;
}

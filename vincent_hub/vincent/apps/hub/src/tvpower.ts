/**
 * Switching on a television that is off.
 *
 * A TV that is off is not listening to its maker's usual commands; an LG wakes only to a "magic packet"
 * sent to its network card by its hardware address. So while a TV is on, the hub notes that address
 * (from the network's own table, by the TV's address in Home Assistant's records), and keeps it for when
 * the TV is off. The packet stays on the home network.
 */
import { createSocket } from "node:dgram";
import { connect } from "node:net";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { store } from "./store.ts";
import { MAKERS } from "./oui.ts";

const HA_DIR = process.env.VINCENT_HA_CONFIG ?? "/homeassistant";
const MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;

/** setup id -> the TV's address, for the makers whose TVs wake this way. Empty off a hub. */
async function tvHosts(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const text = await readFile(`${HA_DIR}/.storage/core.config_entries`, "utf8").catch(() => "");
  if (!text) return out;
  try {
    for (const e of JSON.parse(text)?.data?.entries ?? []) if (e?.domain === "webostv" && typeof e?.data?.host === "string") out.set(String(e.entry_id), e.data.host);
  } catch { /* not readable this time */ }
  return out;
}

/** address -> hardware address, for everything the hub has spoken to lately. */
export async function neighbours(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const text = await readFile("/proc/net/arp", "utf8").catch(() => new Promise<string>((ok) => execFile("arp", ["-an"], (_e, o) => ok(o ?? ""))));
  for (const line of text.split("\n")) {
    const ip = /(\d+\.\d+\.\d+\.\d+)/.exec(line)?.[1], mac = /(([0-9a-f]{1,2}:){5}[0-9a-f]{1,2})/i.exec(line)?.[1];
    if (ip && mac && !/^(00:){5}00$/.test(mac)) out.set(ip, mac.split(":").map((x) => x.padStart(2, "0")).join(":").toLowerCase());
  }
  return out;
}

/** Whether something answers at an address on the port an LG television listens on while it is on. */
function answers(host: string): Promise<boolean> {
  return new Promise((ok) => {
    const sock = connect({ host, port: 3001, timeout: 1500 });
    const done = (v: boolean) => { sock.destroy(); ok(v); };
    sock.once("connect", () => done(true)); sock.once("timeout", () => done(false)); sock.once("error", () => done(false));
  });
}
/**
 * Whether a machine is at an address right now: it accepts, or plainly refuses, on one of the ports. Silence is no answer
 * (the network's table can go on listing a machine for a while after it left).
 */
export async function machineAnswers(host: string, ports: number[]): Promise<boolean> {
  const one = (port: number) => new Promise<boolean>((ok) => {
    const sock = connect({ host, port, timeout: 1500 });
    const done = (v: boolean) => { sock.destroy(); ok(v); };
    sock.once("connect", () => done(true)); sock.once("timeout", () => done(false));
    sock.once("error", (e: NodeJS.ErrnoException) => done(e.code === "ECONNREFUSED"));
  });
  return (await Promise.all([...new Set(ports)].slice(0, 6).map(one))).some(Boolean);
}
/** Knocks on every address of the hub's networks once, which fills the network's table. */
export const walkNetwork = (): Promise<void> => findTv(["00:00:00:00:00:01"], true).then(() => {});
/** The hub's own addresses on the home network. */
export const ownAddresses = (): string[] => Object.values(networkInterfaces()).flatMap((nets) => (nets ?? []).filter((n) => n.family === "IPv4").map((n) => n.address));
/** For a television's setup: whether the TV is answering on the network right now (so it is on, whatever Home Assistant believes). */
export async function tvAnswers(entry: string): Promise<{ host: string; on: boolean } | undefined> {
  const host = (await tvHosts()).get(entry);
  return host ? { host, on: await answers(host) } : undefined;
}

/**
 * Where a television is now, by its hardware address: a router can hand a TV a new address, and Home Assistant goes on
 * knocking at the old one. The network's own table is read first; if the TV is not in it, every address on the hub's
 * networks is knocked on once (which fills the table) and it is read again.
 */
export async function findTv(macs: (string | undefined)[], walk = true): Promise<string | undefined> {
  const want = new Set(macs.filter((m): m is string => !!m && MAC.test(m)).map((m) => m.toLowerCase().replace(/-/g, ":")));
  if (!want.size) return undefined;
  const look = async () => { for (const [ip, mac] of await neighbours()) if (want.has(mac)) return ip; return undefined; };
  const known = await look();
  if (known || !walk) return known;
  const hosts: string[] = [];
  for (const nets of Object.values(networkInterfaces()) as { family: string; internal: boolean; address: string; netmask: string }[][]) for (const n of nets ?? []) {
    if (n.family !== "IPv4" || n.internal) continue;
    const ip = n.address.split(".").map(Number), mask = n.netmask.split(".").map(Number);
    const base = ip.map((b, i) => b & mask[i]), size = mask.reduce((t, b) => t * (256 - b), 1);
    if (size > 1024) continue; // a network too large to walk
    for (let k = 1; k < size - 1; k++) hosts.push([base[0], base[1], base[2] + Math.floor(k / 256), base[3] + (k % 256)].join("."));
  }
  for (let i = 0; i < hosts.length; i += 128) await Promise.all(hosts.slice(i, i + 128).map((h) => answers(h)));
  return look();
}

const LG = new Set((MAKERS.find((m) => m.brands.includes("lg_tv"))?.prefixes ?? "").split(" ").filter(Boolean));
const isLg = (mac: string) => LG.has(mac.replace(/:/g, "").slice(0, 6).toLowerCase());

const learned = new Map<string, number>();
/**
 * Notes the hardware address of a TV that Home Assistant is talking to right now. Only then: the address Home Assistant
 * has for a TV that is off may by now belong to something else (a router hands addresses round), and noting that
 * thing's hardware address as the TV's would send the hub looking for the wrong machine.
 */
export async function learnTv(entry: string): Promise<void> {
  if (Date.now() - (learned.get(entry) ?? 0) < 10 * 60_000) return;
  learned.set(entry, Date.now());
  const host = (await tvHosts()).get(entry);
  if (!host || !(await answers(host))) return;
  const mac = (await neighbours()).get(host);
  if (mac && store.tvMac(entry) !== mac) { store.setTvMac(entry, mac); console.log(`[tv] noted how to wake the TV at ${host}`); }
}

/**
 * Where else a television may be, when nothing answers at the address Home Assistant has for it: every machine that
 * answers the way an LG television does, somewhere other than `not`. One with the TV's own hardware address comes first;
 * then any other LG. (Home Assistant itself checks a candidate is the very same TV before it accepts the move.)
 */
export async function tvElsewhere(macs: (string | undefined)[], not: string, walk: boolean): Promise<{ ip: string; mac: string }[]> {
  const want = new Set(macs.filter((m): m is string => !!m && MAC.test(m)).map((m) => m.toLowerCase().replace(/-/g, ":")));
  if (walk) await findTv(["00:00:00:00:00:01"], true); // knock on every address once, which fills the network's table
  // An LG television that is on says so itself when the network is asked, within a couple of seconds and wherever it is.
  // Asked every time (it is one small question, not a knock on every door), so a TV that came back at a new address is found within a minute.
  const said = new Set(await lgAnnounced(2000).catch(() => [] as string[]));
  const table = await neighbours();
  const near = [...new Set([...said, ...table.keys()])].filter((ip) => { const mac = table.get(ip) ?? ""; return ip !== not && (said.has(ip) || want.has(mac) || isLg(mac)); }).map((ip) => ({ ip, mac: table.get(ip) ?? "" }));
  const up: { ip: string; mac: string }[] = [];
  for (const c of near) if (await answers(c.ip)) up.push(c);
  return up.sort((a, b) => Number(want.has(b.mac)) - Number(want.has(a.mac)));
}

/** Asks the home network which LG televisions are on (the way a TV announces itself); the addresses that answer. */
function lgAnnounced(ms: number): Promise<string[]> {
  return new Promise((ok) => {
    const from = new Set<string>();
    const sock = createSocket({ type: "udp4", reuseAddr: true });
    const done = () => { try { sock.close(); } catch { /* closed */ } ok([...from]); };
    sock.on("error", done);
    sock.on("message", (_m, r) => from.add(r.address));
    const q = Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: urn:lge-com:service:webos-second-screen:1\r\n\r\n`);
    sock.bind(() => { for (const at of [0, 500, 1000]) setTimeout(() => { try { sock.send(q, 1900, "239.255.255.250"); } catch { /* closed */ } }, at); });
    setTimeout(done, ms);
  });
}

/** Sends the wake-up to every hardware address given. True when anything was sent. */
export async function wakeTv(macs: (string | undefined)[]): Promise<boolean> {
  const list = [...new Set(macs.filter((m): m is string => !!m && MAC.test(m)).map((m) => m.toLowerCase().replace(/-/g, ":")))];
  if (!list.length) return false;
  // Out of every network the hub is on, to everyone on it: the TV is asleep and has no address to send to.
  const to = new Set(["255.255.255.255"]);
  for (const nets of Object.values(networkInterfaces())) for (const n of nets ?? []) {
    if (n.family !== "IPv4" || n.internal) continue;
    const ip = n.address.split(".").map(Number), mask = n.netmask.split(".").map(Number);
    to.add(ip.map((b, i) => (b & mask[i]) | (~mask[i] & 255)).join("."));
  }
  const sock = createSocket({ type: "udp4", reuseAddr: true });
  await new Promise<void>((ok) => sock.bind(0, () => { try { sock.setBroadcast(true); } catch { /* still try */ } ok(); }));
  const send = (buf: Buffer, addr: string, port: number) => new Promise<void>((ok) => sock.send(buf, port, addr, () => ok()));
  for (let round = 0; round < 3; round++) {
    for (const mac of list) {
      const bytes = Buffer.from(mac.split(":").map((x) => parseInt(x, 16)));
      const packet = Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => bytes)]);
      for (const addr of to) { await send(packet, addr, 9); await send(packet, addr, 7); }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  sock.close();
  return true;
}

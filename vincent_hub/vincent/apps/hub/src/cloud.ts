/**
 * Vincent's own service on the internet.
 *
 * The keys for the hosts' conversation and for pictures are not on any hub: a hub asks our service, which
 * holds them, counts what each home and device uses, and can say no when a home has had its day's worth.
 * A hub gets a name on our books the first time it asks, and keeps it (its copies carry it, so a replaced
 * hub is the same home to us).
 *
 * A hub given a key of its own in its settings (a developer's) asks Google directly instead.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir } from "./store.ts";

const CLOUD = (process.env.VINCENT_CLOUD ?? "https://vincent-cloud.vercel.app").replace(/\/$/, "");
const FILE = join(dir, "cloud.json");
let version = "";
export function cloudVersion(v: string): void { version = v; }

function ownKey(): string {
  if (process.env.VINCENT_TALK_KEY) return process.env.VINCENT_TALK_KEY;
  if (process.env.VINCENT_IMAGE_KEY) return process.env.VINCENT_IMAGE_KEY;
  try { const o = JSON.parse(readFileSync("/data/options.json", "utf8")); return String(o.talk_key || o.image_key || ""); } catch { return ""; }
}

let me: { hub: string; secret: string } | undefined;
let asking: Promise<{ hub: string; secret: string }> | undefined;
/** One name for the home, however many things ask at once. */
function who(): Promise<{ hub: string; secret: string }> {
  asking ??= whoNow().finally(() => { asking = undefined; });
  return asking;
}
async function whoNow(): Promise<{ hub: string; secret: string }> {
  if (me) return me;
  if (existsSync(FILE)) { try { const j = JSON.parse(readFileSync(FILE, "utf8")); if (j.hub && j.secret) return (me = j); } catch { /* ask again */ } }
  const r = await fetch(`${CLOUD}/api/register`, { method: "POST", signal: AbortSignal.timeout(12_000) });
  const j = (await r.json().catch(() => ({}))) as { hub?: string; secret?: string };
  if (!r.ok || !j.hub || !j.secret) throw new Error("Vincent's service did not answer");
  me = { hub: j.hub, secret: j.secret };
  writeFileSync(FILE, JSON.stringify(me), { mode: 0o600 });
  console.log(`[cloud] this home is known to Vincent's service as ${me.hub}`);
  return me;
}

/** This home's name on Vincent's books (asks for one the first time). */
export async function hubName(): Promise<string> { return (await who()).hub; }

/** One call to the control-from-away service (api/remote): the answer's status and body. Status 0 = not reached. */
export async function remoteCall(op: string, body: unknown, timeout = 15_000): Promise<{ status: number; j: any }> {
  try {
    const id = await who();
    const r = await fetch(`${CLOUD}/api/remote?op=${encodeURIComponent(op)}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${id.hub}.${id.secret}` }, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(timeout) });
    if (r.status === 401) me = undefined;
    return { status: r.status, j: await r.json().catch(() => ({})) };
  } catch (e) { return { status: 0, j: { error: (e as Error).message } }; }
}

/** Vincent's registration with a maker that asks every app for one (api/link). Nothing when that maker has not approved Vincent yet, or the service cannot be reached. */
export async function linkCredentials(driver: string): Promise<{ client_id: string; client_secret: string } | undefined> {
  try {
    const id = await who();
    const r = await fetch(`${CLOUD}/api/link`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${id.hub}.${id.secret}` }, body: JSON.stringify({ driver }), signal: AbortSignal.timeout(12_000) });
    const j = (await r.json().catch(() => ({}))) as { ok?: boolean; client_id?: string; client_secret?: string };
    return r.ok && j.ok && j.client_id && j.client_secret ? { client_id: j.client_id, client_secret: j.client_secret } : undefined;
  } catch { return undefined; }
}

/** The home has had its share for today, or our service has stopped it. */
export class CloudLimit extends Error {
  scope: string;
  constructor(scope: string) { super("limit"); this.scope = scope; }
}

export type GoogleKind = "talk" | "live" | "picture";
/**
 * Asks Google's service for something: `path` as Google names it (`v1beta/models/x:generateContent`), `body` as Google wants it.
 * The answer is Google's own, whichever way it travelled. Throws CloudLimit when the home may not ask again today.
 */
export async function google(path: string, body: unknown, o: { kind: GoogleKind; device?: string; timeout: number; /** What it was for, in the books: "recipes", "web", "scene". */ what?: string }): Promise<Response> {
  const key = ownKey();
  const init = { method: "POST", headers: { "Content-Type": "application/json" } as Record<string, string>, body: JSON.stringify(body), signal: AbortSignal.timeout(o.timeout) };
  if (key) return fetch(`https://generativelanguage.googleapis.com/${path}?${path.endsWith(":streamGenerateContent") ? "alt=sse&" : ""}key=${key}`, init);
  const id = await who();
  init.headers.Authorization = `Bearer ${id.hub}.${id.secret}`;
  const r = await fetch(`${CLOUD}/api/g?path=${encodeURIComponent(path)}&kind=${o.kind}&device=${encodeURIComponent(o.device ?? "")}&v=${encodeURIComponent(version)}${o.what ? `&what=${encodeURIComponent(o.what)}` : ""}`, init);
  if (r.status === 429) { const j = (await r.json().catch(() => ({}))) as { scope?: string }; console.log(`[cloud] ${o.kind} refused: ${j.scope ?? "limit"}`); throw new CloudLimit(String(j.scope ?? "home")); }
  if (r.status === 401) { me = undefined; console.log("[cloud] this home's name was not accepted"); }
  return r;
}

/**
 * One message for a phone's Lock Screen card, sent through our service (which holds the app's push key).
 * The answer is Apple's: `status` 200 when taken, otherwise its `reason`. Status 0 = our service could not be asked.
 */
export async function applePush(env: "production" | "sandbox", token: string, payload: object, priority: 5 | 10, kind?: "alert" | "widget"): Promise<{ status: number; reason?: string }> {
  try {
    const id = await who();
    const r = await fetch(`${CLOUD}/api/push`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${id.hub}.${id.secret}` }, body: JSON.stringify({ env, token, payload, priority, ...(kind ? { kind } : {}) }), signal: AbortSignal.timeout(15_000) });
    if (r.status === 401) me = undefined;
    if (!r.ok) return { status: 0, reason: r.status === 503 ? "service not ready" : r.status === 429 ? "service limit" : `service ${r.status}` };
    return (await r.json()) as { status: number; reason?: string };
  } catch (e) { return { status: 0, reason: `service: ${(e as Error).message}` }; }
}

/**
 * Tells Vincent's service whose home this is and what it has: the owner's name and email or mobile (given at setup),
 * the home's name and ZIP, and how many devices of each kind, rooms and phones. Sent at start, once a day and when the
 * owner's details change. It is how a home's use of the AI is tied to its owner's account and plan.
 */
export async function checkIn(about: () => Promise<Record<string, unknown>>): Promise<{ plan?: string; trialStarted?: string } | undefined> {
  // Every home checks in, even one with a developer's own key (its AI bill is not ours, but its owner is still a customer).
  try {
    const id = await who();
    const r = await fetch(`${CLOUD}/api/checkin`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${id.hub}.${id.secret}` }, body: JSON.stringify({ ...(await about()), version, ownKey: !!ownKey() }), signal: AbortSignal.timeout(15_000) });
    if (r.status === 401) me = undefined;
    if (!r.ok) { console.log(`[cloud] check-in not taken: ${r.status}`); return undefined; }
    return (await r.json()) as { plan?: string; trialStarted?: string };
  } catch (e) { console.log(`[cloud] check-in failed: ${(e as Error).message}`); return undefined; }
}

export interface Allowance {
  plan: string; unlimited: boolean; allowance: number | null; spent: number; allowanceLeft: number | null; topup: number; topupLeft: number;
  left: number | null; share: number | null; conversationsLeft: number | null; conversations: number; each: number; resets: string; runsOut: string | null;
  devices: { device: string; spent: number; uses: number; share: number }[]; topupOffer: { price: number; usd: number }; topupsThisMonth: number; simulated?: boolean;
}
let allowanceCache: { at: number; a: Allowance } | undefined;
/** This home's conversation allowance this month (the chat window's meter). Read at most once a minute; undefined if unread. */
export async function allowance(fresh = false): Promise<Allowance | undefined> {
  if (ownKey()) return undefined;
  if (!fresh && allowanceCache && Date.now() - allowanceCache.at < 60_000) return allowanceCache.a;
  try {
    const id = await who();
    const r = await fetch(`${CLOUD}/api/allowance`, { headers: { Authorization: `Bearer ${id.hub}.${id.secret}` }, signal: AbortSignal.timeout(12_000) });
    if (r.status === 401) me = undefined;
    if (!r.ok) return allowanceCache?.a;
    const a = (await r.json()) as Allowance;
    allowanceCache = { at: Date.now(), a };
    return a;
  } catch (e) { console.log(`[cloud] allowance unread: ${(e as Error).message}`); return allowanceCache?.a; }
}

/** A purchase from the meter: a top-up or the unlimited plan (simulated while the service says so). The new allowance, or why not. */
export async function buy(what: string): Promise<{ ok: boolean; error?: string; simulated?: boolean; a?: Allowance }> {
  try {
    const id = await who();
    const r = await fetch(`${CLOUD}/api/allowance`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${id.hub}.${id.secret}` }, body: JSON.stringify({ buy: what }), signal: AbortSignal.timeout(15_000) });
    const j = (await r.json().catch(() => ({}))) as Allowance & { error?: string; simulated?: boolean };
    if (!r.ok) return { ok: false, error: j.error ?? "The purchase did not go through." };
    allowanceCache = { at: Date.now(), a: j };
    return { ok: true, simulated: j.simulated, a: j };
  } catch { return { ok: false, error: "Vincent's service could not be reached. Try again in a moment." }; }
}

/** What one spoken conversation used (the phone talks to Google directly, so this is the only way it reaches the books). */
export async function reportLive(device: string, u: { model: string; seconds: number; readings: unknown[] }): Promise<void> {
  if (ownKey()) return;
  try {
    const id = await who();
    await fetch(`${CLOUD}/api/live-usage?device=${encodeURIComponent(device)}&v=${encodeURIComponent(version)}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${id.hub}.${id.secret}` }, body: JSON.stringify(u), signal: AbortSignal.timeout(15_000) });
  } catch (e) { console.log(`[cloud] live usage not reported: ${(e as Error).message}`); }
}

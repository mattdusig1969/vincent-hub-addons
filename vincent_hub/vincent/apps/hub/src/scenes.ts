/**
 * Runs scenes. A scene is a list of the same requests a tap on a control sends, so running
 * one is sending them all at once, and "put it back" is sending what was there before.
 */
import { randomBytes } from "node:crypto";
import type { ControlRequest, Device, SceneWhen, TriggerTo } from "../../../packages/core/src/index.ts";
import { HOLD_MINUTES, LAST_MINUTES, ROOM_KINDS, SCENE_ICONS, canHold, isTriggerTo, sceneCan, stepFits, stepNow } from "../../../packages/core/src/index.ts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir } from "./store.ts";
import type { Devices } from "./devices.ts";
import type { Media } from "./media.ts";

/** What a scene may ask of a control. No "unlock": a scene never opens a door. No thermostats yet. */
const ALLOWED = new Set(["on", "off", "brightness", "open", "close", "lock", "play", "pause", "start", "dock", "set", "choose", "press"]);
const KINDS = new Set(["favourite", "playlist", "radio", "input", "sxm", "spotify", "amazon"]);
const UNDO_FOR = 5 * 60_000;

export const isRoomKind = (k: unknown): boolean => ROOM_KINDS.some((x) => x.id === k);
export const sceneIcon = (i: unknown): string => (typeof i === "string" && i in SCENE_ICONS ? i : "spark");

/** A schedule as the app sent it, kept only if it makes sense. */
export function cleanWhen(raw: any): SceneWhen | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const event = raw.at === "event" && raw.event && typeof raw.event === "object" && String(raw.event.id ?? "") && isTriggerTo(raw.event.to) ? { id: String(raw.event.id).slice(0, 200), to: raw.event.to as TriggerTo, name: String(raw.event.name ?? "").slice(0, 60) || "something" } : undefined;
  const at = event ? "event" : raw.at === "sunrise" || raw.at === "sunset" ? raw.at : "time";
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw.time)) ? String(raw.time) : "19:00";
  const days = [...new Set((Array.isArray(raw.days) ? raw.days : []).map(Number).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() as number[];
  const offset = Math.max(-180, Math.min(180, Math.round(Number(raw.offset) || 0)));
  const hhmm = (v: unknown) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)) ? String(v) : "");
  const between = event && raw.between && hhmm(raw.between.from) && hhmm(raw.between.to) && raw.between.from !== raw.between.to ? { from: hhmm(raw.between.from), to: hhmm(raw.between.to) } : undefined;
  const held = event && canHold(event.to) && HOLD_MINUTES.includes(Number(raw.held)) ? Number(raw.held) : 0;
  return { on: !!raw.on && days.length > 0 && (raw.at !== "event" || !!event), at, time, offset, days, ...(event ? { event } : {}), ...(between ? { between } : {}), ...(event && raw.dark === true ? { dark: true } : {}), ...(held ? { held } : {}) };
}
/** The "or also" times, kept only when they are on: at most three more. */
export const cleanAlso = (raw: unknown): SceneWhen[] => (Array.isArray(raw) ? raw : []).map(cleanWhen).filter((w): w is SceneWhen => !!w?.on).slice(0, 3);
/** "Turn it back after", in minutes: one of the offered choices, or none. */
export const cleanLasts = (raw: unknown): number => (LAST_MINUTES.includes(Number(raw)) ? Number(raw) : 0);
/** A scene's notification: its words, and the phones and tablets it goes to (none named = all). */
export const cleanNotify = (raw: any): { text: string; to: string[] } | undefined => cleanAnnounce(raw);

/** A scene's announcement as the app sent it: the words, and the phones and tablets it is said on (none named = all). */
export function cleanAnnounce(raw: any): { text: string; to: string[] } | undefined {
  const text = String(raw?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!text) return undefined;
  return { text, to: (Array.isArray(raw.to) ? raw.to : []).map((x: unknown) => String(x).slice(0, 40)).filter(Boolean).slice(0, 40) };
}

/** Keeps only steps a scene is allowed to hold, one per control. */
export function cleanSteps(raw: unknown): ControlRequest[] {
  const seen = new Set<string>(), out: ControlRequest[] = [];
  for (const s of Array.isArray(raw) ? raw : []) {
    const id = String(s?.id ?? ""), action = String(s?.action ?? "");
    if (!id || seen.has(id) || !ALLOWED.has(action)) continue;
    seen.add(id);
    if (action === "brightness") {
      const kelvin = Number(s.kelvin), rgb = Number(s.rgb);
      out.push({ id, action, value: Math.min(100, Math.max(1, Math.round(Number(s.value) || 1))), ...(kelvin >= 1500 && kelvin <= 9000 ? { kelvin: Math.round(kelvin) } : s.rgb !== undefined && rgb >= 0 && rgb <= 0xffffff ? { rgb: Math.round(rgb) } : {}) });
    } else if (action === "play") {
      // A scene starts something particular; "carry on playing" is only for putting a room back.
      const item = s.item;
      if (!item || !KINDS.has(String(item.kind)) || !String(item.id ?? "")) { seen.delete(id); continue; }
      const volume = Number(s.value);
      out.push({ id, action, item: { kind: String(item.kind), id: String(item.id).slice(0, 400), title: String(item.title ?? "").slice(0, 80) }, ...(s.value !== undefined && volume >= 0 && volume <= 100 ? { value: Math.round(volume) } : {}) });
    } else if (action === "set") {
      // A general setting given a number (a timer's minutes): kept only with its number.
      const value = Number(s.value);
      if (s.value === undefined || s.value === null || !Number.isFinite(value)) { seen.delete(id); continue; }
      out.push({ id, action, value });
    } else if (action === "choose") {
      // A general setting given one of its choices (a foot warmer to "high"): kept only with the choice.
      const option = String(s.option ?? "").slice(0, 120);
      if (!option) { seen.delete(id); continue; }
      out.push({ id, action, option });
    } else out.push({ id, action: action as ControlRequest["action"] });
    if (out.length >= 200) break;
  }
  return out;
}

/**
 * A scene that lasts a while (the porch light on for 15 minutes) and the moment it puts things back. Kept on disk,
 * so an update or a restart in between still puts them back. `set` is what the scene set: a thing changed by someone
 * since is left as they left it.
 */
interface Back { scene: string; name: string; at: number; before: ControlRequest[]; set: ControlRequest[] }
const BACKS = join(dir, "scene-backs.json");

/** Whether a thing is still as a scene set it, so putting it back would not undo someone's own change. */
function stillAsSet(step: ControlRequest, c: Device["controls"][number]): boolean {
  const now = stepNow(c);
  if (!now) return false;
  if (step.action === "brightness") return now.action === "brightness" ? Math.abs((now.value ?? 0) - (step.value ?? 0)) <= 4 : now.action === "on";
  if (step.action === "on") return now.action === "on" || now.action === "brightness" || (now.action === "play" && c.kind === "media");
  if (step.action === "play") return c.kind === "media" && now.action !== "pause" && now.action !== "off";
  if (step.action === "set") return now.action === "set" && now.value === step.value;
  if (step.action === "choose") return now.action === "choose" && now.option === step.option;
  return now.action === step.action;
}

export class Scenes {
  private devices: Devices;
  private media: Media;
  private undo = new Map<string, { steps: ControlRequest[]; until: number }>();
  private backs: Back[] = [];
  constructor(devices: Devices, media: Media) {
    this.devices = devices; this.media = media;
    try { if (existsSync(BACKS)) this.backs = JSON.parse(readFileSync(BACKS, "utf8")); } catch { this.backs = []; }
    setInterval(() => this.backsDue().catch(() => {}), 15_000);
  }
  private saveBacks() { try { writeFileSync(BACKS, JSON.stringify(this.backs)); } catch { /* next time */ } }
  /** The scenes waiting to put things back, for showing ("Porch light goes back at 9:15"). */
  waiting(): { scene: string; at: number }[] { return this.backs.map((b) => ({ scene: b.scene, at: b.at })); }

  /** Puts back what each lasting scene changed, once its time is up. */
  private async backsDue() {
    const due = this.backs.filter((b) => b.at <= Date.now());
    if (!due.length) return;
    this.backs = this.backs.filter((b) => b.at > Date.now());
    this.saveBacks();
    const all = await this.devices.all();
    for (const b of due) {
      const now = this.known(b.set, all);
      const keep = b.before.filter((x) => now.some((n) => n.step.id === x.id && stillAsSet(n.step, n.c)));
      const failed = await this.send(this.known(keep, all).map((l) => l.step));
      console.log(`[scenes] "${b.name}" put back ${keep.length - failed} of ${b.before.length}${keep.length < b.before.length ? ` (${b.before.length - keep.length} changed since, left as they are)` : ""}`);
    }
  }

  /**
   * Sets everything the steps name. Returns how many did not take, and a ticket to put the room back as it was.
   * `lasts` (minutes): put things back after that long. A scene set off again while it is waiting only waits longer,
   * so a light kept on by someone moving stays on, and goes back to how it was before the first time.
   */
  async run(steps: ControlRequest[], lasting?: { scene: string; name: string; minutes: number }): Promise<{ done: number; failed: number; undo: string }> {
    const all = await this.devices.all();
    const live = this.known(steps, all);
    // How each thing is now, so it can be put back.
    // A TV not answering is off: putting it back means off again, not on.
    const before = live.map(({ c }) => (!c.available && c.kind === "media" ? { id: c.id, action: "off" as const } : stepNow(c))).filter((s): s is ControlRequest => !!s);
    if (lasting?.minutes) {
      const at = Date.now() + lasting.minutes * 60_000, was = this.backs.find((b) => b.scene === lasting.scene);
      if (was) was.at = at;
      else this.backs.push({ scene: lasting.scene, name: lasting.name, at, before, set: live.map((l) => l.step) });
      this.saveBacks();
    }
    const failed = await this.send(live.map((l) => l.step));
    const undo = randomBytes(8).toString("hex");
    for (const [k, v] of this.undo) if (v.until < Date.now()) this.undo.delete(k);
    this.undo.set(undo, { steps: before, until: Date.now() + UNDO_FOR });
    return { done: live.length - failed, failed, undo };
  }

  /** Puts back what a run changed. False when the ticket is too old. */
  async back(ticket: string): Promise<boolean> {
    const kept = this.undo.get(ticket);
    this.undo.delete(ticket);
    if (!kept || kept.until < Date.now()) return false;
    await this.send(this.known(kept.steps, await this.devices.all()).map((l) => l.step));
    return true;
  }

  /** Steps whose control is still there, on a device the household added, and answering. */
  private known(steps: ControlRequest[], all: Device[]) {
    const out: { step: ControlRequest; c: Device["controls"][number] }[] = [];
    for (const step of steps) {
      for (const d of all) {
        if (d.status !== "added") continue;
        const c = d.controls.find((x) => x.id === step.id);
        // A TV that is off often reads as not answering (an LG is "unavailable" until woken): a step that switches it on
        // or picks its input still goes, since waking it is the step's whole point.
        const wakes = c?.kind === "media" && (step.action === "on" || (step.action === "play" && step.item?.kind === "input"));
        if (c && (c.available || wakes) && sceneCan(c) && stepFits(step, c)) out.push({ step, c });
      }
    }
    return out;
  }

  /** One step. A speaker told what to play is set to its volume first, so it never starts too loud. */
  private async one(s: ControlRequest): Promise<void> {
    if (s.action !== "play" || !s.item) return this.devices.control(s);
    // A TV asked for an input or an app: it has to be on and awake first, and that takes a while.
    if (s.item.kind === "input") {
      await this.devices.powerOn(s.id);
      await this.media.play(s.id, s.item);
      return;
    }
    if (s.value !== undefined) await this.devices.control({ id: s.id, action: "volume", value: s.value });
    await this.media.play(s.id, s.item);
  }

  private async send(steps: ControlRequest[]): Promise<number> {
    const results = await Promise.allSettled(steps.map((s) => this.one(s)));
    const bad = results.filter((r) => r.status === "rejected");
    if (bad.length) console.log(`[scenes] ${bad.length} of ${steps.length} did not take: ${(bad[0] as PromiseRejectedResult).reason?.message ?? "?"}`);
    return bad.length;
  }
}

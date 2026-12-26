/**
 * Habits: what each phone or tablet does at about the same time most days, so Home can offer it with one tap.
 *
 * Written down: the alarm set or turned off, a scene run, something played on a speaker. Each with the device that
 * did it and when. Kept for eight days, on the hub only.
 *
 * A habit is the same thing done by the same device on 3 of the 5 days before today, all inside one two-hour stretch
 * of the day. It is offered from half an hour before the earliest of those times to half an hour after the latest.
 * It is not offered once anyone in the house has done it today (the alarm panel itself counts as someone).
 * Nothing here ever acts: it only says what to offer.
 */
import { store } from "./store.ts";

export interface HabitDid { key: string; /** The device that did it; "" when it was seen to happen with no device of ours asking. */ dev: string; at: number }
/** What a key means, as it was last done: enough to offer it and do it again. */
export interface HabitWhat { title: string; /** Played: the speaker and what was sent to it. */ speaker?: string; item?: Record<string, unknown> }
export interface HabitsSaved { did: HabitDid[]; what: Record<string, HabitWhat>; /** device id -> keys it asked never to be offered. */ drops: Record<string, string[]> }

const KEEP_MS = 8 * 86_400_000, DAYS = 5, NEED = 3, SPAN = 120, EDGE = 30;

const formats = new Map<string, Intl.DateTimeFormat>();
/** The day (counted in whole days) and the minute of the day at the home. */
export function homeTime(at: number, zone: string): { day: number; min: number } {
  let f = formats.get(zone);
  if (!f) { try { f = new Intl.DateTimeFormat("en-CA", { timeZone: zone || undefined, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); } catch { f = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); } formats.set(zone, f); }
  const p = Object.fromEntries(f.formatToParts(new Date(at)).map((x) => [x.type, Number(x.value)]));
  return { day: Math.round(Date.UTC(p.year, p.month - 1, p.day) / 86_400_000), min: (p.hour % 24) * 60 + p.minute };
}

/** The keys this device has a habit of doing about now, and that nobody has done yet today. */
export function habitsNow(did: HabitDid[], dev: string, now: number, zone: string): string[] {
  const here = homeTime(now, zone), out: string[] = [];
  const byKey = new Map<string, { day: number; min: number }[]>();
  for (const e of did) {
    if (e.dev !== dev) continue;
    const t = homeTime(e.at, zone);
    if (t.day >= here.day || t.day < here.day - DAYS) continue;
    (byKey.get(e.key) ?? byKey.set(e.key, []).get(e.key)!).push(t);
  }
  for (const [key, evs] of byKey) {
    // The two-hour stretch that holds the most days.
    let best: { start: number; span: number; days: number } | undefined;
    for (const c of evs) {
      const inside = evs.map((e) => ({ day: e.day, off: (e.min - c.min + 1440) % 1440 })).filter((e) => e.off <= SPAN);
      const days = new Set(inside.map((e) => e.day)).size;
      if (days >= NEED && (!best || days > best.days)) best = { start: c.min, span: Math.max(...inside.map((e) => e.off)), days };
    }
    if (!best) continue;
    const into = (here.min - (best.start - EDGE) + 1440) % 1440; // minutes since the offer opened today
    if (into > best.span + 2 * EDGE) continue;
    // Done already, by anyone, since a little before the offer opened: nothing to offer today.
    const since = now - (into + 180) * 60_000;
    if (did.some((e) => e.key === key && e.at >= since)) continue;
    out.push(key);
  }
  return out;
}

export const habits = {
  /** Writes down that something was done. */
  note(key: string, dev: string, what?: HabitWhat): void {
    const h = store.habits(), now = Date.now();
    h.did = [...h.did.filter((e) => now - e.at < KEEP_MS), { key, dev, at: now }].slice(-3000);
    if (what) h.what[key] = what;
    const live = new Set(h.did.map((e) => e.key));
    for (const k of Object.keys(h.what)) if (!live.has(k)) delete h.what[k];
    store.setHabits(h);
  },
  /** Something seen to happen by itself (the alarm changed at its own panel): written down unless a device of ours just did it. */
  seen(key: string): void {
    const now = Date.now();
    if (store.habits().did.some((e) => e.key === key && now - e.at < 180_000)) return;
    habits.note(key, "");
  },
  now(dev: string, zone: string): { key: string; what?: HabitWhat }[] {
    const h = store.habits(), drops = h.drops[dev] ?? [];
    return habitsNow(h.did, dev, Date.now(), zone).filter((k) => !drops.includes(k)).map((key) => ({ key, what: h.what[key] }));
  },
  drop(dev: string, key: string): void {
    const h = store.habits();
    h.drops[dev] = [...new Set([...(h.drops[dev] ?? []), key])].slice(-200);
    store.setHabits(h);
  },
};

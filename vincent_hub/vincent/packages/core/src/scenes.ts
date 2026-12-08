/**
 * Scenes: one tap sets several things in a room (or the whole home) the way the household likes them.
 *
 * A scene is nothing more than a list of the same requests the app sends when a person
 * taps a control. This file holds everything both sides need to agree on: what a scene is,
 * which scenes suit which kind of room, how to say what a scene does in plain words, and
 * how to tell whether a room is already set the way a scene sets it.
 * The hub keeps the scenes and runs them; the app (and the demo home) work out the suggestions.
 */
import type { Control, ControlRequest, Device, Room } from "./index.ts";

/** A scene's room when it is for the whole home. */
export const WHOLE_HOME = "";
/** Whether a scene shows in this room's row: the room's own, or one made for several rooms that include it. */
export const sceneIn = (s: { room: string; rooms?: string[]; steps?: unknown[]; announce?: unknown; notify?: unknown; auto?: string }, room: string): boolean => !alertOnly(s) && (s.rooms?.length ? room !== WHOLE_HOME && s.rooms.includes(room) : s.room === room);
/** A scene that only lets people know (a notification) and sets nothing: it is not a button to tap, so it is listed apart. */
export const alertOnly = (s: { steps?: unknown[]; announce?: unknown; notify?: unknown; auto?: string }): boolean => !!s.notify && !s.steps?.length && !s.announce && !s.auto;

export interface Scene {
  id: string;
  name: string;
  /** Room id, or WHOLE_HOME. */
  room: string;
  /** A scene for several rooms names them here (room ids), and its `room` is WHOLE_HOME. It shows in each of those rooms, and not under the whole home. */
  rooms?: string[];
  icon: string;
  steps: ControlRequest[];
  /** Something said aloud, in the host's voice, on the home's phones and tablets when it runs. `to` = the ones it is said on (device ids); empty = all of them. Heard where Vincent is open. */
  announce?: { text: string; to: string[] };
  /** When it runs by itself, if it does. */
  when?: SceneWhen;
  /** More times it runs by itself: "at 10 PM, or when the front door is locked". Any one of them runs it. */
  also?: SceneWhen[];
  /** Minutes after running that it puts back what it changed (the porch light on for 15 minutes), if it does. */
  lasts?: number;
  /** A notification sent to the household's phones and tablets when it runs. `to` = device ids; empty = all of them. */
  notify?: { text: string; to: string[] };
  /** What the household says to a host to run it, beyond its name: "load up PlayStation". */
  says?: string[];
  /** "off" = the home's own Everything off: its steps are worked out afresh each time, so lights and speakers added later are included. */
  auto?: "off";
  /** For an "off" scene: the things the household took out of it. Everything else in the home, now and later, is still switched off. */
  except?: string[];
}

/** A name for a scene, worked out from what it does and where: "Watch YouTube", "Dinner Jazz", "Movie Night", "Kitchen Off". */
export function suggestName(scene: { room: string; rooms?: string[]; steps: ControlRequest[] }, devices: Device[], rooms: Room[]): string {
  const where = scene.room ? rooms.find((r) => r.id === scene.room)?.name ?? "" : "";
  const control = (id: string) => { for (const d of devices) { const c = d.controls.find((x) => x.id === id); if (c) return c; } return undefined; };
  const acts = scene.steps.map((s) => ({ s, c: control(s.id) })).filter((x): x is { s: ControlRequest; c: Control } => !!x.c);
  if (!acts.length) return "";
  const title = (t: string) => t.replace(/\s+/g, " ").trim().replace(/\b[a-z]/g, (m) => m.toUpperCase()).slice(0, 30).trim();
  const lights = acts.filter((x) => x.c.kind === "light" || x.c.kind === "switch");
  const low = lights.length > 0 && lights.every((x) => x.s.action === "off" || (x.s.action === "brightness" && (x.s.value ?? 100) <= 45));
  const app = acts.find((x) => x.s.action === "play" && x.s.item?.kind === "input");
  const tvOn = acts.find((x) => x.c.kind === "media" && isScreen(x.c) && (x.s.action === "on" || x.s.action === "play"));
  const music = acts.find((x) => x.s.action === "play" && x.s.item && x.s.item.kind !== "input");
  if (tvOn && low) return "Movie Night";
  if (app) return title(`${/playstation|xbox|nintendo|switch|game/i.test(app.s.item!.title) ? "Play" : "Watch"} ${app.s.item!.title}`);
  if (tvOn) return title(where ? `${where} TV` : "TV On");
  if (music) return title(music.s.item!.title);
  const allOff = acts.every((x) => x.s.action === "off" || x.s.action === "pause" || x.s.action === "lock" || x.s.action === "close");
  if (allOff && acts.some((x) => x.s.action === "lock") && acts.length > 2) return where ? title(`${where} Good Night`) : "Good Night";
  if (acts.every((x) => x.c.kind === "lock")) return "Lock Up";
  if (allOff) return title(where ? `${where} Off` : "Everything Off");
  if (lights.length === acts.length) return title(`${where ? `${where} ` : ""}${low ? "Low Lights" : "Lights On"}`);
  return "";
}

/**
 * A thing to say that would run this scene, worked out from what it does: "play the highway in the kitchen",
 * "watch apple tv in the family room", "lights off in the office". "" when nothing better than its name comes to mind.
 */
export function suggestSays(scene: { name: string; room: string; rooms?: string[]; steps: ControlRequest[] }, devices: Device[], rooms: Room[]): string {
  const where = scene.room ? rooms.find((r) => r.id === scene.room)?.name : scene.rooms?.length ? undefined : "";
  const inRoom = where ? ` in the ${where.toLowerCase()}` : "";
  const control = (id: string) => { for (const d of devices) { const c = d.controls.find((x) => x.id === id); if (c) return c; } return undefined; };
  const tidy = (t: string) => t.toLowerCase().replace(/["“”().,:]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
  const music = scene.steps.find((s) => s.action === "play" && s.item && s.item.kind !== "input");
  const screen = scene.steps.find((s) => s.action === "play" && s.item?.kind === "input");
  let said = "";
  if (music) {
    // The name often says it better than the station does ("Country Music" for a scene playing The Highway).
    const named = tidy(scene.name).replace(/\b(music|scene|time|playlist)\b/g, "").trim();
    const title = tidy(music.item!.title);
    said = `play ${named && named.length > 2 && !/^(play|listen)/.test(named) ? named : title}${inRoom}`;
  } else if (screen) {
    const title = tidy(screen.item!.title);
    said = `${/playstation|xbox|nintendo|switch|game/.test(title) ? "play" : "watch"} ${title.replace(/^hdmi.*$/, tidy(scene.name))}${inRoom}`;
  } else {
    const acts = scene.steps.map((s) => ({ s, c: control(s.id) })).filter((x) => x.c);
    const lights = acts.filter((x) => x.c!.kind === "light");
    if (acts.length && lights.length === acts.length) {
      const off = lights.every((x) => x.s.action === "off"), dim = lights.every((x) => x.s.action === "brightness" && (x.s.value ?? 100) <= 40);
      said = `${off ? "lights off" : dim ? "dim the lights" : "lights on"}${inRoom}`;
    } else if (acts.length && acts.every((x) => x.c!.kind === "lock")) said = "lock the doors";
  }
  said = said.replace(/\s+/g, " ").trim();
  return said && said !== tidy(scene.name) ? said : "";
}

/** What was typed as the things to say, tidied: a few short phrases. */
export const cleanSays = (v: unknown): string[] =>
  (Array.isArray(v) ? v : String(v ?? "").split(/[,\n]/)).map((x) => String(x).replace(/["“”]/g, "").replace(/^\s*(hey|ok|okay)\s+\w+\s+/i, "").trim().slice(0, 60)).filter((x) => x && !/^(hey|ok|okay)\s+\w+$/i.test(x)).slice(0, 4);
/** A scene's schedule: a time of day, or the sun, on chosen days. */
export interface SceneWhen {
  on: boolean;
  /** "event" = when something in the house happens (a door opens, a lock is unlocked), on the chosen days. */
  at: "time" | "sunrise" | "sunset" | "event";
  /** For at = "event": the thing watched (control id), what it must do, and its name as it was when chosen. */
  event?: { id: string; to: TriggerTo; name: string };
  /** For at = "event": it only counts between these two times of day ("HH:MM"; the second may be past midnight). */
  between?: { from: string; to: string };
  /** For at = "event": it only counts while the sun is down. */
  dark?: boolean;
  /** For at = "event": it runs only once the thing has stayed that way this many minutes ("the garage has been open for 15 minutes"). */
  held?: number;
  /** "HH:MM", 24-hour, for at = "time". */
  time: string;
  /** Minutes after (or, negative, before) the sun, for at = "sunrise" / "sunset". */
  offset: number;
  /** Days of the week it runs, 0 = Sunday. */
  days: number[];
}
/** What a watched thing does to set a scene off. */
export type TriggerTo = "open" | "closed" | "unlocked" | "locked" | "on" | "off" | "motion" | "ding" | "sounding" | "armed" | "disarmed" | "wet" | "dry" | "detected" | "clear" | "done" | "stuck";
const TRIGGER_WORDS: Record<TriggerTo, string> = { open: "opens", closed: "closes", unlocked: "is unlocked", locked: "is locked", on: "is switched on", off: "is switched off", motion: "sees someone or something move", ding: "has its doorbell rung", sounding: "goes off", armed: "is set", disarmed: "is turned off", wet: "finds water", dry: "is dry again", detected: "goes off", clear: "is clear again", done: "is back on its dock", stuck: "gets stuck" };
export const triggerWords = (to: TriggerTo): string => TRIGGER_WORDS[to] ?? "";
/** Whether a thing can be waited on to STAY a way for a while (a door left open), not only to become it. */
export const canHold = (to: TriggerTo): boolean => to !== "motion" && to !== "ding" && to !== "sounding" && to !== "detected" && to !== "stuck" && to !== "done";
/** The choices for "has stayed that way for…", and for "turn it back after…", in minutes. */
export const HOLD_MINUTES = [5, 10, 15, 30, 60];
export const LAST_MINUTES = [5, 10, 15, 30, 60, 120];
/** "15 minutes", "1 hour", "2 hours". */
export function spanWords(m: number): string { return m % 60 === 0 ? `${m / 60} ${m === 60 ? "hour" : "hours"}` : `${m} ${m === 1 ? "minute" : "minutes"}`; }
/** Every time a scene runs by itself, its first and the "or also" ones, switched on. */
export const sceneWhens = (s: { when?: SceneWhen; also?: SceneWhen[] }): SceneWhen[] => [s.when, ...(s.also ?? [])].filter((w): w is SceneWhen => !!w?.on);
/** The notification a scene would send, worked out from what sets it off: "The garage door has been open for 15 minutes." */
export function alertSuggestion(when?: SceneWhen): string {
  const ev = when?.at === "event" ? when.event : undefined;
  if (!ev) return when?.on ? "It's time." : "";
  const name = ev.name.replace(/^./, (c) => c.toUpperCase());
  if (ev.to === "ding") return `Someone rang the doorbell at ${ev.name}.`;
  if (ev.to === "motion") return `${name} sees someone or something moving.`;
  if (ev.to === "sounding" || ev.to === "detected") return `${name} is going off.`;
  if (ev.to === "wet") return `${name} has found water.`;
  if (ev.to === "stuck") return `${name} is stuck.`;
  return when!.held ? `${name} has been ${ev.to} for ${spanWords(when!.held)}.` : `${name} ${triggerWords(ev.to).replace(/^opens$/, "is open").replace(/^closes$/, "is closed").replace(/^is switched /, "is ")}.`;
}
export const isTriggerTo = (v: unknown): v is TriggerTo => typeof v === "string" && v in TRIGGER_WORDS;
/** What each kind of thing can do that a scene can wait for. */
export function triggerChoices(c: Control): TriggerTo[] {
  switch (c.kind) {
    case "cover": return ["open", "closed"];
    case "lock": return ["unlocked", "locked"];
    case "alarm": return ["sounding", "armed", "disarmed"];
    case "light": case "switch": return ["on", "off"];
    case "camera": return ["motion", "ding"];
    case "valve": return ["closed", "open"];
    case "robot": return ["done", "stuck"];
    case "sensor":
      if (c.on === undefined) return [];
      return ["door", "window", "garage"].includes(c.sense) ? ["open", "closed"] : c.sense === "motion" || c.sense === "presence" ? ["motion"] : c.sense === "leak" ? ["wet", "dry"] : ["smoke", "co", "gas"].includes(c.sense) ? ["detected", "clear"] : [];
    default: return [];
  }
}
/** How a watched thing stands now, as one word: a scene is set off when this becomes what it waits for. A camera's is its latest event and when. */
export function triggerState(c: Control): string {
  switch (c.kind) {
    case "cover": return c.open ? "open" : "closed";
    case "lock": return c.locked ? "locked" : "unlocked";
    case "alarm": return c.state === "triggered" ? "sounding" : c.state === "off" ? "disarmed" : "armed";
    case "light": case "switch": return c.on ? "on" : "off";
    case "camera": return c.event ? `${c.event.kind}@${c.event.at}` : "";
    case "valve": return c.open ? "open" : "closed";
    case "robot": return c.state === "docked" ? "done" : c.state === "error" ? "stuck" : c.state;
    case "sensor":
      if (c.on === undefined) return "";
      return ["door", "window", "garage"].includes(c.sense) ? (c.on ? "open" : "closed") : c.sense === "motion" || c.sense === "presence" ? (c.on ? "motion" : "still") : c.sense === "leak" ? (c.on ? "wet" : "dry") : c.on ? "detected" : "clear";
    default: return "";
  }
}
/** Whether a schedule's days include today, by the home's own clock. */
export const whenToday = (when: SceneWhen, now: number, zone: string): boolean => when.days.includes(local(now, zone).day);
const minutesOf = (hhmm: string): number | undefined => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm); return m ? Number(m[1]) * 60 + Number(m[2]) : undefined; };
const clock = (hhmm: string): string => { const m = minutesOf(hhmm) ?? 0, h = Math.floor(m / 60); return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
/**
 * Whether something happening right now may set the scene off: on one of its days, inside its hours if it has any,
 * and in the dark if it asks for that. (The sun is down when the next sunrise comes before the next sunset.)
 */
export function whenAllows(when: SceneWhen, now: number, zone: string, sun?: SunTimes): boolean {
  const here = local(now, zone);
  if (!when.days.includes(here.day)) return false;
  if (when.between) {
    const from = minutesOf(when.between.from), to = minutesOf(when.between.to);
    if (from !== undefined && to !== undefined && from !== to) { const inside = from < to ? here.minutes >= from && here.minutes < to : here.minutes >= from || here.minutes < to; if (!inside) return false; }
  }
  if (when.dark && sun) { const rise = Date.parse(sun.rise), set = Date.parse(sun.set); if (!isNaN(rise) && !isNaN(set) && !(rise < set)) return false; }
  return true;
}

/** The next sunrise and sunset at the home (ISO times). */
export interface SunTimes { rise: string; set: string }

/** A scene the household has not made yet, offered because the room has what it needs. */
export interface SceneIdea extends Omit<Scene, "id"> {
  /** Stays the same for this room and this idea, so "not for this room" can be remembered. */
  key: string;
}

export type RoomKind = "living" | "media" | "bedroom" | "child" | "kitchen" | "dining" | "office" | "bathroom" | "entry" | "outside" | "utility" | "play" | "other";

export const ROOM_KINDS: { id: RoomKind; label: string }[] = [
  { id: "living", label: "Living or family room" },
  { id: "media", label: "Theater or TV room" },
  { id: "bedroom", label: "Bedroom" },
  { id: "child", label: "Child's room" },
  { id: "kitchen", label: "Kitchen" },
  { id: "dining", label: "Dining room" },
  { id: "office", label: "Office or study" },
  { id: "bathroom", label: "Bathroom" },
  { id: "entry", label: "Entry, hall or stairs" },
  { id: "outside", label: "Outside" },
  { id: "utility", label: "Garage, laundry or basement" },
  { id: "play", label: "Gym, playroom or bar" },
  { id: "other", label: "Something else" },
];

/** The first that matches wins, so the narrower names come before the broader ones ("Kids' Bedroom" is a child's room). */
const KIND_WORDS: [RoomKind, RegExp][] = [
  ["media", /theat(er|re)|cinema|media|\btv\b|screening/i],
  ["child", /kid|child|nursery|\bbaby|boys?'?s? room|girls?'?s? room|bunk|\w['’]s (bed)?room$/i],
  ["bathroom", /bath|powder|ensuite|en-suite|restroom|toilet|shower/i],
  ["bedroom", /bed|primary|master|guest|sleep/i],
  ["kitchen", /kitchen|pantry/i],
  ["dining", /dining|breakfast|\bnook/i],
  ["office", /office|study|library|\bdesk/i],
  ["play", /gym|exercise|workout|play ?room|game|\bbar\b|\brec\b|billiard|pool table/i],
  ["outside", /patio|deck|porch|yard|garden|\bpool\b|balcony|terrace|outside|outdoor|driveway|lanai|veranda/i],
  ["utility", /garage|workshop|laundry|basement|attic|closet|utility|storage|cellar|shed/i],
  ["entry", /entry|foyer|\bhall|stair|mud ?room|front door|landing|vestibule/i],
  ["living", /living|family|great room|\bden\b|lounge|sitting|parlou?r|salon/i],
];

/** What kind of room this is: the household's own word for it when they gave one, else a guess from its name. */
export function roomKind(room: Pick<Room, "name" | "kind">): RoomKind {
  if (room.kind) return room.kind;
  for (const [kind, words] of KIND_WORDS) if (words.test(room.name)) return kind;
  return "other";
}

// The parts of a room a scene can set

interface Part { c: Control; d: Device }
const partsOf = (devices: Device[], room: string): Part[] =>
  devices.filter((d) => d.status === "added" && (room === WHOLE_HOME || d.rooms.includes(room))).flatMap((d) => d.controls.map((c) => ({ c, d })));
/** A lamp on a smart plug is a light; a plug on anything else (a fridge, a fish tank) is left alone unless the household says so. */
const isLight = (p: Part) => p.c.kind === "light" || (p.c.kind === "switch" && p.d.category === "lights");
const dims = (p: Part) => p.c.kind === "light" && p.c.dimmable;
/** The small lights that stay on when the big ones go off. */
const ACCENT = /lamp|sconce|accent|strip|shelf|cabinet|night|bedside|\bled\b|toe.?kick|cove/i;

/** On at a level, and in a white that suits the moment where the light can change its white. */
const on = (p: Part, pct = 100, kelvin = 0): ControlRequest => {
  if (!dims(p)) return { id: p.c.id, action: "on" };
  const w = p.c.kind === "light" && kelvin ? p.c.whites : undefined;
  return { id: p.c.id, action: "brightness", value: pct, ...(w ? { kelvin: Math.min(w[1], Math.max(w[0], kelvin)) } : {}) };
};
/** Music speakers (not televisions): a scene that turns a room off stops them too. */
const speakers = (parts: Part[]) => parts.filter((p) => p.c.kind === "media" && p.c.library !== "none");
const hush = (p: Part): ControlRequest => ({ id: p.c.id, action: "pause" });
const CANDLE = 2200, WARM = 2700, MORNING = 3500, CLEAR = 4000, DAY = 5000;
const off = (p: Part): ControlRequest => ({ id: p.c.id, action: "off" });

interface Has { lights: Part[]; dim: Part[]; covers: Part[]; locks: Part[]; music: Part[] }
type Recipe = (h: Has) => ControlRequest[];

const brightAt = (kelvin: number): Recipe => (h) => h.lights.map((p) => on(p, 100, kelvin));
const bright = brightAt(CLEAR);
const allAt = (pct: number, kelvin = 0): Recipe => (h) => h.lights.map((p) => on(p, pct, kelvin));
/** Needs a dimmer: the dimmable lights at a level, anything that can only be on or off goes off. */
const level = (pct: number, kelvin = WARM): Recipe => (h) => (h.dim.length ? h.lights.map((p) => (dims(p) ? on(p, pct, kelvin) : off(p))) : []);
const allOff: Recipe = (h) => (h.lights.length ? [...h.lights.map(off), ...h.music.map(hush)] : []);
const movie: Recipe = (h) => {
  if (!h.dim.length) return [];
  const accents = h.dim.filter((p) => ACCENT.test(p.c.name) || ACCENT.test(p.d.name));
  const few = accents.length > 0 && accents.length < h.lights.length;
  return [...h.lights.map((p) => (few ? (accents.includes(p) ? on(p, 20, CANDLE) : off(p)) : dims(p) ? on(p, 10, CANDLE) : off(p))), ...h.covers.map((p): ControlRequest => ({ id: p.c.id, action: "close" }))];
};
const night: Recipe = (h) => {
  if (!h.dim.length) return [];
  const one = h.dim.find((p) => ACCENT.test(p.c.name) || ACCENT.test(p.d.name)) ?? h.dim[0];
  return h.lights.map((p) => (p === one ? on(p, 5, CANDLE) : off(p)));
};
const morning: Recipe = (h) => [...h.lights.map((p) => on(p, 70, MORNING)), ...h.covers.map((p): ControlRequest => ({ id: p.c.id, action: "open" }))];
const sleep: Recipe = (h) => [...h.lights.map(off), ...h.music.map(hush), ...h.covers.map((p): ControlRequest => ({ id: p.c.id, action: "close" }))];

// Televisions

/** A television or a TV box, as against a music speaker. */
export const isScreen = (c: Control): boolean => c.kind === "media" && c.library === "none" && (!!c.remote || c.inputs.length >= 2);
/** What to say of a player with no song to name. A screen that is on says what it is showing (its app or input), not "Nothing playing". */
export function idleWords(c: Extract<Control, { kind: "media" }>): { title: string; detail: string } {
  if (isScreen(c)) return c.state === "off" ? { title: "Off", detail: "" } : { title: c.app || c.source || "On", detail: c.app || c.source ? "On" : "" };
  return { title: c.state === "playing" ? "Playing" : "Nothing playing", detail: "" };
}
/**
 * Whether one of a TV's sources is a socket on its back (something plugged in) rather than an app on the TV itself.
 * A TV lists both together, and an app can carry the same name as a box: LG's "Apple TV" is its app, "Apple OTT" the box on HDMI.
 */
export const isPlugged = (name: string): boolean =>
  /hdmi|\bott\b|set.?top|\bstb\b|console|blu.?ray|\bdvd\b|\bpc\b|\bav ?\d?\b|component|composite|antenna|live ?tv|home theat|sound ?bar|receiver|streaming (box|stick)|playstation|\bps ?[345]\b|xbox|nintendo|cable|satellite|\busb\b/i.test(name);
/** Things plugged into a TV, by how their input is usually named, and what using one is called. */
const SOURCES: { id: string; test: RegExp; name: string; icon: string }[] = [
  { id: "appletv", test: /apple ?(tv|ott|box)/i, name: "Watch Apple TV", icon: "tv" },
  { id: "playstation", test: /playstation|\bps ?[345]\b/i, name: "Play PlayStation", icon: "game" },
  { id: "xbox", test: /xbox/i, name: "Play Xbox", icon: "game" },
  { id: "nintendo", test: /nintendo|\bswitch\b/i, name: "Play Nintendo", icon: "game" },
  { id: "roku", test: /roku/i, name: "Watch Roku", icon: "tv" },
  { id: "firetv", test: /fire ?(tv|stick)/i, name: "Watch Fire TV", icon: "tv" },
  { id: "chromecast", test: /chromecast|google tv/i, name: "Watch Google TV", icon: "tv" },
  { id: "cable", test: /cable|satellite|set.?top|directv|xfinity|spectrum|\bdish\b/i, name: "Watch cable", icon: "tv" },
  { id: "console", test: /game|console/i, name: "Play games", icon: "game" },
  { id: "disc", test: /blu.?ray|\bdvd\b/i, name: "Watch a disc", icon: "tv" },
];
/** Whether a TV's input is the socket this box is plugged into: LG's "Apple OTT" for an Apple TV. `box` is the box's model, maker and name. */
export const inputIsBox = (input: string, box: string): boolean => isPlugged(input) && SOURCES.some((s) => s.test.test(box) && s.test.test(input));
/** What a household calls one of a TV's inputs: LG names the Apple TV on HDMI "Apple OTT". */
export const inputName = (input: string): string => (/^apple ?ott$/i.test(input.trim()) ? "Apple TV" : input);
/** A box that plugs into a TV (it shows apps, not HDMI inputs), by what its maker calls it. */
const isBox = (p: Part) => /apple ?tv|roku|fire ?tv|chromecast|shield|playstation|xbox/i.test(`${p.d.model} ${p.d.makerName}`);

/**
 * "Watch Apple TV", "Play PlayStation", "TV off": one tap brings up the TV on the right input, with the box that feeds it.
 * The hub switches each thing on first and waits for it before asking for the input.
 */
function watching(parts: Part[]): { id: string; name: string; icon: string; steps: ControlRequest[] }[] {
  const screens = parts.filter((p) => isScreen(p.c));
  if (!screens.length) return [];
  const boxes = screens.filter(isBox), tvs = screens.filter((p) => !isBox(p));
  const out: { id: string; name: string; icon: string; steps: ControlRequest[] }[] = [];
  const input = (p: Part, name: string): ControlRequest => ({ id: p.c.id, action: "play", item: { kind: "input", id: name, title: name } });
  for (const src of SOURCES) {
    if (out.length >= 3) break;
    const box = boxes.find((b) => src.test.test(`${b.d.model} ${b.d.makerName} ${b.d.name}`));
    // The socket the box is plugged into comes before an app of the same name on the TV. With the box in the room, the app is never what was meant.
    const pick = (p: Part) => { const m = (p.c as Extract<Control, { kind: "media" }>).inputs.filter((i) => src.test.test(i)); return m.find(isPlugged) ?? (box ? undefined : m[0]); };
    const tv = tvs.map((p) => ({ p, name: pick(p) })).find((x) => x.name);
    const steps: ControlRequest[] = [...(tv ? [input(tv.p, tv.name!)] : []), ...(box ? [{ id: box.c.id, action: "on" } as ControlRequest] : [])];
    if (steps.length) out.push({ id: `watch-${src.id}`, name: src.name, icon: src.icon, steps });
  }
  if (out.length) out.push({ id: "tvoff", name: "TV off", icon: "off", steps: screens.map(off) });
  return out;
}

interface Template { id: string; name: string; icon: string; make: Recipe }
const T = (id: string, name: string, icon: string, make: Recipe): Template => ({ id, name, icon, make });
const BRIGHT = T("bright", "Bright", "sun", bright), ALL_OFF = T("off", "All off", "off", allOff), MOVIE = T("movie", "Movie night", "film", movie);

const TEMPLATES: Record<RoomKind, Template[]> = {
  living: [MOVIE, T("evening", "Evening", "moon", level(40)), BRIGHT],
  media: [MOVIE, T("intermission", "Intermission", "moon", level(30)), T("up", "Lights up", "sun", bright)],
  bedroom: [T("wind", "Wind down", "moon", level(20, CANDLE)), T("morning", "Good morning", "sunrise", morning), T("sleep", "Sleep", "bed", sleep)],
  child: [T("bedtime", "Bedtime", "moon", level(15, CANDLE)), T("nightlight", "Night light", "bed", night), T("morning", "Good morning", "sunrise", morning)],
  kitchen: [T("cooking", "Cooking", "pot", bright), T("snack", "Late snack", "moon", level(15)), ALL_OFF],
  dining: [T("dinner", "Dinner", "fork", level(40)), BRIGHT, ALL_OFF],
  office: [T("focus", "Focus", "desk", brightAt(DAY)), T("call", "Video call", "sun", level(75, CLEAR)), T("done", "Done for the day", "off", allOff)],
  bathroom: [BRIGHT, T("night", "Night", "moon", night), T("relax", "Relax", "drop", level(30))],
  entry: [T("welcome", "Welcome", "door", allAt(80, WARM)), T("path", "Night path", "moon", level(10)), ALL_OFF],
  outside: [T("evening", "Evening outside", "leaf", allAt(60, WARM)), T("party", "Party", "star", bright), ALL_OFF],
  utility: [T("working", "Working", "sun", brightAt(DAY)), ALL_OFF],
  play: [T("workout", "Workout", "sun", brightAt(DAY)), T("game", "Game night", "star", level(50)), ALL_OFF],
  other: [BRIGHT, T("dim", "Dim", "moon", level(30)), ALL_OFF],
};

const same = (a: ControlRequest[], b: ControlRequest[]) => {
  const key = (s: ControlRequest[]) => s.map((x) => `${x.id}:${x.action}:${x.value ?? ""}:${x.rgb ?? ""}:${x.kelvin ?? ""}:${x.item?.id ?? ""}`).sort().join("|");
  return key(a) === key(b);
};

/** Everything off, for the whole home as it is now: every light (and lamp on a plug) off, every speaker and television paused. */
export function everythingOff(devices: Device[]): ControlRequest[] {
  const parts = partsOf(devices, WHOLE_HOME);
  return [...parts.filter(isLight).map(off), ...parts.filter((p) => p.c.kind === "media").map(hush)];
}

/**
 * The scenes worth offering for one room (or WHOLE_HOME), given what is in it.
 * Never one the household already has, said no to, or that would do the same as another.
 */
export function sceneIdeas(room: string, rooms: Room[], devices: Device[], scenes: Scene[], refused: string[], most = room === WHOLE_HOME ? 4 : 3): SceneIdea[] {
  const here = scenes.filter((s) => s.room === room);
  const out: SceneIdea[] = [];
  const offer = (id: string, name: string, icon: string, steps: ControlRequest[]) => {
    const key = `${room}:${id}`;
    if (!steps.length || out.length >= most || refused.includes(key)) return;
    if (here.some((s) => s.name.toLowerCase() === name.toLowerCase() || same(s.steps, steps)) || out.some((o) => same(o.steps, steps))) return;
    out.push({ key, name, room, icon, steps });
  };
  const has = (parts: Part[]): Has => ({ lights: parts.filter(isLight), dim: parts.filter(dims), covers: parts.filter((p) => p.c.kind === "cover"), locks: parts.filter((p) => p.c.kind === "lock"), music: speakers(parts) });

  if (room !== WHOLE_HOME) {
    const r = rooms.find((x) => x.id === room);
    if (!r) return [];
    const parts = partsOf(devices, room);
    // A room with a TV: what to watch comes first, and does not use up the room's other ideas.
    const watch = watching(parts), others = most;
    most += watch.length;
    for (const w of watch) offer(w.id, w.name, w.icon, w.steps);
    most = others + out.length;
    const h = has(parts);
    for (const t of TEMPLATES[roomKind(r)]) offer(t.id, t.name, t.icon, t.make(h));
    return out;
  }

  const all = has(partsOf(devices, WHOLE_HOME));
  const inKinds = (...kinds: RoomKind[]) => has(rooms.filter((r) => kinds.includes(roomKind(r))).flatMap((r) => partsOf(devices, r.id)));
  // A whole-home scene is only worth a button when it saves several taps.
  if (all.lights.length >= 2 || all.locks.length)
    offer("goodnight", "Good night", "bed", [...sleep(all), ...all.locks.map((p): ControlRequest => ({ id: p.c.id, action: "lock" }))]);
  if (all.lights.length >= 2) {
    // The home comes with Everything off; "All off" is only offered where that was removed.
    if (!scenes.some((s) => s.room === WHOLE_HOME && (s.auto === "off" || /^(everything|all) off$/i.test(s.name.trim())))) offer("alloff", "All off", "off", allOff(all));
    offer("allon", "All on", "sun", bright(all));
  }
  const lived = inKinds("living", "kitchen");
  if (lived.lights.length || all.covers.length)
    offer("goodmorning", "Good morning", "sunrise", [...lived.lights.map((p) => on(p, 70, MORNING)), ...all.covers.map((p): ControlRequest => ({ id: p.c.id, action: "open" }))]);
  const arriving = inKinds("entry", "living", "kitchen");
  if (arriving.lights.length >= 2) offer("welcome", "Welcome home", "door", arriving.lights.map((p) => on(p, 80, WARM)));
  return out;
}

// Reading a scene

const find = (devices: Device[], id: string): Part | undefined => {
  for (const d of devices) for (const c of d.controls) if (c.id === id) return { c, d };
  return undefined;
};
/** What to call one control in a sentence: its own name, or its device's when the device is just the one thing. */
/** A part by the name people know it by. A general setting says whose it is ("Master Bed Matt Firmness"): "Position" alone could be anything's. */
export const partName = (p: { c: Control; d: Device }) => (p.d.controls.length === 1 ? p.d.name : p.c.kind === "level" || p.c.kind === "choice" || p.c.kind === "press" ? `${p.d.name} ${p.c.name}` : p.c.name);

/** One step in plain words: "Reading lamp at 20%". Empty when the control is gone. */
export function stepWords(step: ControlRequest, devices: Device[]): string {
  const p = find(devices, step.id);
  if (!p) return "";
  const name = partName(p);
  switch (step.action) {
    case "off": return `${name} off`;
    case "on": return `${name} on`;
    case "brightness": { const tint = tintName(step); return `${name} at ${step.value}%${tint ? `, ${tint.toLowerCase()}` : ""}`; }
    case "pause": return `${name}: music stops`;
    case "play": if (step.item?.kind === "input" && p.c.kind === "media" && p.c.library === "none") return isPlugged(step.item.title) ? `${name} switches to ${step.item.title}` : `${name} opens its ${step.item.title} app`;
      return step.item ? `${name} plays ${step.item.title}${step.value !== undefined ? ` at ${step.value}%` : ""}` : `${name} plays`;
    case "open": return `${name} open`;
    case "close": return `${name} closed`;
    case "target": return `${name} to ${step.value}°`;
    case "lock": return `${name} locked`;
    case "set": return `${name} to ${step.value}${p.c.kind === "level" && p.c.unit ? (p.c.unit.length > 2 ? ` ${p.c.unit}` : p.c.unit) : ""}`;
    case "choose": return `${name} to ${(step.option ?? "").replace(/[_-]+/g, " ")}`;
    case "press": return `${name} pressed`;
    default: return "";
  }
}

/**
 * The player a scene leaves someone wanting to control: a scene that starts something to watch or listen to names the
 * TV box, TV or speaker it starts, so the app can open Media on it. Undefined for scenes that only set lights, locks and
 * the like, or that turn things off.
 */
export function sceneOpens(scene: Pick<Scene, "steps">, devices: Device[]): string | undefined {
  const media = scene.steps.flatMap((s) => {
    if (s.action !== "play" && s.action !== "on") return [];
    const c = devices.flatMap((d) => d.controls).find((x) => x.id === s.id);
    return c && c.kind === "media" && (s.action === "play" || isScreen(c)) ? [{ s, c }] : [];
  });
  // A box with its own remote (an Apple TV) is what the hand reaches for; then what was asked to play; then a TV merely switched on.
  return (media.find((x) => x.c.remote && x.s.action === "play") ?? media.find((x) => x.s.action === "play" && x.c.remote) ?? media.find((x) => x.c.remote) ?? media.find((x) => x.s.action === "play") ?? media[0])?.c.id;
}

/** What a scene does, as a few short lines. A long scene is counted up instead of listed. */
export function sceneWords(steps: ControlRequest[], devices: Device[]): string[] {
  const known = steps.filter((s) => find(devices, s.id));
  if (known.length <= 6) return known.map((s) => stepWords(s, devices));
  const n = (test: (s: ControlRequest, p: Part) => boolean) => known.filter((s) => test(s, find(devices, s.id)!)).length;
  const say = (count: number, one: string, many: string, what: string) => (count ? `${count} ${count === 1 ? one : many} ${what}` : "");
  const lit = (s: ControlRequest, p: Part) => p.c.kind === "light" || p.c.kind === "switch";
  return [
    say(n((s, p) => lit(s, p) && s.action === "off"), "light", "lights", "off"),
    say(n((s, p) => lit(s, p) && s.action !== "off"), "light", "lights", "on"),
    say(n((s) => s.action === "close"), "shade", "shades", "closed"),
    say(n((s) => s.action === "open"), "shade", "shades", "open"),
    say(n((s) => s.action === "lock"), "door", "doors", "locked"),
    say(n((s) => s.action === "pause"), "speaker", "speakers", "stopped"),
    ...known.filter((s) => s.action === "play").map((s) => stepWords(s, devices)),
  ].filter(Boolean);
}

/** Is this control already the way the step would leave it? */
export function stepHolds(step: ControlRequest, c: Control): boolean {
  switch (c.kind) {
    case "light": return step.action === "off" ? !c.on : step.action === "on" ? c.on : step.action === "brightness" ? c.on && Math.abs(c.brightness - (step.value ?? 0)) <= 3 && tintHolds(step, c) : false;
    case "media":
      if (step.action === "on") return c.state !== "off";
      if (step.action === "off") return c.state === "off";
      if (step.action === "play" && step.item?.kind === "input" && c.library === "none") return c.state !== "off" && (c.source === step.item.id || c.app === step.item.id);
      // Music the scene chose: lit only while that is still what plays, not whenever the speaker plays something.
      if (step.action === "play" && step.item && step.item.kind !== "input" && c.started !== undefined) return c.state === "playing" && c.started === `${step.item.kind}:${step.item.id}`;
      return step.action === "pause" ? c.state !== "playing" : step.action === "play" ? c.state === "playing" : false;
    case "switch": return step.action === "off" ? !c.on : step.action === "on" ? c.on : false;
    case "cover": return step.action === "open" ? c.open : step.action === "close" ? !c.open : false;
    case "lock": return step.action === "lock" && c.locked;
    case "climate": return step.action === "target" && c.target === step.value;
    case "level": return step.action === "set" && c.value === step.value;
    case "choice": return step.action === "choose" && c.value === step.option;
    default: return false;
  }
}

/** True while the room is exactly how the scene sets it (things that are not answering are left out of the count). */
export function sceneHolds(scene: Pick<Scene, "steps">, devices: Device[]): boolean {
  // Only a scene that leaves something going can be "on". One that just turns things off, stops, closes or locks is
  // never shown lit: "everything is off" is not something that is on, and it would light up beside whatever is.
  let going = 0;
  for (const s of scene.steps) {
    const p = find(devices, s.id);
    if (!p || !p.c.available) continue;
    if (!stepHolds(s, p.c)) return false;
    if (!["off", "pause", "close", "lock"].includes(s.action)) going++;
  }
  return going > 0;
}

/** Can a scene set this control at all? Thermostats and cameras are not for scenes (yet). */
export const sceneCan = (c: Control) => c.kind === "light" || c.kind === "switch" || c.kind === "cover" || c.kind === "lock" || c.kind === "media" || c.kind === "robot" || c.kind === "valve" || c.kind === "level" || c.kind === "choice" || c.kind === "press";

/** What a scene may ask of each kind of thing. No "unlock": a scene never opens a door. */
const FITS: Record<string, string[]> = { light: ["on", "off", "brightness"], switch: ["on", "off"], cover: ["open", "close"], lock: ["lock"], media: ["play", "pause", "on", "off"], robot: ["start", "dock"], valve: ["open", "close"], level: ["set"], choice: ["choose"], press: ["press"] };
export const stepFits = (step: ControlRequest, c: Control) => (FITS[c.kind] ?? []).includes(step.action);

/** The step that would put this control back the way it is right now. Never an unlock: a scene must not open a door. */
export function stepNow(c: Control): ControlRequest | undefined {
  switch (c.kind) {
    case "light": return c.on ? (c.dimmable ? { id: c.id, action: "brightness", value: Math.max(1, Math.round(c.brightness)), ...(c.kelvin ? { kelvin: c.kelvin } : c.rgb !== undefined ? { rgb: c.rgb } : {}) } : { id: c.id, action: "on" }) : { id: c.id, action: "off" };
    // Enough to put a speaker back: playing again, or quiet. What it was playing cannot be asked for again.
    case "media":
      // A TV is put back to off, or on at the input it was showing.
      if (isScreen(c)) return c.state === "off" ? { id: c.id, action: "off" } : c.source && c.inputs.includes(c.source) ? { id: c.id, action: "play", item: { kind: "input", id: c.source, title: c.source } } : { id: c.id, action: "on" };
      return { id: c.id, action: c.state === "playing" ? "play" : "pause" };
    case "switch": return { id: c.id, action: c.on ? "on" : "off" };
    case "cover": return { id: c.id, action: c.open ? "open" : "close" };
    case "climate": return c.target === undefined ? undefined : { id: c.id, action: "target", value: c.target };
    case "lock": return c.locked ? { id: c.id, action: "lock" } : undefined;
    case "robot": return { id: c.id, action: c.state === "working" ? "start" : "dock" };
    case "valve": return { id: c.id, action: c.open ? "open" : "close" };
    case "level": return { id: c.id, action: "set", value: c.value };
    case "choice": return c.value ? { id: c.id, action: "choose", option: c.value } : undefined;
    default: return undefined;
  }
}

/** Everything in the room a scene could set, in the order the room shows it. */
export function sceneParts(devices: Device[], room: string): { c: Control; d: Device }[] {
  return partsOf(devices, room).filter((p) => sceneCan(p.c));
}

/**
 * "How the room is now", as a scene. Lights and shades are taken; locks and plugs that are
 * not lamps are left for the household to switch in, so saving a look never quietly
 * switches off the fridge.
 */
export function roomNow(devices: Device[], room: string): ControlRequest[] {
  return partsOf(devices, room).filter((p) => p.c.available && (isLight(p) || p.c.kind === "cover")).map((p) => stepNow(p.c)).filter((s): s is ControlRequest => !!s);
}

/** The drawings a scene's button can wear. */
export const SCENE_ICONS: Record<string, string> = {
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.900 4.900l1.400 1.400M17.700 17.700l1.400 1.400M2 12h2M20 12h2M4.900 19.100l1.400-1.400M17.700 6.300l1.400-1.400",
  moon: "M20 14.500A8 8 0 0 1 9.500 4a8 8 0 1 0 10.500 10.500z",
  film: "M4 5h16v14H4zM8 5v14M16 5v14M4 9.500h4M4 14.500h4M16 9.500h4M16 14.500h4",
  bed: "M3 18v-7a2 2 0 0 1 2-2h9a4 4 0 0 1 4 4v5M3 14h18M21 18v-4M3 9V6",
  sunrise: "M12 3v5M5.600 9.600l1.400 1.400M18.400 9.600l-1.400 1.400M3 17h18M7 17a5 5 0 0 1 10 0M8 21h8",
  pot: "M5 10h14v6a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3zM3 10h18M9 6c0-1 1-1 1-2M14 6c0-1 1-1 1-2",
  fork: "M7 3v7a2 2 0 0 0 4 0V3M9 12v9M17 3c-2 2-2 6 0 8v10",
  desk: "M3 8h18M5 8v11M19 8v11M5 13h6v6M12 4h6v4h-6z",
  off: "M12 3v9M6.300 6.300a8 8 0 1 0 11.400 0",
  door: "M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M4 21h16M14.500 12v1",
  leaf: "M5 19c0-8 5-13 14-14 0 9-5 14-13 14zM5 19l7-7",
  star: "M12 3l2.700 5.600 6.100.800-4.500 4.300 1.100 6.100L12 16.900 6.600 19.800l1.100-6.100L3.200 9.400l6.100-.800z",
  drop: "M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z",
  tv: "M3 5h18v12H3zM8 21h8M12 17v4",
  game: "M7 8h10a5 5 0 0 1 4.900 4l.900 4.500a2 2 0 0 1-3.500 1.600L17.500 16h-11l-1.800 2.100a2 2 0 0 1-3.500-1.600L2.100 12A5 5 0 0 1 7 8zM7.500 10.500v3M6 12h3M15.500 11h.010M17.500 13h.010",
  play: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM10 8.500v7l6-3.500z",
  trophy: "M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.500 20h7M10 17h4",
  music: "M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  spark: "M12 3v6M12 15v6M3 12h6M15 12h6M6 6l3 3M15 15l3 3M18 6l-3 3M9 15l-3 3",
  bell: "M6 16v-5a6 6 0 0 1 12 0v5l1.500 2h-15zM10 20.500a2 2 0 0 0 4 0"
};

// Colours and whites a light can be given. A short, named set: easier to choose from than a colour wheel, and a scene can say its name.

export const LIGHT_WHITES: { name: string; kelvin: number }[] = [
  { name: "Candle", kelvin: 2200 }, { name: "Warm", kelvin: 2700 }, { name: "Soft", kelvin: 3200 }, { name: "Clear", kelvin: 4000 }, { name: "Daylight", kelvin: 5200 },
];
export const LIGHT_COLORS: { name: string; rgb: number }[] = [
  { name: "Red", rgb: 0xff2a1f }, { name: "Orange", rgb: 0xff7a1a }, { name: "Amber", rgb: 0xffb030 }, { name: "Yellow", rgb: 0xffe033 }, { name: "Green", rgb: 0x35d04a },
  { name: "Teal", rgb: 0x1fd6c0 }, { name: "Blue", rgb: 0x2a6bff }, { name: "Purple", rgb: 0x8a3dff }, { name: "Pink", rgb: 0xff4fb0 },
];
const far = (a: number, b: number) => Math.abs((a >> 16) - (b >> 16)) + Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) + Math.abs((a & 255) - (b & 255));
/** The nearest named colour or white to what is asked for (or shown). "" when there is none. */
export function tintName(t: { rgb?: number; kelvin?: number }): string {
  if (t.kelvin) return LIGHT_WHITES.reduce((best, w) => (Math.abs(w.kelvin - t.kelvin!) < Math.abs(best.kelvin - t.kelvin!) ? w : best)).name;
  if (t.rgb !== undefined) return LIGHT_COLORS.reduce((best, c) => (far(c.rgb, t.rgb!) < far(best.rgb, t.rgb!) ? c : best)).name;
  return "";
}
/** A white as a colour for the screen, warm to cool. */
export function whiteRgb(kelvin: number): string {
  const t = Math.min(1, Math.max(0, (kelvin - 2000) / 4000));
  return `rgb(255, ${Math.round(170 + 80 * t)}, ${Math.round(90 + 165 * t)})`;
}
export const rgbCss = (rgb: number) => `#${rgb.toString(16).padStart(6, "0")}`;
/** Does the light show the colour or white a step asks for? Lights report back slightly different numbers than they were given. */
function tintHolds(step: ControlRequest, c: Extract<Control, { kind: "light" }>): boolean {
  if (step.kelvin) return c.kelvin !== undefined && Math.abs(c.kelvin - step.kelvin) <= 200;
  if (step.rgb !== undefined) return c.rgb !== undefined && far(c.rgb, step.rgb) <= 90;
  return true;
}

// Schedules. Worked out here so the hub, the app and the demo home all agree on when a scene is due.

const DAY_MS = 86_400_000;
/** The home's own clock at a moment: day of the week, minutes since midnight, and the date as a sortable word. */
function local(at: number, zone: string): { day: number; minutes: number; key: string } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone || undefined, hourCycle: "h23", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(at));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday")), minutes: Number(get("hour")) * 60 + Number(get("minute")), key: `${get("year")}-${get("month")}-${get("day")}` };
}

/** The moment a schedule falls on the home's day that holds `at`. Undefined when the sun's times are not known. */
function dueOn(when: SceneWhen, at: number, zone: string, sun?: SunTimes): number | undefined {
  if (when.at === "event") return undefined; // not a time of day: the hub watches for it
  const here = local(at, zone);
  if (when.at === "time") {
    const [h, m] = when.time.split(":").map(Number);
    if (!(h >= 0 && h < 24 && m >= 0 && m < 60)) return undefined;
    return Math.floor(at / 60_000) * 60_000 - (here.minutes - (h * 60 + m)) * 60_000;
  }
  let t = Date.parse((when.at === "sunrise" ? sun?.rise : sun?.set) ?? "");
  if (isNaN(t)) return undefined;
  // The hub knows the NEXT sunrise and sunset; the same event on another day is within a minute or two of it.
  for (let i = 0; i < 400 && local(t, zone).key > here.key; i++) t -= DAY_MS;
  for (let i = 0; i < 400 && local(t, zone).key < here.key; i++) t += DAY_MS;
  return t + when.offset * 60_000;
}

/** Is this schedule due right now? True for five minutes from its moment, so a hub that was busy still catches it. */
export function whenDue(when: SceneWhen | undefined, now: number, zone: string, sun?: SunTimes): boolean {
  if (!when?.on || !when.days.includes(local(now, zone).day)) return false;
  const due = dueOn(when, now, zone, sun);
  return due !== undefined && now >= due && now - due < 5 * 60_000;
}
/** The home's date at a moment ("2026-11-22"): a scheduled scene runs once per such day. */
export const dayKey = (at: number, zone: string) => local(at, zone).key;

/** The next time it will run, for showing. Undefined when it is off, has no days, or the sun is not known. */
export function whenNext(when: SceneWhen | undefined, now: number, zone: string, sun?: SunTimes): number | undefined {
  if (!when?.on) return undefined;
  for (let d = 0; d <= 7; d++) {
    const due = dueOn(when, now + d * DAY_MS, zone, sun);
    if (due !== undefined && due > now && when.days.includes(local(due, zone).day)) return due;
  }
  return undefined;
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** A schedule in plain words: "Every day at 10:30 PM", "Weekdays, 30 min before sunset". */
export function whenWords(when: SceneWhen): string {
  const d = [...new Set(when.days)].sort();
  const days = d.length === 7 ? "Every day" : d.join() === "1,2,3,4,5" ? "Weekdays" : d.join() === "0,6" ? "Weekends" : d.map((n) => DAY_NAMES[n]).join(", ");
  if (when.at === "event") return when.event ? `When ${when.event.name} ${when.held && canHold(when.event.to) ? `has been ${when.event.to} for ${spanWords(when.held)}` : triggerWords(when.event.to)}${d.length === 7 ? "" : `, ${days.toLowerCase()}`}${when.between ? `, between ${clock(when.between.from)} and ${clock(when.between.to)}` : ""}${when.dark ? ", after dark" : ""}` : "When something happens";
  if (when.at === "time") {
    const [h, m] = when.time.split(":").map(Number);
    return `${days} at ${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  }
  const o = Math.abs(when.offset);
  return `${days}${o ? `, ${o} min ${when.offset < 0 ? "before" : "after"}` : " at"} ${when.at}`;
}

// Examples for this home

/** One thing this home could do, made from what is really in it. Tapping it starts making it. */
export interface HomeExample {
  key: string;
  group: "scene" | "auto" | "alert";
  name: string;
  icon: string;
  /** What it does, in a sentence, naming the home's own things. */
  words: string;
  /** Where it is for: a room's name, or "Whole home". */
  where: string;
  /** What making it starts from. Nothing is saved until the household says so. */
  draft: Omit<Scene, "id">;
}

/**
 * Examples of scenes, automations and alerts for this home: only ones its own rooms and things can do.
 * Scenes the household already has are left out.
 */
export function homeExamples(rooms: Room[], devices: Device[], scenes: Scene[]): HomeExample[] {
  const out: HomeExample[] = [];
  const EVERY = [0, 1, 2, 3, 4, 5, 6], WEEK = [1, 2, 3, 4, 5];
  const roomName = (id: string) => rooms.find((r) => r.id === id)?.name ?? "";
  const list = (names: string[]) => (names.length <= 2 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`);
  const doing = (steps: ControlRequest[]) => { const w = sceneWords(steps, devices); return w.length <= 3 ? w.join(" · ") : `${w.slice(0, 2).join(" · ")} · and ${w.length - 2} more`; };
  const filed = (steps: ControlRequest[]): { room: string; rooms?: string[] } => {
    const r = [...new Set(steps.map((s) => find(devices, s.id)?.d.rooms[0] ?? "").filter(Boolean))];
    return r.length === 1 ? { room: r[0] } : r.length > 1 && r.length <= 3 ? { room: WHOLE_HOME, rooms: r } : { room: WHOLE_HOME };
  };
  const whereOf = (f: { room: string; rooms?: string[] }) => (f.rooms?.length ? list(f.rooms.map(roomName)) : f.room === WHOLE_HOME ? "Whole home" : roomName(f.room));
  const taken = (name: string) => scenes.some((s) => s.name.trim().toLowerCase() === name.toLowerCase()) || out.some((o) => o.name.toLowerCase() === name.toLowerCase());

  // Scenes: the whole home's first, then one from each room in turn, so no single room fills the list.
  const idea = (i: SceneIdea) => { if (!taken(i.name) || i.room !== WHOLE_HOME) out.push({ key: `scene:${i.key}`, group: "scene", name: i.name, icon: i.icon, words: doing(i.steps), where: i.room === WHOLE_HOME ? "Whole home" : roomName(i.room), draft: { name: i.name, room: i.room, icon: i.icon, steps: i.steps } }); };
  for (const i of sceneIdeas(WHOLE_HOME, rooms, devices, scenes, [], 3)) idea(i);
  const perRoom = rooms.map((r) => sceneIdeas(r.id, rooms, devices, scenes, [], 2));
  for (let n = 0; n < 4 && out.length < 9; n++) for (const ideas of perRoom) if (ideas[n] && out.length < 9) idea(ideas[n]);

  // Automations
  const auto = (id: string, name: string, icon: string, steps: ControlRequest[], when: SceneWhen, more: { lasts?: number; announce?: string } = {}) => {
    if ((!steps.length && !more.announce) || taken(name) || out.filter((o) => o.group === "auto").length >= 8) return;
    const f = steps.length ? filed(steps) : { room: WHOLE_HOME };
    const does = [doing(steps), more.announce ? `says “${more.announce}” aloud` : ""].filter(Boolean).join(", ");
    out.push({ key: `auto:${id}`, group: "auto", name, icon, where: whereOf(f), words: `${whenWords(when)}: ${does}${more.lasts ? `, for ${spanWords(more.lasts)}` : ""}.`,
      draft: { name, icon, ...f, steps, when, ...(more.lasts ? { lasts: more.lasts } : {}), ...(more.announce ? { announce: { text: more.announce, to: [] } } : {}) } });
  };
  const at = (time: string, days = EVERY): SceneWhen => ({ on: true, at: "time", time, offset: 0, days });
  const sun = (which: "sunrise" | "sunset"): SceneWhen => ({ on: true, at: which, time: "19:00", offset: 0, days: EVERY });
  const added = devices.filter((d) => d.status === "added");
  // Everything that can be waited for, named the way the "when" picker names it.
  const things = added.flatMap((d) => {
    const settings = d.controls.some((c) => c.kind === "camera" || c.kind === "media");
    return d.controls.filter((c) => triggerChoices(c).length > 0 && !(settings && c.kind === "switch"))
      .map((c) => ({ c, d, room: d.rooms[0] ?? "", name: c.kind === "camera" || d.controls.length === 1 || c.name === d.name ? d.name : `${d.name} ${c.name}` }));
  });
  type Thing = (typeof things)[number];
  const happens = (t: Thing, to: TriggerTo, more: Partial<SceneWhen> = {}): SceneWhen => ({ on: true, at: "event", time: "19:00", offset: 0, days: EVERY, event: { id: t.c.id, to, name: t.name }, ...more });
  const all = partsOf(devices, WHOLE_HOME);
  const outsideRooms = rooms.filter((r) => ["outside", "entry"].includes(roomKind(r))).map((r) => r.id);
  const OUTSIDE = /porch|outdoor|outside|patio|garden|path|drive|yard|deck|flood|landscape/i;
  const outside = all.filter((p) => isLight(p) && (outsideRooms.includes(p.d.rooms[0] ?? "") || OUTSIDE.test(`${p.d.name} ${p.c.name}`)));
  const one = outside.length === 1 ? partName(outside[0]) : "";
  const outName = one && one.length <= 18 ? one : "Outside lights";
  auto("dusk", `${outName} at sunset`, "moon", outside.map((p) => on(p, 80, WARM)), sun("sunset"));
  auto("late", `${outName} off at 11`, "off", outside.map(off), at("23:00"));
  const locks = all.filter((p) => p.c.kind === "lock");
  auto("lockup", locks.length === 1 ? `Lock ${partName(locks[0])} at 10`.slice(0, 30) : "Lock the doors at 10", "door", locks.map((p): ControlRequest => ({ id: p.c.id, action: "lock" })), at("22:00"));
  // A way in (a lock, a door, a garage door) with a light in the same room: the light comes on for a while when someone comes in after dark.
  const lightIn = (room: string) => all.filter((p) => isLight(p) && room && p.d.rooms[0] === room);
  const way = things.map((t) => ({ t, to: (t.c.kind === "lock" ? "unlocked" : (t.c.kind === "cover" && t.c.door) || (t.c.kind === "sensor" && ["door", "garage"].includes(t.c.sense)) ? "open" : "") as TriggerTo | "", lights: lightIn(t.room) })).find((x) => x.to && x.lights.length);
  if (way && way.to) auto("wayin", "Light the way in", "door", way.lights.slice(0, 3).map((p) => on(p, 80, WARM)), happens(way.t, way.to, { dark: true }), { lasts: 10 });
  const cam = things.map((t) => ({ t, lights: lightIn(t.room) })).find((x) => x.t.c.kind === "camera" && x.lights.length && (outsideRooms.includes(x.t.room) || /garage|drive|front|back|yard|porch|patio|gate|door/i.test(`${x.t.name} ${roomName(x.t.room)}`)));
  if (cam) auto("camlight", "Lights on when someone comes", "sun", cam.lights.slice(0, 3).map((p) => on(p, 100, CLEAR)), happens(cam.t, "motion", { dark: true }), { lasts: 10 });
  const shades = all.filter((p) => p.c.kind === "cover" && !p.c.door && !/garage|door|gate/i.test(`${p.d.name} ${p.c.name}`));
  auto("shadesup", "Shades open on weekdays", "sunrise", shades.map((p): ControlRequest => ({ id: p.c.id, action: "open" })), at("07:00", WEEK));
  auto("shadesdown", "Shades close at sunset", "moon", shades.map((p): ControlRequest => ({ id: p.c.id, action: "close" })), sun("sunset"));
  const isBell = (t: Thing) => t.c.kind === "camera" && (/door ?bell/i.test(`${t.d.name} ${t.d.model} ${t.c.name}`) || t.c.event?.kind === "ding");
  const bell = things.find(isBell);
  if (bell) auto("bellsay", "Say when the doorbell rings", "bell", [], happens(bell, "ding"), { announce: "Someone is at the door." });
  const lights = all.filter(isLight);
  if (lights.length >= 2) auto("lightsout", "Lights out at midnight", "off", lights.map(off), at("00:00"));

  // Alerts: told when it happens, and nothing in the home changes.
  const alert = (id: string, name: string, when: SceneWhen) => {
    if (taken(name) || out.filter((o) => o.group === "alert").length >= 10) return;
    const text = alertSuggestion(when);
    out.push({ key: `alert:${id}`, group: "alert", name, icon: "bell", where: roomName(find(devices, when.event?.id ?? "")?.d.rooms[0] ?? "") || "Whole home", words: `${whenWords(when)}.`, draft: { name, room: WHOLE_HOME, icon: "bell", steps: [], when, notify: { text, to: [] } } });
  };
  const short = (lead: string, t: Thing, tail: string) => { let w = t.name.split(/\s+/); while (w.length > 1 && `${lead}${w.join(" ")}${tail}`.length > 30) w = w.slice(1); return `${lead}${w.join(" ")}${tail}`.slice(0, 30); };
  const each = (pick: (t: Thing) => boolean, most: number, make: (t: Thing) => void) => things.filter(pick).slice(0, most).forEach(make);
  each((t) => t.c.kind === "cover" && (!!t.c.door || /garage|door|gate/i.test(t.name)), 2, (t) => alert(`open:${t.c.id}`, short("", t, " left open"), happens(t, "open", { held: 15 })));
  each((t) => t.c.kind === "lock", 2, (t) => alert(`unlocked:${t.c.id}`, short("", t, " left unlocked"), happens(t, "unlocked", { held: 10 })));
  each(isBell, 1, (t) => alert(`ding:${t.c.id}`, "Doorbell", happens(t, "ding")));
  each((t) => t.c.kind === "camera" && !isBell(t), 2, (t) => alert(`night:${t.c.id}`, short("Night: ", t, ""), happens(t, "motion", { between: { from: "23:00", to: "05:00" } })));
  each((t) => t.c.kind === "sensor" && t.c.sense === "leak", 2, (t) => alert(`wet:${t.c.id}`, short("Water: ", t, ""), happens(t, "wet")));
  each((t) => t.c.kind === "sensor" && ["smoke", "co", "gas"].includes(t.c.sense), 1, (t) => alert(`smoke:${t.c.id}`, short("", t, " goes off"), happens(t, "detected")));
  each((t) => t.c.kind === "sensor" && ["door", "window", "garage"].includes(t.c.sense), 2, (t) => alert(`sopen:${t.c.id}`, short("", t, " left open"), happens(t, "open", { held: 10 })));
  each((t) => t.c.kind === "alarm", 1, (t) => alert(`alarm:${t.c.id}`, "Alarm goes off", happens(t, "sounding")));
  each((t) => t.c.kind === "robot", 1, (t) => alert(`stuck:${t.c.id}`, short("", t, " is stuck"), happens(t, "stuck")));
  return out;
}

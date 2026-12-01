/**
 * One-off requests the hub answers by itself, with no AI at all: the weather (the forecast it already has), the time,
 * timers, a room's lights, a scene by name, something onto a list. Only a request whose meaning is certain is answered
 * here; anything else returns null and goes to the host (a small model), and a real conversation to the live line.
 *
 * Replies are written in each host's manner from a few lines of their own, so the hub sounds like the host. Only the
 * voice that reads them costs anything (speak.ts).
 */
import type { ControlRequest, Device, Scene, Timer } from "../../../packages/core/src/index.ts";
import { timerWords } from "../../../packages/core/src/index.ts";

export interface QuickHouse {
  rooms: { id: string; name: string }[];
  devices: Device[];
  scenes: Scene[];
  lists: { id: string; name: string }[];
  timers: Timer[];
  timeZone: string;
  weather?: { place?: string; condition: string; temperature: number; high?: number; low?: number; days?: { date: string; condition: string; high: number; low?: number; rain?: number }[] };
}
export interface QuickOps {
  control: (req: ControlRequest) => Promise<void>;
  runScene: (scene: Scene) => Promise<{ done: number; failed: number }>;
  setTimer: (seconds: number, name: string) => Timer;
  stopTimer: (id: string) => void;
  listAdd: (listId: string, text: string) => Promise<void>;
  /** May this phone or tablet control this kind of device (the owner's rules)? */
  allowed: (kind: string) => boolean;
}
export interface QuickAnswer { text: string; did: string[]; intent: string }

/** How each host says "done", and what it adds to a weather report. Picked at random, so it never sounds canned. */
const DONE: Record<string, string[]> = {
  vincent: ["Done.", "Consider it done.", "Very good."],
  roxy: ["Done.", "All set.", "Got it."],
  otto: ["Done. As predicted.", "Accomplished.", "It is done."],
  ernest: ["Done! I think. Yes, done.", "There we are.", "All done!"],
  julian: ["Done.", "Taken care of.", "All set."],
  sora: ["Done.", "Solved.", "That checks out. Done."],
};
const SKY: Record<string, string[]> = {
  vincent: ["A fine day for it.", "Dress accordingly.", ""],
  roxy: ["Plan accordingly.", "", "Good to know."],
  otto: ["I foresaw this.", "", "The sky obeys no one. Except me, occasionally."],
  ernest: ["Not that I get out much.", "", "Lucky you, going outside."],
  julian: ["", "Noted in the almanac.", ""],
  sora: ["", "Statistically, at least.", ""],
};
const pick = (a: string[] | undefined) => (a?.length ? a[Math.floor(Math.random() * a.length)] : "");
const done = (who: string) => pick(DONE[who] ?? DONE.vincent);
const tail = (who: string) => pick(SKY[who] ?? SKY.vincent);

const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, fifty: 50, sixty: 60, ninety: 90 };
const num = (w: string) => (/^\d+$/.test(w) ? Number(w) : NUM[w]);

/** The words as spoken, without fillers: "hey vincent, could you please turn off the kitchen lights?" → "turn off the kitchen lights". */
export function plain(said: string): string {
  return said.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' :-]/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^(hey |ok |okay |so |um |uh )+/, "")
    .replace(/^(can you|could you|would you|will you|please|i'd like you to|i want you to)\s+/, "").replace(/^please\s+/, "")
    .replace(/\s+(please|thanks|thank you|for me|now|right now)$/g, "").replace(/\s+(please|thanks|thank you|for me)$/g, "").trim();
}

function roomNamed(house: QuickHouse, words: string): { id: string; name: string } | undefined {
  const w = words.replace(/^(the|all the|all|my)\s+/, "").replace(/\s+(room)$/, (m) => m).trim();
  if (!w) return undefined;
  const exact = house.rooms.filter((r) => r.name.toLowerCase() === w);
  if (exact.length === 1) return exact[0];
  const loose = house.rooms.filter((r) => r.name.toLowerCase().includes(w) || w.includes(r.name.toLowerCase()));
  return loose.length === 1 ? loose[0] : undefined;
}

const dayName = (d: Date, tz: string) => d.toLocaleDateString("en-US", { timeZone: tz || undefined, weekday: "long" }).toLowerCase();

/** The request answered by the hub, or null when it is not certain what is meant. `room` = the asking device's own room. */
export async function answerLocally(said: string, house: QuickHouse, who: string, room: string | undefined, ops: QuickOps): Promise<QuickAnswer | null> {
  const s = plain(said);
  if (!s || s.length > 120) return null;

  // THE WEATHER here (not "in Paris": that is a question for the host, who can look it up).
  if (/\b(weather|forecast|rain|raining|umbrella|temperature|sunny|snow|hot out|cold out)\b/.test(s) && !/\b(in|at|for) (?!the morning|the afternoon|the evening|today|tomorrow|tonight)[a-z]/.test(s.replace(/\b(in|for) (monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/, ""))) {
    const w = house.weather;
    if (!w) return null;
    const days = w.days ?? [];
    const tomorrow = /\btomorrow\b/.test(s);
    const weekday = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].find((d) => s.includes(d));
    const week = /\b(this week|week ahead|next few days|weekend)\b/.test(s);
    if (week && days.length) {
      const line = days.slice(0, 5).map((d) => `${dayName(new Date(d.date), house.timeZone).replace(/^./, (c) => c.toUpperCase())} ${d.condition.toLowerCase()}, ${Math.round(d.high)}`).join("; ");
      return { intent: "weather", did: [], text: `${line}. ${tail(who)}`.trim() };
    }
    let day = tomorrow ? days[1] ?? days[0] : weekday ? days.find((d) => dayName(new Date(d.date), house.timeZone) === weekday) : undefined;
    if ((tomorrow || weekday) && !day) return null;
    if (day) {
      const when = tomorrow ? "Tomorrow" : weekday!.replace(/^./, (c) => c.toUpperCase());
      const rain = day.rain !== undefined && day.rain >= 30 ? `, with a ${Math.round(day.rain)} percent chance of rain` : "";
      return { intent: "weather", did: [], text: `${when}: ${day.condition.toLowerCase()}, a high of ${Math.round(day.high)}${day.low !== undefined ? ` and a low of ${Math.round(day.low)}` : ""}${rain}. ${tail(who)}`.trim() };
    }
    const today = days[0];
    const rainToday = today?.rain !== undefined && today.rain >= 30 ? ` There's a ${Math.round(today.rain)} percent chance of rain.` : /\b(rain|umbrella)\b/.test(s) && today?.rain !== undefined ? " No rain to speak of." : "";
    return { intent: "weather", did: [], text: `It's ${w.temperature} degrees and ${w.condition.toLowerCase()}${w.high !== undefined ? `, heading for ${Math.round(w.high)}` : ""}.${rainToday} ${tail(who)}`.trim() };
  }

  // THE TIME AND DATE.
  if (/^(what time is it|what's the time|what is the time|tell me the time|the time)$/.test(s)) {
    const t = new Date().toLocaleTimeString("en-US", { timeZone: house.timeZone || undefined, hour: "numeric", minute: "2-digit" });
    return { intent: "time", did: [], text: `It's ${t}.` };
  }
  if (/^(what day is it|what's the date|what is the date|what's today's date|what is today's date|what day is today)$/.test(s)) {
    const d = new Date().toLocaleDateString("en-US", { timeZone: house.timeZone || undefined, weekday: "long", month: "long", day: "numeric" });
    return { intent: "date", did: [], text: `It's ${d}.` };
  }

  // TIMERS: "set a timer for ten minutes", "a pasta timer for 8 minutes", "cancel the timer".
  const m1 = /^(?:set |start )?(?:an? )?(?:([a-z]+) )?timer for (an?|\d+|[a-z-]+)(?: and a half)? (second|seconds|minute|minutes|hour|hours)$/.exec(s);
  const m2 = /^(?:set |start )?(?:an? )?(\d+|[a-z-]+)(?: and a half)? (second|seconds|minute|minutes|hour|hours) (?:([a-z]+) )?timer$/.exec(s);
  if (m1 || m2) {
    const [n, unit, name] = m1 ? [m1[2], m1[3], m1[1]] : [m2![1], m2![2], m2![3]];
    let count = num(n);
    if (count === undefined) return null;
    if (/and a half/.test(s)) count += 0.5;
    const seconds = Math.round(count * (unit.startsWith("hour") ? 3600 : unit.startsWith("minute") ? 60 : 1));
    if (!(seconds >= 1) || seconds > 24 * 3600 || house.timers.length >= 8) return null;
    const label = name && !["a", "an", "the", "my"].includes(name) ? name : "";
    ops.setTimer(seconds, label);
    return { intent: "timer", did: [`${label ? `${label[0].toUpperCase()}${label.slice(1)} timer` : "Timer"} set for ${timerWords(seconds)}`], text: `${done(who)} ${label ? `The ${label} timer` : "A timer"} for ${timerWords(seconds)}.` };
  }
  if (/^(cancel|stop|clear|turn off) (the |my )?timer$/.test(s) && house.timers.length === 1) {
    ops.stopTimer(house.timers[0].id);
    return { intent: "timer", did: ["Stopped the timer"], text: `${done(who)} The timer is off.` };
  }

  // A ROOM'S LIGHTS: "turn off the kitchen lights", "kitchen lights on", "lights off" (this device's own room), "turn off all the lights".
  // Normalised to [on|off, where]: "turn off the kitchen lights", "turn the kitchen lights off", "kitchen lights off".
  const l1 = /^(?:turn|switch|put) (on|off) (.*?)\s*(?:light|lights|lamp|lamps)$/.exec(s);
  const l2 = /^(?:turn|switch|put) (.*?)\s*(?:light|lights|lamp|lamps) (on|off)$/.exec(s) ?? /^(.*?)\s*(?:light|lights|lamp|lamps) (on|off)$/.exec(s);
  const lm = l1 ? [l1[1], l1[2]] : l2 ? [l2[2], l2[1]] : null;
  if (lm) {
    const on = lm[0] === "on", where = String(lm[1] ?? "").replace(/\bin the\b|\bin\b/g, "").trim();
    if (!ops.allowed("light")) return null;
    const lights = house.devices.filter((d) => d.status === "added").flatMap((d) => d.controls.filter((c) => c.kind === "light" && c.available).map((c) => ({ d, c })));
    let pickd: typeof lights, place: string;
    if (/^(all|all the|every|everything|the whole house|every room)$/.test(where) || /^all (the )?$/.test(where)) { pickd = lights; place = "every light in the house"; }
    else {
      const r = where && !/^(the|my)$/.test(where) ? roomNamed(house, where) : room ? house.rooms.find((x) => x.name === room || x.id === room) : undefined;
      if (!r) return null;
      pickd = lights.filter((x) => x.d.rooms.includes(r.id));
      place = `the ${r.name} lights`;
    }
    if (!pickd.length) return null;
    for (const x of pickd) await ops.control({ id: x.c.id, action: on ? "on" : "off" } as ControlRequest);
    return { intent: "lights", did: [`Turned ${on ? "on" : "off"} ${place}`], text: `${done(who)} ${place[0].toUpperCase()}${place.slice(1)} ${pickd.length === 1 && !/every/.test(place) ? "is" : "are"} ${on ? "on" : "off"}.` };
  }

  // A SCENE BY NAME, or by one of the phrases the household taught it.
  const bare = s.replace(/^(run|start|set|activate|turn on|do|it's|its|time for)\s+/, "").replace(/\s+(scene|mode|time)$/, "").replace(/^the\s+/, "").trim();
  const scene = house.scenes.filter((sc) => sc.name.toLowerCase() === bare || sc.name.toLowerCase() === s || (sc.says ?? []).some((x) => plain(x) === s));
  if (scene.length === 1) {
    const r = await ops.runScene(scene[0]);
    return { intent: "scene", did: [`Ran the scene "${scene[0].name}"${r.failed ? `; ${r.failed} thing${r.failed === 1 ? "" : "s"} did not answer` : ""}`], text: `${done(who)}${r.failed ? ` ${scene[0].name} is on, though ${r.failed} thing${r.failed === 1 ? "" : "s"} did not answer.` : ""}` };
  }

  // A LIST: "add milk to the shopping list", "put eggs on my shopping list".
  const m = /^(?:add|put) (.+?) (?:to|on|onto) (?:the |my )?(.+?)(?: list)?$/.exec(s);
  if (m) {
    const item = m[1].trim(), wanted = m[2].trim();
    const list = house.lists.filter((l) => l.name.toLowerCase() === wanted || l.name.toLowerCase() === `${wanted} list`);
    if (list.length !== 1 || !item || item.length > 60) return null;
    await ops.listAdd(list[0].id, item);
    return { intent: "list", did: [`Added ${item} to ${list[0].name}`], text: `${done(who)} ${item[0].toUpperCase()}${item.slice(1)} is on the ${list[0].name} list.` };
  }

  return null;
}

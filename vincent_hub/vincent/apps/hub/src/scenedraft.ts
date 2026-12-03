/**
 * A scene from a description. Someone says (or types) what they want ("movie night in the family room: Apple TV on,
 * lights down to 20%, and stop the music in the kitchen") and this works out the rooms, the things and what each
 * should do, as a scene ready to be checked and saved. It can also change a draft it made ("also lock the front door").
 *
 * The model only proposes. Everything it names is checked against the real house here: a thing that is not there, an
 * input the TV does not have, music that cannot be found, are reported back, never guessed at. A scene never unlocks
 * or opens a door, and nothing runs or is saved from here: the person sees the draft first.
 */
import { SCENE_ICONS, isPlugged, isScreen, ruleFor, sceneCan, stepFits, type Control, type ControlRequest, type Device, type MediaItem, type Room } from "../../../packages/core/src/index.ts";
import { CloudLimit, google } from "./cloud.ts";
import { TalkRefusal } from "./talk.ts";

const MODEL = process.env.VINCENT_TALK_MODEL || "gemini-3.8-flash";

export interface DraftAsk { /** What was typed. */ text?: string; /** What was said: a WAV recording, base64. */ audio?: string; /** The room the person started from, if any (room id). */ room?: string; /** A draft to change, with what was asked for so far. */ before?: { said: string[]; name: string; icon: string; steps: ControlRequest[]; says: string[]; announce?: string } }
export interface SceneDraft {
  /** What was understood to have been said or typed this time. */
  heard: string;
  name: string; icon: string;
  /** The rooms it touches (room ids). `whole` = it was asked for the whole home. */
  rooms: string[]; whole: boolean;
  steps: ControlRequest[];
  says: string[];
  /** Words to be said aloud on the home's phones and tablets when it runs, if any were asked for. */
  announce: string;
  /** What was asked for and could not be put in, in plain words. */
  missing: string[];
  /** One short question, when something essential could not be told. */
  ask: string;
  /** What kind of thing was really asked for: only to be told when something happens ("alert"), or something that should run by itself ("auto"). Empty = a scene to tap. */
  wants: "" | "alert" | "auto";
}
export interface DraftDeps {
  devices: () => Promise<Device[]>;
  rooms: () => Room[];
  /** A TV's or box's inputs and apps, by control id. */
  inputs: (controlId: string) => Promise<string[]>;
  /** Finds music by name for a speaker without playing it. */
  music: (controlId: string, query: string, from?: string) => Promise<MediaItem | null>;
  /** The kinds of thing this phone or tablet may not control. */
  deny: string[];
  device?: string;
}

const handleOf = (n: number) => `t${n + 1}`;
const label = (d: Device, c: Control) => (c.name === d.name || d.controls.length === 1 ? d.name : `${d.name} ${c.name}`);

interface ModelStep { handle: string; do: string; level?: number; music?: string; from?: string; input?: string; volume?: number }
interface ModelOut { wants?: string; announce?: string; heard?: string; name?: string; icon?: string; whole?: boolean; steps?: ModelStep[]; says?: string[]; missing?: string[]; ask?: string }

const SCHEMA = {
  type: "OBJECT",
  properties: {
    heard: { type: "STRING", description: "What the person said or typed this time, word for word." },
    name: { type: "STRING", description: "A short name for the scene, in Title Case, at most 30 letters: Movie Night, Good Night, Cooking." },
    icon: { type: "STRING", enum: Object.keys(SCENE_ICONS) },
    whole: { type: "BOOLEAN", description: "True only when the scene is for the whole home (everything off, good night, leaving)." },
    steps: { type: "ARRAY", items: { type: "OBJECT", properties: {
      handle: { type: "STRING" },
      do: { type: "STRING", enum: ["on", "off", "dim", "open", "close", "lock", "play", "stop", "input", "start", "dock", "set", "choose", "press"] },
      level: { type: "NUMBER", description: "For dim: brightness 1 to 100. For set: the number, within the range that setting lists." },
      music: { type: "STRING", description: "For play: what to play, as the person named it (a station, a channel, an artist, a playlist)." },
      from: { type: "STRING", enum: ["siriusxm", "spotify", "radio", "amazon", "favourites"], description: "For play: the service, only if the person named one." },
      input: { type: "STRING", description: "For input: one of that TV's or box's listed inputs or apps, exactly as listed. For choose: one of that setting's listed choices, exactly as listed." },
      volume: { type: "NUMBER", description: "For play: volume 0 to 100, only if the person asked for one." },
    }, required: ["handle", "do"] } },
    says: { type: "ARRAY", items: { type: "STRING" }, description: "One or two short commands the household would naturally say to a host to get this, lower case, as an instruction, naming the room when the scene is for one room: \"play country in the living room\", \"movie time in the family room\", \"lock up for the night\". Never just the scene's name: that always works already." },
    announce: { type: "STRING", description: "Only if the person asked for something to be said or announced when the scene runs: the words to say, as a short sentence (\"Dinner is ready. Come to the kitchen.\"). Otherwise empty." },
    missing: { type: "ARRAY", items: { type: "STRING" }, description: "Things the person asked for that this home has nothing for, each in a few plain words." },
    ask: { type: "STRING", description: "One short question, only when something essential cannot be told (which of two TVs). Otherwise empty." },
    wants: { type: "STRING", enum: ["scene", "alert", "auto"], description: "alert = the person only wants to be TOLD when something happens (let me know, notify me, alert me, tell me if the garage is left open) and nothing in the home is to change. auto = they want it to happen BY ITSELF (at a time, at sunset, every morning, when the door opens). scene = neither: something to run with a tap." },
  },
  required: ["heard", "name", "icon", "steps"],
};

const RULES = `You turn what someone in a home says into a SCENE: a saved set of things that all happen with one tap.

You are given THE HOUSE (every thing a scene can set, with a handle, its room, and what it can be told to do) and what the person said. Answer with the scene as JSON.

- Use only handles from THE HOUSE, and for each only what its line says it can do. Put a thing in the scene only if the person asked for it, or plainly meant it ("movie night" means the TV on and the room's lights low; "good night" means lights off, music stopped, doors locked).
- "the lights" in a room means every light in that room. "everything" means all of the room's lights, speakers and TVs.
- If the person named no room and started from a room, they mean that room. If they named none and started from the whole home, work out the room from the things they named.
- A TV or TV box: "on", "off", or "input" with one of ITS OWN listed inputs or apps. To watch a box (Apple TV, PlayStation), switch the TV to the input that box is on if the list shows one, and switch the box on.
- A speaker: "play" with the music as the person named it, or "stop". Do not invent music they did not ask for.
- SiriusXM, Spotify, Amazon Music and radio are where music comes from, not things in the house: never call them missing. Put a named service in "from".
- The home can say something aloud on its phones and tablets ("announce that dinner is ready", "tell everyone the movie is starting"): put the words in "announce". That is not a thing in THE HOUSE and is never missing.
- A door: "lock" only. Never unlock a door or open a garage: if asked, leave it out and say so in "missing".
- A light: "on", "off", or "dim" with a level.
- If they ask for something THE HOUSE has nothing for, leave it out and name it in "missing".
- If the person only wants to be told when something happens ("let me know when the garage is left open", "alert me if the front door unlocks"), that is an alert, not a scene: set "wants" to "alert", put nothing in "steps", and do not list anything as missing. If they want something to happen by itself (a time of day, sunset, when a door opens), set "wants" to "auto" and still fill in what it should do; the timing is set afterwards, so do not call it missing.
- Ask a question only if you truly cannot choose (two TVs in the room and no hint which). Otherwise make the sensible choice.
- When a DRAFT SO FAR is given, the person is changing it: start from that draft, apply what they said now, and return the whole scene again. Keep its name unless they ask to rename it.`;

export async function draftScene(ask: DraftAsk, deps: DraftDeps): Promise<SceneDraft> {
  const rooms = deps.rooms(), devices = (await deps.devices()).filter((d) => d.status === "added");
  const roomName = (d: Device) => d.rooms.map((id) => rooms.find((r) => r.id === id)?.name).filter(Boolean).join(" and ") || "no room";
  const barred = (kind: string) => { const rule = ruleFor(kind); return !!rule && deps.deny.includes(rule); };

  // Every thing a scene can set, with a short handle, and for a TV its inputs and apps.
  const things = devices.flatMap((d) => d.controls.filter((c) => sceneCan(c) && (c.available !== false || (c.kind === "media" && isScreen(c)))).map((c) => ({ d, c })));
  const inputs = new Map<string, string[]>();
  await Promise.all(things.filter((t) => isScreen(t.c)).map(async (t) => { inputs.set(t.c.id, await deps.inputs(t.c.id).catch(() => (t.c.kind === "media" ? t.c.inputs : []))); }));
  const can = (c: Control): string => {
    if (c.kind === "light") return c.dimmable ? "on, off, dim" : "on, off";
    if (c.kind === "switch") return "on, off";
    if (c.kind === "cover") return "open, close";
    if (c.kind === "lock") return "lock";
    if (c.kind === "robot") return "start, dock (send it home)";
    if (c.kind === "valve") return "water off (close), water on (open)";
    if (c.kind === "level") return `a setting that is a number: set (level ${c.min} to ${c.max}${c.unit ? ` ${c.unit}` : ""})`;
    if (c.kind === "choice") return `a setting with choices: choose (input: ${c.options.slice(0, 20).join(" | ")})`;
    if (c.kind === "press") return "a button: press";
    if (c.kind === "media" && isScreen(c)) { const list = inputs.get(c.id) ?? []; return `a TV or TV box: on, off${list.length ? `, input (${list.slice(0, 40).join(" | ")})` : ""}`; }
    return "a speaker: play, stop";
  };
  const byHandle = new Map(things.map((t, i) => [handleOf(i), t]));
  const handleFor = (id: string) => [...byHandle].find(([, t]) => t.c.id === id)?.[0];
  const house = [...byHandle].map(([h, t]) => `[${h}] ${label(t.d, t.c)} (in ${roomName(t.d)}): ${can(t.c)}`).join("\n") || "(nothing a scene can set has been added yet)";

  const started = ask.room ? rooms.find((r) => r.id === ask.room)?.name : undefined;
  const beforeText = ask.before ? `\n\nDRAFT SO FAR\nName: ${ask.before.name}\nAsked for so far: ${ask.before.said.map((s) => `"${s}"`).join("; ")}${ask.before.announce ? `\nAnnounces: "${ask.before.announce}"` : ""}\nSteps: ${JSON.stringify(ask.before.steps.map((s) => ({ handle: handleFor(s.id), do: s.action === "brightness" ? "dim" : s.action === "pause" ? "stop" : s.action === "play" && s.item?.kind === "input" ? "input" : s.action, ...(s.action === "brightness" ? { level: s.value } : {}), ...(s.item ? (s.item.kind === "input" ? { input: s.item.title } : { music: s.item.title, ...(s.value !== undefined ? { volume: s.value } : {}) }) : {}) })).filter((s) => s.handle))}` : "";
  const parts: unknown[] = [{ text: `THE HOUSE\nRooms: ${rooms.map((r) => r.name).join(", ") || "none"}\n${house}\n\nThe person started from: ${started ?? "the whole home"}.${beforeText}\n\n${ask.audio ? "What they said is the recording that follows." : `What they said: "${String(ask.text ?? "").slice(0, 1200)}"`}` }];
  if (ask.audio) parts.push({ inlineData: { mimeType: "audio/wav", data: ask.audio } });

  let r: Response;
  try {
    r = await google(`v1beta/models/${MODEL}:generateContent`, { systemInstruction: { parts: [{ text: RULES }] }, contents: [{ role: "user", parts }], generationConfig: { temperature: 0.2, maxOutputTokens: 3000, responseMimeType: "application/json", responseSchema: SCHEMA } }, { kind: "talk", device: deps.device, timeout: 40_000, what: "scene" });
  } catch (e) {
    if (e instanceof CloudLimit) throw new TalkRefusal("limit", "Your host has done as much as they can for today. Make the scene by hand, or try again tomorrow.");
    if ((e as Error).name === "TimeoutError" || (e as Error).name === "AbortError") throw new TalkRefusal("slow", "That took too long. Try again.");
    throw new TalkRefusal("offline", "The hub could not reach the internet, so a scene cannot be made from a description right now. You can still make it by hand.");
  }
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) { console.log(`[scene] service said ${r.status}: ${String(j?.error?.message ?? "").slice(0, 160)}`); throw new TalkRefusal("service", "Your host could not work that out just now. Try again in a moment."); }
  let out: ModelOut = {};
  try { out = JSON.parse((j.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("")); } catch { throw new TalkRefusal("service", "Your host could not work that out. Try saying it another way."); }

  const missing = (out.missing ?? []).map((m) => String(m).slice(0, 120)).filter(Boolean);
  const steps: ControlRequest[] = [], seen = new Set<string>();
  for (const s of out.steps ?? []) {
    const t = byHandle.get(String(s.handle));
    if (!t || seen.has(t.c.id)) continue;
    const name = label(t.d, t.c), c = t.c;
    if (barred(c.kind)) { missing.push(`${name}: this device is not allowed to control it`); continue; }
    let step: ControlRequest | undefined;
    const act = String(s.do);
    if (c.kind === "light") step = act === "off" ? { id: c.id, action: "off" } : act === "dim" && c.dimmable ? { id: c.id, action: "brightness", value: Math.min(100, Math.max(1, Math.round(Number(s.level) || 50))) } : { id: c.id, action: "on" };
    else if (c.kind === "switch") step = { id: c.id, action: act === "off" ? "off" : "on" };
    else if (c.kind === "cover") { if (act === "close") step = { id: c.id, action: "close" }; else if (act === "open") step = { id: c.id, action: "open" }; }
    else if (c.kind === "robot") { if (act === "start" || act === "dock") step = { id: c.id, action: act }; }
    else if (c.kind === "valve") { if (act === "close" || act === "open") step = { id: c.id, action: act }; }
    else if (c.kind === "level") { const n = Number(s.level); if (act === "set" && Number.isFinite(n)) step = { id: c.id, action: "set", value: Math.min(c.max, Math.max(c.min, n)) }; }
    else if (c.kind === "choice") { const o = c.options.find((x) => x.toLowerCase() === String(s.input ?? "").toLowerCase()); if (act === "choose" && o) step = { id: c.id, action: "choose", option: o }; }
    else if (c.kind === "press") { if (act === "press") step = { id: c.id, action: "press" }; }
    else if (c.kind === "lock") { if (act === "lock") step = { id: c.id, action: "lock" }; else missing.push(`${name}: a scene never unlocks a door`); }
    else if (c.kind === "media" && isScreen(c)) {
      if (act === "off") step = { id: c.id, action: "off" };
      else if (act === "input") {
        const list = inputs.get(c.id) ?? [], want = String(s.input ?? "").toLowerCase().trim();
        const hit = list.find((x) => x.toLowerCase() === want) ?? list.find((x) => want && (x.toLowerCase().includes(want) || want.includes(x.toLowerCase())));
        if (hit) step = { id: c.id, action: "play", item: { kind: "input", id: hit, title: hit } };
        else { step = { id: c.id, action: "on" }; if (want) missing.push(`${name} has no ${isPlugged(String(s.input)) ? "input" : "app"} called "${String(s.input).slice(0, 40)}": it is only switched on`); }
      } else step = { id: c.id, action: "on" };
    } else if (c.kind === "media") {
      if (act === "stop" || act === "off") step = { id: c.id, action: "pause" };
      else if (act === "play" && s.music) {
        const item = await deps.music(c.id, String(s.music).slice(0, 120), s.from || undefined).catch(() => null);
        const volume = Number(s.volume);
        if (item) step = { id: c.id, action: "play", item: { kind: item.kind, id: item.id, title: item.title }, value: s.volume !== undefined && volume >= 0 && volume <= 100 ? Math.round(volume) : c.volume ?? 25 };
        else missing.push(`"${String(s.music).slice(0, 60)}" could not be found to play on ${name}`);
      }
    }
    if (!step || !stepFits(step, c)) continue;
    seen.add(c.id);
    steps.push(step);
  }
  const touched = [...new Set(steps.map((s) => devices.find((d) => d.controls.some((c) => c.id === s.id))?.rooms[0]).filter((x): x is string => !!x))];
  return {
    heard: String(out.heard ?? ask.text ?? "").slice(0, 600),
    name: String(out.name ?? ask.before?.name ?? "").trim().replace(/[.!,;:]+$/, "").slice(0, 30),
    icon: out.icon && out.icon in SCENE_ICONS ? out.icon : ask.before?.icon ?? "spark",
    rooms: touched, whole: !!out.whole,
    steps,
    says: (out.says ?? []).map((x) => String(x).toLowerCase().trim().slice(0, 60)).filter(Boolean).slice(0, 2),
    announce: String(out.announce ?? ask.before?.announce ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
    missing: [...new Set(missing)],
    ask: String(out.ask ?? "").slice(0, 200),
    wants: out.wants === "alert" || out.wants === "auto" ? out.wants : "",
  };
}

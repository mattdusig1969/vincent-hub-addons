/**
 * The objects the Vincent app and the hub service speak.
 *
 * The app never sees a Home Assistant entity id. Ids here are opaque strings the
 * hub hands out; what they map to inside Home Assistant stays on the hub.
 */

export type Category = "lights" | "media" | "security" | "climate" | "other";

export const CATEGORIES: { id: Category; label: string }[] = [
  { id: "lights", label: "Lights" },
  { id: "media", label: "Music & TV" },
  { id: "security", label: "Security" },
  { id: "climate", label: "Climate" },
  { id: "other", label: "Everything else" },
];

/**
 * Vincent's own list, kept on top of whatever Home Assistant holds:
 *  found   — the hub knows about it; the household has not chosen it
 *  added   — shown and controlled in the app (and by voice)
 *  ignored — hidden from "Add a device" until restored
 */
export type ListStatus = "found" | "added" | "ignored";

/**
 * What stands between a found device and control:
 *  ready   — nothing; adding it is instant
 *  confirm — Home Assistant found it and waits for a yes (no account needed)
 *  login   — the maker requires an account or a pairing code
 */
export type Needs = "ready" | "confirm" | "login";

export interface Device {
  id: string;
  /** What the household calls it. Their own name when they gave one, else the maker's. */
  name: string;
  /** What the device calls itself. Never changed by Vincent. */
  makerName: string;
  maker: string;
  model: string;
  category: Category;
  status: ListStatus;
  needs: Needs;
  /** The rooms it is in (room ids). A device can be in several: a speaker that covers the kitchen and the dining room. */
  rooms: string[];
  /** A room name the hub can guess (the device told it, e.g. a Sonos named "Office"). Offered when adding. */
  suggestedRoom?: string;
  /** The controls this device offers. Empty until it is ready. */
  controls: Control[];
  /** Set when this is a second view of something better added another way (a Sonos speaker that Alexa also lists): the maker to use instead. */
  twin?: string;
}

interface ControlBase {
  id: string;
  name: string;
  /** False when the device is offline or unpowered. */
  available: boolean;
  /** When it last changed (ISO time), so the home screen can lead with what just happened. */
  changed?: string;
  /** A lesser setting: kept on the device's own page and off its card, so the card stays short. */
  more?: boolean;
}

export type Control =
  | (ControlBase & {
      kind: "light"; on: boolean; dimmable: boolean; brightness: number;
      /** True when it can show colours. */
      colors?: boolean;
      /** The whites it can show, warmest to coolest, in kelvin. Absent when it has one white only. */
      whites?: [number, number];
      /** What it shows now: a colour (0xRRGGBB) or a white (kelvin). Neither when off or not known. */
      rgb?: number; kelvin?: number;
    })
  | (ControlBase & { kind: "switch"; on: boolean; /** A fan that has speeds: how fast now, 1 to 100 (0 when off). */ speed?: number })
  | (ControlBase & {
      kind: "media"; state: "playing" | "paused" | "idle" | "off";
      /** What Vincent itself last started here ("kind:id" of the item), while it is still what plays; "" when something else took over. Absent from an older hub. */ started?: string; /** On, with one of its own sources chosen, on a system that never says "playing" (a Control4 room): counted as something happening now. */ sounding?: boolean; /** The TV or box is switched on (Home Assistant says "on"), though nothing is "playing": a game console or an input showing. */ powered?: boolean; title?: string; artist?: string; album?: string; volume?: number;
      /** True when its sound can only be turned up or down a step at a time (a TV whose sound comes from a soundbar): there is no level to show or set. */
      volumeSteps?: boolean;
      /** Address of the cover art on the hub; changes when the art does. */
      art?: string;
      /** Whether its sound can be switched off and back on, and whether it is off now. */
      mutes?: boolean; muted?: boolean;
      /** True for a TV or TV box that takes the keys of a remote (arrows, select, back, home). */
      remote?: boolean;
      /** The app on screen, when a TV box says ("YouTube TV"). */
      app?: string;
      /** The input in use ("TV", "Line-in") and the ones it can switch to. */
      source?: string; inputs: string[];
      /** The players playing together with this one, itself included, the leader first (control ids). One entry = playing alone. */
      group: string[];
      /** True when it can play together with other speakers of its kind. */
      groups: boolean;
      /** The kind it groups with ("sonos", "heos", "linkplay", "bluesound" ...): only speakers of the same kind play together. */
      groupKind?: string;
      /** "sonos" = the hub can list this speaker's favourites and playlists. */
      library: "sonos" | "none";
    })
  | (ControlBase & {
      kind: "climate"; current?: number;
      /** The temperature it is set to, in heat or cool. In "both" it keeps the room between `low` and `high` instead. */
      target?: number; low?: number; high?: number;
      /** What it is set to do: heat · cool · both (heat and cool) · auto · fan · dry · off. */
      mode: string;
      /** The modes this thermostat has. */
      modes?: string[];
      /** What it is doing this minute: heating · cooling · fan · idle. */
      doing?: string;
    })
  | (ControlBase & { kind: "lock"; locked: boolean; /** The lock says it is stuck part way (a bolt that met the frame). */ jammed?: boolean })
  | (ControlBase & {
      kind: "alarm";
      /** off · home (Stay: doors and windows watched, people inside) · away · night · arming (the exit delay) · pending (the entry delay: someone came in) · triggered (sounding). */
      state: "off" | "home" | "away" | "night" | "arming" | "pending" | "triggered";
      /** The ways it can be set, in our words. */
      modes: ("home" | "away" | "night")[];
      /** True when the panel wants its code to be turned off (and `armCode` to be set). */
      needsCode?: boolean; armCode?: boolean;
      /** Its sensors: each door, window and motion detector, and whether it is open (or seeing movement) now. */
      zones?: AlarmZone[];
      /** False when a door or window is open and not bypassed: the panel will not set until it is shut or bypassed. */
      ready?: boolean;
    })
  | (ControlBase & { kind: "cover"; open: boolean; /** A way into the house (a garage door, a door, a gate), as against a shade or a blind. */ door?: boolean })
  | (ControlBase & {
      kind: "camera";
      /** Address of its newest picture on the hub ("" = none to show). */
      still: string;
      /** True when it can be watched live. */
      live: boolean;
      /** The last time it saw motion or its button was pressed. */
      event?: { at: string; kind: "motion" | "ding" };
    })
  | (ControlBase & {
      /** Something that only reports: a door or window, motion, a leak, smoke, the temperature, a reading. Nothing to press. */
      kind: "sensor";
      sense: SenseKind;
      /** For a yes-or-no sensor: open, wet, smoke, movement now. */
      on?: boolean;
      /** For a reading: the number, and its unit as the maker gives it ("°F", "%", "W"). */
      value?: number; unit?: string;
      /** For a reading in words (a washer's "Rinsing"). */
      text?: string;
      /** True when this is something to act on now: water, smoke, carbon monoxide, gas. */
      alert?: boolean;
    })
  | (ControlBase & {
      /** A robot vacuum, or a robot mower (`mower`). */
      kind: "robot"; mower?: boolean;
      state: "working" | "docked" | "returning" | "paused" | "idle" | "error";
      /** How full its battery is, 0 to 100, when it says. */
      battery?: number;
    })
  | (ControlBase & { kind: "valve"; open: boolean })
  /** A setting that is a number between two ends: a bed's firmness, a sprinkler's minutes. */
  | (ControlBase & { kind: "level"; value: number; min: number; max: number; step: number; unit?: string })
  /** A setting chosen from a short list: a bed's position, a washer's program. */
  | (ControlBase & { kind: "choice"; value: string; options: string[] })
  /** Something done at a press, with nothing to show afterwards: "Run now", "Find my remote". */
  | (ControlBase & { kind: "press" })
  | (ControlBase & {
      /** A water heater. */
      kind: "water"; current?: number; target?: number; mode: string;
      /** Its modes in its maker's words ("Eco", "Heat pump", "Off"). */
      modes: string[];
      min?: number; max?: number;
    })
  | (ControlBase & {
      /** A humidifier, dehumidifier or air purifier that sets a humidity. */
      kind: "humidity"; on: boolean; target?: number; current?: number; dry?: boolean; min?: number; max?: number;
    });

/** What a sensor senses. */
export type SenseKind = "door" | "window" | "garage" | "motion" | "presence" | "leak" | "smoke" | "co" | "gas" | "temperature" | "humidity" | "air" | "power" | "energy" | "battery" | "state" | "other";

/** One of an alarm's sensors. `open` = a door or window open, or a motion detector seeing movement. */
export interface AlarmZone { name: string; kind: "door" | "window" | "motion" | "smoke" | "water" | "other"; open: boolean; bypassed?: boolean; trouble?: boolean; offline?: boolean;
  /** Which sensor, for "bypass" / "unbypass". */ id?: string;
  /** The alarm can be set without watching this one (Alarm.com, when the panel allows it for this sensor). */ canBypass?: boolean }

export type Action =
  | "on" | "off" | "brightness" | "color" | "white"
  | "play" | "pause" | "volume" | "louder" | "quieter" | "mute" | "next" | "previous"
  | "target" | "low" | "high" | "mode"
  | "lock" | "unlock"
  | "arm" | "disarm"
  /** An alarm's sensor (`zone`): set the alarm without watching it, or watch it again. */
  | "bypass" | "unbypass"
  | "open" | "close"
  | "key"
  /** A robot: start working, pause, go back to its dock. A fan: its speed (value). A humidifier: the humidity it keeps (value). */
  | "start" | "dock" | "speed" | "humidity"
  /** A general setting: a number (value), a choice from its list (option), or a press. */
  | "set" | "choose" | "press";

/** The keys of a TV remote, in our own words. The hub turns each into what the TV's maker calls it. */
export const REMOTE_KEYS = ["up", "down", "left", "right", "select", "back", "home", "playpause", "rewind", "forward", "volup", "voldown"] as const;
export type RemoteKey = (typeof REMOTE_KEYS)[number];

/** A thermostat's modes in plain words, in the order they are offered. */
export const CLIMATE_MODES: { id: string; name: string }[] = [
  { id: "heat", name: "Heat" }, { id: "cool", name: "Cool" }, { id: "both", name: "Heat and cool" }, { id: "auto", name: "Auto" },
  { id: "fan", name: "Fan" }, { id: "dry", name: "Dry" }, { id: "off", name: "Off" },
];

export interface ControlRequest {
  id: string; action: Action; value?: number;
  /** For "key": which key of the remote was pressed. */
  key?: string;
  /** For a thermostat's "mode": the mode to switch to. For an alarm's "arm": home, away or night. */
  mode?: string;
  /** For an alarm that asks for one: its code. Never kept. */
  code?: string;
  /** For "bypass" / "unbypass": which of the alarm's sensors (its `id`). */
  zone?: string;
  /** For a light: the colour (0xRRGGBB) or the white (kelvin) to show. With "color" / "white", or along with "brightness". */
  rgb?: number; kelvin?: number;
  /** For "choose": which of the setting's options. */
  option?: string;
  /** For a speaker in a scene: what "play" starts. `value` is then the volume. */
  item?: { kind: string; id: string; title: string };
}

/** Something a speaker can be asked to play. */
export interface MediaItem {
  /** amazon = something Amazon Music is asked for by name (an Echo plays what it is told, it has no catalogue to browse). */
  /** music = something from Music Assistant (its services, its library, its radio and podcasts). */
  kind: "favourite" | "playlist" | "radio" | "input" | "sxm" | "spotify" | "amazon" | "music";
  id: string;
  title: string;
  subtitle?: string;
  art?: string;
  /** True when it holds more things (an album, a playlist, an artist) and can be opened. */
  opens?: boolean;
  /** False when it can only be opened, not played as a whole. */
  plays?: boolean;
}

export interface MediaGroup { label: string; items: MediaItem[] }

/** A streaming service the household signs in to once, so Vincent can show its catalogue. */
export interface ServiceStatus {
  linked: boolean;
  /** The account's name, once linked. */
  account: string;
  /** The service's sign-in page, while a sign-in is under way. */
  signIn?: string;
}

/** What a speaker offers. Favourites come grouped by the service they belong to ("Spotify", "SiriusXM"). */
export interface MediaSources {
  favourites: { service: string; items: MediaItem[] }[];
  playlists: MediaItem[];
  /** How many app logos the hub is still looking up: ask again in a little while for them. */
  logosWaiting?: number;
  inputs: MediaItem[];
  /** A television or TV box: it is offered its apps and inputs, not music stations. */
  screen?: boolean;
  /** True when the player only plays its own sources (a Control4 room, a receiver): it can be switched between them, but cannot be sent a station or a song. */
  own?: boolean;
  /** False when internet radio is not available on this hub. */
  radio: boolean;
  /** True when the household has SiriusXM (a saved SiriusXM station): the whole channel guide can be played. */
  siriusxm: boolean;
  /** True when this player can play Spotify through the household's Sonos. */
  spotify: boolean;
  /** For an Echo: things to ask Amazon Music for, by name. Anything else can be typed. */
  amazon?: MediaGroup[];
  /** True when Music Assistant can play here: the music services the owner added to it. */
  music?: boolean;
}

/** Music Assistant on this hub. `setup` = its own page, where music services are added; `empty` = none added yet. */
export interface MusicStatus { ready: boolean; empty: boolean; setup: string }

/** The weather at the home. `condition` is a plain word: sunny, cloudy, partlycloudy, rainy, snowy, fog, clear-night… */
export interface Weather {
  place: string;
  condition: string;
  temperature: number;
  unit: string;
  high?: number;
  low?: number;
  /** Now, where the forecast source says: how it feels, the air's dampness (%), the wind, the sun's strength. */
  feels?: number; humidity?: number; wind?: number; uv?: number;
  /** The units the wind and the rain are counted in ("mph", "in"). */
  windUnit?: string; wetUnit?: string;
  days: WeatherDay[];
}
export interface WeatherDay {
  date: string; condition: string; high: number; low?: number;
  /** Chance of rain or snow (%), how much is expected, the wind, the dampness (%), the sun's strength: each only when the source gives it. */
  rain?: number; wet?: number; wind?: number; humidity?: number; uv?: number;
  /** Hour by hour, for the days the source reaches (usually today and tomorrow). */
  hours?: { at: string; condition: string; temperature: number; rain?: number }[];
}

export interface ListSummary { id: string; name: string; /** How many things are still to do. */ open: number }
export interface ListItem { id: string; text: string; done: boolean }

/** A kitchen timer: counts down to `ends` and then rings, on the phone or tablet that set it, until it is stopped. Every screen shows it. */
export interface Timer { id: string; /** "" when it was given no name. */ name: string; ends: string; /** Its whole length, in seconds. */ seconds: number; /** Who set it. */ by: string; /** Set on this device: this is the one that rings. */ mine?: boolean }
/** "4:05" or "1:02:09" left of a number of seconds. */
export function timerLeft(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
/** A length in words: "10 minutes", "1 hour 30 minutes", "45 seconds". */
export function timerWords(seconds: number): string {
  const s = Math.max(0, Math.round(seconds)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60, n = (v: number, w: string) => `${v} ${w}${v === 1 ? "" : "s"}`;
  return [h && n(h, "hour"), m && n(m, "minute"), r && !h && n(r, "second")].filter(Boolean).join(" ") || "0 seconds";
}

/** Where the home is. Empty until a ZIP code is given. */
export interface HomePlace { zip: string; place: string; timeZone: string; contact: string }

/** The hub's own software. */
/** How a hub takes newer versions of Vincent: by itself overnight or when nobody is using the app; the minute one is out; or only when asked. */
export type UpdateMode = "auto" | "eager" | "manual";
export interface Software { version: string; latest: string; canUpdate: boolean; updates?: UpdateMode }

export interface Room {
  id: string;
  name: string;
  /** What kind of room it is, when the household said. Otherwise guessed from the name (see roomKind). */
  kind?: import("./scenes.ts").RoomKind;
  /** Address of the room's photo on the hub (changes when the photo does), if one was taken. */
  photo?: string;
  /**
   * Whole Home: every home has one. It holds what belongs to the house rather than to a room: the alarm, the doorbell,
   * the front door's lock and light, a hallway light or shade, the garage door. It can be renamed but not deleted.
   */
  whole?: boolean;
}

/** Words in a device's name, or in the area it came with, that place it in the house rather than in a room. */
const HOUSE_WORDS = /\b(front (door|porch|yard|entry|light|lights)|entry|entrance|entryway|foyer|hall|halls|hallway|hallways|corridor|stair|stairs|stairway|staircase|landing|porch|driveway|walkway|pathway|outdoor|outdoors|exterior|perimeter|whole (home|house)|doorbell|garage door)\b/i;

/** A device that belongs to the house rather than to a room: the alarm, a doorbell, a lock, a garage door, a hallway light. */
export function belongsToHouse(d: { name?: string; makerName: string; suggestedRoom?: string; controls: { kind: string }[] }): boolean {
  if (d.controls.some((c) => c.kind === "alarm" || c.kind === "lock")) return true;
  return HOUSE_WORDS.test(`${d.name ?? ""} ${d.makerName} ${d.suggestedRoom ?? ""}`);
}

/** The pre-made looks. The hub remembers the home's choice so every phone and tablet matches. */
export const THEMES = [
  { id: "ivory", name: "Ivory" },
  { id: "midnight", name: "Midnight" },
  { id: "slate", name: "Slate" },
  { id: "forest", name: "Forest" },
  { id: "terracotta", name: "Terracotta" },
  { id: "onyx", name: "Onyx" },
] as const;

/** A household's own colours. Everything else on screen (cards, lines, quiet text) is worked out from these four. */
export interface Palette { ground: string; button: string; accent: string; ink: string }
export const CUSTOM_THEME = "custom";
export const DEFAULT_PALETTE: Palette = { ground: "#f4efe6", button: "#2a2520", accent: "#a8823c", ink: "#2a2520" };
/** A palette as sent by an app, kept only if all four are plain six-digit colours. */
export function cleanPalette(v: unknown): Palette | undefined {
  const p = v as Record<string, unknown> | null;
  if (!p || typeof p !== "object") return undefined;
  const ok = (c: unknown): c is string => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);
  return ok(p.ground) && ok(p.button) && ok(p.accent) && ok(p.ink) ? { ground: p.ground.toLowerCase(), button: p.button.toLowerCase(), accent: p.accent.toLowerCase(), ink: p.ink.toLowerCase() } : undefined;
}

export interface HubStatus {
  connected: boolean;
  /** Home Assistant's version on the hub. */
  version: string;
  homeName: string;
  /** True once the household has been through the device review once. */
  reviewed: boolean;
  /** True once an owner and an admin PIN exist. */
  setUp: boolean;
  owner: string;
  /** Vincent's own version on the hub. */
  vincent?: string;
  /** When the home was last used from a phone or tablet, or last changed. */
  used?: string;
  /** How many rooms the home has. */
  rooms?: number;
}

/** What the app hands the hub service at the end of first-time setup. */
export interface SetupRequest {
  owner: string;
  pin: string;
  /** The hub's own Home Assistant login, kept on the hub so the household can reach it later. */
  ha?: { username: string; password: string };
}

/** A brand the household can add by name, for devices the hub cannot find by listening. */
/** A maker with devices on the home network that the home has not added yet. `brands` are the ways to add them. */
export interface Seen { name: string; brands: string[]; count: number }

export interface Brand {
  id: string;
  name: string;
  category: Category;
  /** search = the hub goes looking · steps = the maker asks for something · matter = added by Matter code · link = needs the maker's website (not yet) · none = the maker gives no way in */
  how: "search" | "steps" | "matter" | "link" | "none";
  /** Can it be added? yes = the maker's devices work · some = only certain models · no = not compatible yet. */
  fit: "yes" | "some" | "no";
  /** What adding it takes, in a few words: "Requires your Ring username and password". */
  needs: string;
  /** The one paragraph shown on the brand's page: what works and anything to know before starting. */
  about?: string;
  /** For "some" and "no": which models do work, or what would. */
  models?: string;
  /** What to check first. Shown before starting, and again if nothing is found. */
  tips: string;
  /** "matter" when a Matter code is another way to add this brand. */
  also?: string;
  /** Other words it is looked for by (the companies that sell it, the service behind it), for the search. */
  aka?: string;
  /** Where to find this maker's Matter code, one short step per line. */
  guide?: string[];
  /** Which of the maker's devices this works for, in a sentence. */
  works?: string;
  /** How much adding it asks of the household: easy = found by itself, a button or a sign-in · steps = a setting or code from the maker's app first · advanced = developer settings, keys or stream addresses. Absent when it cannot be added. */
  setup?: "easy" | "steps" | "advanced";
  /** Something to buy or fit first: "A Hue Bridge". */
  requires?: string;
  /** Who makes the part of Home Assistant that talks to it: built-in = Home Assistant itself (or Matter / HomeKit) · community = a well-used add-on made by other developers. */
  source?: "built-in" | "community";
}

/** One question from a maker while a device is being added. */
export interface StepField {
  /** A last resort (a device's network address): kept out of sight until the person asks for it. */
  lastResort?: boolean;
  name: string;
  label: string;
  help?: string;
  /** code = a short number shown on the device or sent to the owner · qr = nothing to answer: a square code (`value`) to scan with the maker's own app */
  type: "text" | "password" | "number" | "code" | "toggle" | "choice" | "qr";
  /** With `code`, when the code always has this many digits: it is typed into that many boxes and sent when the last is filled. */
  digits?: number;
  required: boolean;
  value?: string | number | boolean;
  options?: { value: string; label: string }[];
}

/**
 * Where adding a device stands:
 *  form    — the maker asks something; answer `fields`
 *  wait    — the maker is waiting on the device (a button press, a search); ask again shortly
 *  done    — added
 *  stopped — not added; `text` says why
 */
export interface Step {
  /** link = the maker's own website has to be visited (`url`); the hub notices when that is finished. */
  kind: "form" | "wait" | "done" | "stopped" | "link";
  /** What the form's main button says, when "Continue" is not it ("Look again"). */
  action?: string;
  /** Help kept out of the way until it is needed: what to do when the maker's sign-in will not go through. */
  trouble?: string;
  /** With `wait`: what is going on, in a word ("Installing…"). */
  doing?: string;
  /** A picture that shows where to look in the maker's own app, by its path among the app's own files ("help/tuya-scan.jpg"). */
  picture?: string;
  /** With `link`: the page to open. */
  url?: string;
  /** Names the setup under way, for the next answer. Absent once it has ended. */
  flow?: string;
  title: string;
  text: string;
  fields: StepField[];
  errors?: Record<string, string>;
  message?: string;
  /** With `done`: the devices the maker brought (device ids), waiting to be given rooms. */
  brought?: string[];
  /** With `done`: the maker's name ("Ring"). */
  maker?: string;
  /** With `form`: a second way on, shown as a link under the form ("Didn't get it? Send another code"); sends these answers. */
  again?: { label: string; values: Record<string, unknown> };
}

/** One line of "where does each of these live": add it or leave it out, and its rooms. */
export interface Placement { id: string; add: boolean; rooms: string[]; newRooms?: string[] }

export interface AddResult {
  ok: boolean;
  /** Set when the maker asks for more before the device can be added: the first question. */
  step?: Step;
  /** Set when the device could not be added in one step. */
  needs?: Needs;
  message?: string;
}


/** A style changes shapes and lettering (fonts, corners, borders); a colour palette changes only colours. Any style goes with any palette. */
export const STYLES = [
  { id: "traditional", name: "Traditional", note: "Serif headings, soft corners" },
  { id: "modern", name: "Modern", note: "Clean sans, crisp corners" },
  { id: "contemporary", name: "Contemporary", note: "Rounded, no outlines" },
  { id: "classy", name: "Classy", note: "Fine lettering, gold hairlines" },
  { id: "trailer", name: "Trailer Park", note: "Loud, chunky, a good time" },
] as const;

/** The voices every character can take: three men and two women per accent, named for their manner; `id` is the voice maker's own name. */
export const VOICES = [
  { id: "Enceladus", sex: "Male", name: "Hushed and unhurried", note: "Never once raised his voice" },
  { id: "Charon", sex: "Male", name: "Calm and knowing", note: "Has an answer, and the patience to give it" },
  { id: "Fenrir", sex: "Male", name: "Eager and exuberant", note: "Delighted you asked" },
  { id: "Leda", sex: "Female", name: "Fresh and light", note: "Quick with a smile" },
  { id: "Sulafat", sex: "Female", name: "Warm and reassuring", note: "The host everyone remembers" },
] as const;
/** Roxy is a woman, so all five of hers are women's voices. */
const LADIES = [
  ...VOICES.filter((v) => v.sex === "Female"),
  { id: "Kore", sex: "Female", name: "Firm, but fair", note: "Consider it handled" },
  { id: "Aoede", sex: "Female", name: "Breezy and relaxed", note: "Nothing is ever a problem" },
  { id: "Zephyr", sex: "Female", name: "Bright and sparkling", note: "A morning person, all day" },
] as const;
/** Julian is a man: his own voice first, then four more men's. */
const GENTS = [
  { id: "Sadachbia", sex: "Male", name: "Lively and quick", note: "Has a line for everything" },
  { id: "Algieba", sex: "Male", name: "Smooth and easy", note: "Never in a hurry" },
  ...VOICES.filter((v) => v.sex === "Male"),
] as const;
/** Sora's own voice first, then four more women's. */
const SCHOLARS = [
  { id: "Achernar", sex: "Female", name: "Soft and clear", note: "Says it once, and says it right" },
  ...VOICES.filter((v) => v.sex === "Female"),
  { id: "Aoede", sex: "Female", name: "Breezy and relaxed", note: "Nothing is ever a problem" },
  { id: "Zephyr", sex: "Female", name: "Bright and sparkling", note: "A morning person, all day" },
] as const;
/** `voice` is what the character sounds like until the home chooses otherwise. */
export const CHARACTERS = [
  { id: "vincent", name: "Vincent", note: "The butler. Dry, courteous, unflappable.", locale: "en-GB", voice: "Enceladus", voices: VOICES },
  { id: "roxy", name: "Roxy", note: "The house manager. Warm, polished, quick.", locale: "en-US", voice: "Leda", voices: LADIES },
  { id: "otto", name: "Otto", note: "The all-seeing machine. Knows everything, and will remind you.", locale: "en-GB", voice: "Charon", voices: VOICES },
  { id: "ernest", name: "Ernest", note: "The nervous one in the box. Scared of his own shadow, bless him.", locale: "en-US", voice: "Fenrir", voices: VOICES },
  { id: "julian", name: "Julian", note: "The well-read one. Witty, friendly, and has read the manual. All of them.", locale: "en-US", voice: "Sadachbia", voices: GENTS },
  { id: "sora", name: "Sora", note: "The mathematician in the library. Brilliant, cheerful, always has the answer.", locale: "en-US", voice: "Achernar", voices: SCHOLARS },
] as const;

export const VOICE_LANGUAGES = [
  { id: "en", name: "English", accents: [{ id: "en-GB", name: "British" }, { id: "en-US", name: "American" }, { id: "en-AU", name: "Australian" }, { id: "en-IN", name: "Indian" }] },
  { id: "es", name: "Español", accents: [{ id: "es-ES", name: "España" }, { id: "es-US", name: "Latinoamérica" }] },
  { id: "fr", name: "Français", accents: [{ id: "fr-FR", name: "France" }, { id: "fr-CA", name: "Canada" }] },
  { id: "de", name: "Deutsch", accents: [{ id: "de-DE", name: "Deutschland" }] },
  { id: "it", name: "Italiano", accents: [{ id: "it-IT", name: "Italia" }] },
] as const;

export interface VoiceChoice { locale: string; voice: string }
/** What a character sounds like when the home has not chosen. */
export function defaultVoice(character: string): VoiceChoice {
  const c = CHARACTERS.find((x) => x.id === character) ?? CHARACTERS[0];
  return { locale: c.locale, voice: c.voice };
}


/** Pictures of the characters in this home. `version` is 0 while the standard picture is in use. */
export interface PortraitJob { state: "idle" | "waiting" | "working" | "done" | "failed"; startedAt?: number; message?: string }
export interface PortraitStatus {
  /** False when this hub cannot make pictures (the service is not switched on). */
  available: boolean;
  photos: string[];
  /** About how long one picture takes, in seconds. */
  seconds: number;
  characters: Record<string, PortraitJob & { version: number; /** The outfit the home picture was drawn in. */ style?: string }>;
}


/** The household's own style: their home in the pictures, their choice of lettering and shapes. Offered once they have added a photo of their home. */
export const HOME_STYLE = { id: "home", name: "Custom Home", note: "Your photos, your choices" } as const;
export const FONTS = [
  { id: "serif", name: "Bookish" },
  { id: "clean", name: "Clean" },
  { id: "rounded", name: "Rounded" },
  { id: "fine", name: "Fine" },
  { id: "chunky", name: "Chunky" },
] as const;
/** `shape` is one of STYLES: its corners, borders and buttons, and the characters' clothes in the pictures. */
export interface CustomStyle {
  font: string; shape: string;
  /** In My Home each character can wear a different style's outfit: character id to style id. */
  outfits?: Record<string, string>;
}
/** The style whose outfit a character wears in My Home. */
export const outfitOf = (custom: CustomStyle | undefined, character: string): string => custom?.outfits?.[character] ?? custom?.shape ?? "traditional";
export const DEFAULT_CUSTOM: CustomStyle = { font: "serif", shape: "traditional" };

export * from "./scenes.ts";

/** What the owner can stop one phone or tablet from controlling. */
export const RULES = [
  { id: "lights", name: "Lights and plugs", kinds: ["light", "switch"] },
  { id: "media", name: "Music and TV", kinds: ["media"] },
  { id: "climate", name: "Thermostats, water heaters and humidifiers", kinds: ["climate", "water", "humidity"] },
  { id: "locks", name: "Locks", kinds: ["lock"] },
  { id: "alarm", name: "The alarm", kinds: ["alarm"] },
  { id: "doors", name: "Garage doors and shades", kinds: ["cover"] },
  { id: "robots", name: "Robot vacuums, mowers and water valves", kinds: ["robot", "valve"] },
  { id: "settings", name: "Other settings: beds, sprinklers, appliances", kinds: ["level", "choice", "press"] },
  { id: "announce", name: "Announcements to other rooms", kinds: [] },
  { id: "call", name: "Video calls between rooms", kinds: [] },
  { id: "talk", name: "Talking to the host", kinds: [] },
  /** Away from home, through Vincent's service. Unlocking, opening a garage door and turning the alarm off ask the person to confirm first. */
  { id: "remote", name: "Control from away", kinds: [] },
] as const;
export type RuleId = (typeof RULES)[number]["id"];
export const ruleFor = (kind: string): RuleId | undefined => RULES.find((r) => (r.kinds as readonly string[]).includes(kind))?.id;
/** The kinds of line in the home's activity log, for filtering it. */
export const LOG_KINDS = [
  { id: "settings", name: "Settings" }, { id: "locks", name: "Locks" }, { id: "alarm", name: "Alarm" }, { id: "doors", name: "Doors" }, { id: "lights", name: "Lights" },
  { id: "climate", name: "Climate" }, { id: "media", name: "Music and TV" }, { id: "scenes", name: "Scenes" }, { id: "robots", name: "Robots and water" },
] as const;
export type LogKind = (typeof LOG_KINDS)[number]["id"];
/** One thing done to one control, in the log's words. "" = not worth a line (a slider nudged, a colour changed). */
export function controlWords(name: string, kind: string, action: string, value?: number, mode?: string): string {
  switch (action) {
    case "on": return `Turned on ${name}`;
    case "off": return `Turned off ${name}`;
    case "lock": return `Locked ${name}`;
    case "unlock": return `Unlocked ${name}`;
    case "arm": return `Set ${name} to ${mode === "away" ? "Away" : mode === "night" ? "Night" : "Stay"}`;
    case "disarm": return `Turned off ${name}`;
    case "bypass": return `Set ${name} to skip ${mode ?? "a sensor"}`;
    case "unbypass": return `Set ${name} to watch ${mode ?? "a sensor"} again`;
    case "open": return `Opened ${name}`;
    case "close": return `Closed ${name}`;
    case "target": return `Set ${name} to ${value}°`;
    case "mode": return `Set ${name} to ${mode ?? "a new mode"}`;
    case "play": return kind === "media" ? `Started ${name} playing` : "";
    case "pause": return kind === "media" || kind === "robot" ? `Paused ${name}` : "";
    case "start": return `Started ${name}`;
    case "dock": return `Sent ${name} back to its dock`;
    case "speed": return `Set ${name} to speed ${value}%`;
    case "humidity": return `Set ${name} to ${value}% humidity`;
    case "set": return `Set ${name} to ${value}`;
    case "choose": return `Changed ${name}`;
    case "press": return `Pressed ${name}`;
    default: return "";
  }
}
export * from "./reminders.ts";
export * from "./recipes.ts";
export * from "./guests.ts";
export * from "./holidays.ts";

/**
 * A taught way of saying a host's name that is really another assistant's call ("hey siri", "alexa"): never kept, or every
 * time someone in the room calls that assistant, a host answers.
 */
export const wakeIsAnothers = (phrase: string): boolean => /\b(siri|alexa|google|cortana|bixby|nabu|jarvis|mycroft)\b/i.test(phrase);

/** Something this person does at about this time most days, offered on Home with one tap (the hub works it out; it never acts by itself). */
export interface Habit {
  id: string; kind: "alarm" | "scene" | "media"; title: string; line: string;
  /** Alarm: the room its page opens at (the alarm is set and turned off there, by its own slide). */ room?: string;
  /** Scene: the scene to run. */ scene?: string;
  /** Media: the speaker and what to play on it. */ speaker?: string; item?: { kind: string; id: string; title: string; subtitle?: string; art?: string };
}

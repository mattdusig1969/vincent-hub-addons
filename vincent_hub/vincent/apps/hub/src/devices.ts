/**
 * Turns what Home Assistant holds into Vincent's device list, and carries commands back.
 *
 * Two sources make up "found":
 *  - devices Home Assistant already set up (it adds no-login devices on its own)
 *  - discoveries waiting for a yes (its config flows in progress)
 */
import type { HA, HaState } from "./ha.ts";
import { store } from "./store.ts";
import { learnTv, tvAnswers, tvElsewhere, wakeTv } from "./tvpower.ts";
import { MUSIC } from "./music.ts";
import type { AddResult, AlarmZone, Category, Control, ControlRequest, Device, Needs, SenseKind } from "../../../packages/core/src/index.ts";
import { CLIMATE_MODES } from "../../../packages/core/src/index.ts";

/** Home Assistant's names for a thermostat's modes, and ours. */
const MODE_OURS: Record<string, string> = { heat: "heat", cool: "cool", heat_cool: "both", auto: "auto", fan_only: "fan", dry: "dry", off: "off" };

/** Entity kinds the app can control, and the category each one puts a device in. */
const KIND: Record<string, { kind: Control["kind"]; category: Category; rank: number }> = {
  camera: { kind: "camera", category: "security", rank: 1 },
  lock: { kind: "lock", category: "security", rank: 1 },
  alarm_control_panel: { kind: "alarm", category: "security", rank: 0 },
  climate: { kind: "climate", category: "climate", rank: 2 },
  media_player: { kind: "media", category: "media", rank: 3 },
  light: { kind: "light", category: "lights", rank: 4 },
  cover: { kind: "cover", category: "other", rank: 5 },
  switch: { kind: "switch", category: "other", rank: 6 },
  fan: { kind: "switch", category: "other", rank: 6 },
  water_heater: { kind: "water", category: "climate", rank: 2 },
  humidifier: { kind: "humidity", category: "climate", rank: 2 },
  vacuum: { kind: "robot", category: "other", rank: 5 },
  lawn_mower: { kind: "robot", category: "other", rank: 5 },
  valve: { kind: "valve", category: "other", rank: 5 },
  // General settings: a number, a choice from a list, a press. What makes a bed, a sprinkler or an appliance usable
  // without a card made for it. On a device that has proper controls they are kept to its own page (`more`).
  number: { kind: "level", category: "other", rank: 7 },
  select: { kind: "choice", category: "other", rank: 7 },
  button: { kind: "press", category: "other", rank: 7 },
  // Things that only report. Shown only for a device that has nothing else to show (a leak sensor, a smoke alarm, a
  // thermometer): a speaker's or a thermostat's own readings stay out of the way.
  binary_sensor: { kind: "sensor", category: "other", rank: 8 },
  sensor: { kind: "sensor", category: "other", rank: 9 },
};

/**
 * A part's name without its maker and device said first: "SleepNumber Master Bed Matt Firmness" on the device
 * "Master Bed" is "Matt firmness". Left alone when that would leave nothing, or when the name does not begin that way.
 */
export function partWords(name: string, device: string, maker: string): string {
  const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const words = name.trim().split(/\s+/);
  let i = 0;
  for (const lead of [maker, device]) {
    if (!lead) continue;
    // As many of the next words as spell the maker (or the device) when run together.
    for (let n = 1; n <= 5 && i + n < words.length; n++) if (flat(words.slice(i, i + n).join("")) === flat(lead)) { i += n; break; }
  }
  if (!i || i >= words.length) return name;
  const rest = words.slice(i).join(" ");
  return rest[0].toUpperCase() + rest.slice(1);
}
/** The general settings: a number, a choice, a press. */
const GENERAL = new Set<string>(["level", "choice", "press"]);
/** How many of them make up the card of a device that has nothing else. */
const CARD_SETTINGS = 6;
/** What a sensor senses, from Home Assistant's device class. A sensor of any other class is not shown. */
const SENSE: Record<string, Record<string, SenseKind>> = {
  binary_sensor: { door: "door", opening: "door", window: "window", garage_door: "garage", motion: "motion", occupancy: "presence", presence: "presence", moisture: "leak", smoke: "smoke", carbon_monoxide: "co", gas: "gas" },
  sensor: { temperature: "temperature", humidity: "humidity", carbon_dioxide: "air", pm25: "air", pm10: "air", aqi: "air", volatile_organic_compounds: "air", volatile_organic_compounds_parts: "air", power: "power", energy: "energy", battery: "battery", enum: "state" },
};
/** Which sense goes on which page, and which comes first when a device reports several. */
const SENSE_PAGE: Record<SenseKind, Category> = { door: "security", window: "security", garage: "security", motion: "security", presence: "security", leak: "security", smoke: "security", co: "security", gas: "security", temperature: "climate", humidity: "climate", air: "climate", power: "other", energy: "other", battery: "other", state: "other", other: "other" };
const SENSE_ORDER: SenseKind[] = ["smoke", "co", "gas", "leak", "door", "window", "garage", "motion", "presence", "state", "temperature", "humidity", "air", "power", "energy", "battery", "other"];
/** Devices that are not part of the home: Home Assistant itself, phones, the internet connection. Their readings are never offered. */
const NOT_A_THING = new Set(["sun", "backup", "go2rtc", "hassio", "matter", "thread", "otbr", "homeassistant", "raspberry_pi", "rpi_power", "homeassistant_green", "homeassistant_hardware", "mobile_app", "systemmonitor", "speedtestdotnet", "fastdotcom", "uptime", "met", "upnp", "ipp", "brother", "synology_dsm", "fritz", "local_todo", "shopping_list", "radio_browser", "google_translate", "cloud", "analytics", "music_assistant"]);
/** A sensor's sense, or nothing when it is not one the app shows. An "enum" reading counts only when it says what a machine is doing. */
function senseOf(domain: string, e: any): SenseKind | undefined {
  const cls = String(e.device_class ?? e.original_device_class ?? "");
  const k = SENSE[domain]?.[cls];
  if (k === "state" && !/state|status|cycle|phase|program|operation|activity/i.test(`${e.original_name ?? ""} ${e.unique_id ?? ""}`)) return undefined;
  return k;
}

/** For a discovery that has no entities yet: what kind of thing its integration brings. */
const BY_INTEGRATION: Record<string, Category> = {
  hue: "lights", wled: "lights", lifx: "lights", tplink: "lights", govee_light_local: "lights", nanoleaf: "lights", yeelight: "lights", lutron_caseta: "lights",
  sonos: "media", apple_tv: "media", cast: "media", webostv: "media", samsungtv: "media", roku: "media", androidtv_remote: "media", heos: "media", denonavr: "media", bluesound: "media", yamaha_musiccast: "media",
  ring: "security", unifiprotect: "security", onvif: "security", reolink: "security", august: "security", yale: "security", schlage: "security", axis: "security", doorbird: "security", alarmdotcom: "security", totalconnect: "security", abode: "security",
  nest: "climate", ecobee: "climate", homekit_controller: "other", tado: "climate", sensibo: "climate",
  econet: "climate", aosmith: "climate", vesync: "climate", mitsubishi_comfort: "climate", midea: "climate", daikin: "climate", nexia: "climate", fujitsu_fglair: "climate", venstar: "climate", airthings: "climate",
  cync: "lights", control4: "lights", harmony: "media", tailwind: "security", elkm1: "security",
};

/** Integrations whose setup asks for an account or a pairing code. Placeholder list; the real flows come later. */
const LOGIN = new Set(["apple_tv", "nest", "ring", "ecobee", "august", "yale", "schlage", "unifiprotect", "reolink", "onvif", "tado", "sensibo", "samsungtv", "webostv", "androidtv_remote", "homekit_controller", "hue", "lutron_caseta"]);

/** Found on the network but not part of running a home: printers, routers. Never offered. */
const NOT_HOME = new Set(["ipp", "brother", "upnp", "dlna_dmr", "dlna_dms", "synology_dsm", "fritz", "thread", "otbr"]);

const DISCOVERED = new Set(["zeroconf", "ssdp", "dhcp", "homekit", "bluetooth", "usb", "mqtt", "integration_discovery", "hassio"]);

/** What each maker calls the keys of its remote. Only makers listed here get a remote in the app. */
/** The inputs each TV listed when it was last on, by entity. */
const lastInputs = new Map<string, string[]>();
/** A TV that is idle or asleep often stops reporting its volume; the level it last reported still holds. */
const lastVolume = new Map<string, number>();
const REMOTE_WORDS: Record<string, Record<string, string>> = {
  apple_tv: { up: "up", down: "down", left: "left", right: "right", select: "select", back: "menu", home: "home", playpause: "play_pause", rewind: "skip_backward", forward: "skip_forward", volup: "volume_up", voldown: "volume_down" },
  androidtv_remote: { up: "DPAD_UP", down: "DPAD_DOWN", left: "DPAD_LEFT", right: "DPAD_RIGHT", select: "DPAD_CENTER", back: "BACK", home: "HOME", playpause: "MEDIA_PLAY_PAUSE", rewind: "MEDIA_REWIND", forward: "MEDIA_FAST_FORWARD", volup: "VOLUME_UP", voldown: "VOLUME_DOWN" },
  roku: { up: "up", down: "down", left: "left", right: "right", select: "select", back: "back", home: "home", playpause: "play", rewind: "reverse", forward: "forward", volup: "volume_up", voldown: "volume_down" },
};

interface Snapshot {
  devices: Device[];
  /** control id -> entity id + the device that owns it */
  controls: Map<string, { entityId: string; deviceId: string; domain: string; integration: string; /** A general setting the hub keeps off the card. */ more?: boolean; host?: string; /** Music Assistant's entity for this same speaker, when it reaches it. */ ma?: string; /** For a TV that wakes by its hardware address: the setup that brought it, and the address its maker reports. */ entry?: string; mac?: string; name?: string; events?: string[]; activity?: string; remote?: string; /** For a TV box that can stop answering without saying so: the setup that brought it. */ box?: string; /** For an alarm: its sensors (each a device of its own, from the same sign-in), with their bypass and trouble flags. */ zones?: Zone[]; /** For a sensor: what it senses. */ sense?: SenseKind }>;
  /** entity id -> control id, for naming the other players in a group */
  byEntity: Map<string, string>;
  /** device id -> waiting flow */
  flows: Map<string, { flowId: string; handler: string }>;
}

/** What an Echo was last asked to play, and the song it was reporting just before: see the media control below. */
const asked = new Map<string, { title: string; from: string; was: string; at: number }>();
interface Zone { name: string; main: string; bypass?: string; trouble?: string }
// A contact sensor whose name says neither door nor window comes with no kind at all: it is still an opening.
const ZONE_KIND: Record<string, AlarmZone["kind"]> = { door: "door", garage_door: "door", opening: "door", window: "window", motion: "motion", occupancy: "motion", presence: "motion", smoke: "smoke", carbon_monoxide: "smoke", gas: "smoke", moisture: "water" };

/**
 * What Vincent itself last started on each player, by entity: the item ("kind:id") and when. It stands until the
 * player stops, or (an Echo) someone asks it out loud to play something else, or Vincent starts something new there.
 */
const started = new Map<string, { key: string; at: number }>();
export function startedOn(entityId: string, kind: string, id: string): void { started.set(entityId, { key: `${kind}:${id}`, at: Date.now() }); }
function stillStarted(entityId: string, st: string, a: Record<string, any>): string {
  const r = started.get(entityId);
  if (!r) return "";
  const settled = Date.now() - r.at > 20_000; // a player passes through idle on its way to playing
  const spoke = Number(a.last_called_timestamp ?? 0) > r.at + 2000 && /^(play|shuffle|put on|start|listen)/i.test(String(a.last_called_summary ?? ""));
  if (spoke || (settled && (st === "off" || st === "idle"))) { started.delete(entityId); return ""; }
  return r.key;
}
/**
 * A Control4 room says only "on" and its source, never playing or paused: music paused or ended there looks the same as
 * music playing. The song's name is the tell: while music plays it changes every few minutes. A room that names a song
 * and has reported nothing new for 20 minutes is on, and silent.
 */
function c4Stopped(s: HaState, a: Record<string, any>): boolean {
  if (!String(a.media_title ?? "").trim()) return false; // a source that names no song: nothing to go by
  const last = Date.parse(s.last_updated ?? s.last_changed);
  return Number.isFinite(last) && Date.now() - last > 20 * 60_000;
}
export function askedToPlay(entityId: string, title: string, from: string, was: string): void { asked.set(entityId, { title, from, was, at: Date.now() }); }

export class Devices {
  private snap?: Snapshot;
  private at = 0;
  private ha: HA;

  constructor(ha: HA) { this.ha = ha; }

  /** A registry changed: rebuild on the next read. */
  invalidate(): void { this.at = 0; }

  async all(): Promise<Device[]> { return (await this.snapshot()).devices; }

  private async snapshot(): Promise<Snapshot> {
    // The structure is cached briefly; live values are filled in fresh on every read.
    if (!this.snap || Date.now() - this.at > 5000) { this.snap = await this.build(); this.at = Date.now(); }
    for (const d of this.snap.devices) {
      // Vincent's own choices are read fresh every time: they change without Home Assistant knowing.
      const entryIds = this.entriesOf.get(d.id) ?? [];
      d.status = store.status(d.id, entryIds);
      d.rooms = store.roomsOf(d.id, entryIds);
      d.name = store.nameOf(d.id) || d.makerName;
      d.controls = d.controls.map((c) => {
        const ref = this.snap!.controls.get(c.id)!;
        // A control named after its device follows the household's name for that device.
        const own = ref.name ?? (ref.name = partWords(c.name, d.makerName, d.maker));
        const now = project(c.id, own === d.makerName ? d.name : own, ref.domain, this.ha.states.get(ref.entityId), ref.integration, this.snap!.byEntity, !!ref.remote, ref.zones, (e) => this.ha.states.get(e), ref.sense);
        if (now.kind === "camera") now.event = this.lastEvent(ref);
        // Whether a general setting sits on the card: the household's own choice when they made one, else the hub's.
        if (GENERAL.has(now.kind) && (store.onCard(c.id) ?? !ref.more) === false) now.more = true;
        return now;
      });
    }
    return this.snap;
  }

  /** camera entity -> the last motion or ring seen while this service has been running */
  private seen = new Map<string, { at: string; kind: "motion" | "ding" }>();

  /** device id -> the Home Assistant integrations that brought it */
  private entriesOf = new Map<string, string[]>();

  private async build(): Promise<Snapshot> {
    const ha = this.ha;
    const [devs, ents, entries, flows, areas] = await Promise.all([
      ha.call({ type: "config/device_registry/list" }),
      ha.call({ type: "config/entity_registry/list" }),
      ha.call({ type: "config_entries/get" }),
      ha.call({ type: "config_entries/flow/progress" }),
      ha.call({ type: "config/area_registry/list" }),
    ]);
    const entryDomain = new Map<string, string>(entries.map((e: any) => [e.entry_id, e.domain]));
    const areaName = new Map<string, string>(areas.map((a: any) => [a.area_id, a.name]));
    const snap: Snapshot = { devices: [], controls: new Map(), byEntity: new Map(), flows: new Map() };
    // Alexa lists every speaker on the Amazon account, Sonos speakers among them. Those are better added through Sonos itself
    // (favourites, grouping, the whole catalogue), and adding both would put the same speaker in the home twice.
    const twinOf = (integration: string, model: string, name: string) => (integration === "alexa_media" && /sonos/i.test(`${model} ${name}`) ? "Sonos" : undefined);
    this.entriesOf.clear();

    // Music Assistant gives every speaker it reaches a second device of its own. When Vincent already knows that speaker
    // (the same Sonos speaker id, or the same network address for AirPlay), the copy is folded into it: shown once,
    // and the copy is how music services reach it. A speaker only Music Assistant reaches is a device of its own.
    const maTwin = new Map<string, string>(); // the speaker's entity -> Music Assistant's entity for it
    const maFolded = new Set<string>();
    const maEntries = new Set(entries.filter((e: any) => e.domain === MUSIC).map((e: any) => e.entry_id));
    const players = (devId: string) => ents.filter((e: any) => e.device_id === devId && !e.disabled_by && String(e.entity_id).startsWith("media_player."));
    for (const d of devs) {
      if (!(d.config_entries as string[]).some((id) => maEntries.has(id))) continue;
      const pid = String(((d.identifiers ?? []) as [string, string][]).find((i) => i[0] === MUSIC)?.[1] ?? "");
      const mine = players(d.id).find((e: any) => e.platform === MUSIC);
      if (!pid || !mine) continue;
      const plain = (x: string) => x.replace(/[^0-9a-z]/gi, "").toLowerCase();
      let twin = ents.find((e: any) => e.platform !== MUSIC && !e.disabled_by && String(e.entity_id).startsWith("media_player.") && plain(String(e.unique_id)) === plain(pid));
      const mac = /^ap([0-9a-f]{12})$/i.exec(pid)?.[1]?.toLowerCase();
      if (!twin && mac) {
        const other = devs.find((x: any) => x.id !== d.id && ((x.connections ?? []) as [string, string][]).some((c) => c[0] === "mac" && plain(c[1]) === mac));
        if (other) twin = players(other.id).find((e: any) => e.platform !== MUSIC);
      }
      if (twin) { maTwin.set(twin.entity_id, mine.entity_id); maFolded.add(d.id); }
    }

    // An alarm's own sensors (each a device of its own, from the same sign-in) are shown inside the alarm, not again on their own.
    const alarmEntries = new Set(ents.filter((e: any) => !e.disabled_by && String(e.entity_id).startsWith("alarm_control_panel.")).map((e: any) => e.config_entry_id));
    const alarmDevs = new Set(ents.filter((e: any) => e.device_id && alarmEntries.has(e.config_entry_id) && !String(e.entity_id).startsWith("alarm_control_panel.")).map((e: any) => e.device_id));
    for (const e of ents) if (alarmEntries.has(e.config_entry_id) && String(e.entity_id).startsWith("alarm_control_panel.")) alarmDevs.delete(e.device_id);

    for (const d of devs) {
      if (d.entry_type === "service" || d.disabled_by || maFolded.has(d.id)) continue;
      const integration = (d.config_entries as string[]).map((id) => entryDomain.get(id)).find(Boolean) ?? "";
      const mine = ents.filter((e: any) => e.device_id === d.id && !e.disabled_by && !e.hidden_by && !e.entity_category);
      const controls: Control[] = [];
      let best: { category: Category; rank: number } | undefined;
      const senses = new Map<string, SenseKind>(); // control id -> what it senses, for the sensors among them
      for (const e of mine) {
        const domain = String(e.entity_id).split(".")[0];
        const k0 = KIND[domain];
        if (!k0) continue;
        const sense = k0.kind === "sensor" ? senseOf(domain, e) : undefined;
        if (k0.kind === "sensor" && (!sense || NOT_A_THING.has(integration) || alarmDevs.has(d.id))) continue;
        if (GENERAL.has(k0.kind) && (NOT_A_THING.has(integration) || /^(restart|update|identify)$/.test(String(e.device_class ?? e.original_device_class ?? "")))) continue;
        const k = sense ? { ...k0, category: SENSE_PAGE[sense] } : k0;
        if (sense) senses.set(e.id, sense);
        if (!best || k.rank < best.rank) best = k;
        const name = e.name || e.original_name || d.name_by_user || d.name || "";
        // The device's own address (a Sonos speaker answers there), never pinned: Home Assistant keeps it current.
        const host = typeof d.configuration_url === "string" ? /\/\/([^:/]+)/.exec(d.configuration_url)?.[1] : undefined;
        // A camera's "someone rang" and "something moved" live in entities beside it.
        const beside = domain === "camera" ? ents.filter((x: any) => x.device_id === d.id && !x.disabled_by).map((x: any) => String(x.entity_id)) : [];
        // A TV box's remote is an entity of its own beside the player; its keys are sent there.
        const remote = domain === "media_player" && REMOTE_WORDS[integration] ? ents.find((x: any) => x.device_id === d.id && !x.disabled_by && String(x.entity_id).startsWith("remote."))?.entity_id as string | undefined : undefined;
        const wakes = domain === "media_player" && integration === "webostv";
        // An alarm's sensors are devices of their own from the same sign-in: each one's state, and its "bypassed" and "malfunction" beside it.
        const zones = domain === "alarm_control_panel" ? (() => {
          const from = new Set(d.config_entries as string[]);
          const bin = ents.filter((x: any) => !x.disabled_by && x.device_id && x.device_id !== d.id && from.has(x.config_entry_id) && String(x.entity_id).startsWith("binary_sensor."));
          const by = new Map<string, any[]>();
          for (const x of bin) by.set(x.device_id, [...(by.get(x.device_id) ?? []), x]);
          const out: Zone[] = [];
          for (const [dev, list] of by) {
            const main = list.find((x) => !x.entity_category);
            if (!main) continue;
            const bypass = list.find((x) => x !== main && (/bypass/i.test(String(x.unique_id)) || /^bypassed$/i.test(String(x.original_name ?? ""))));
            const trouble = list.find((x) => x !== main && (/malfunction/i.test(String(x.unique_id)) || x.original_device_class === "problem"));
            const sd = devs.find((x: any) => x.id === dev);
            out.push({ name: String(sd?.name_by_user || sd?.name || main.name || main.original_name || "Sensor"), main: main.entity_id, ...(bypass ? { bypass: bypass.entity_id } : {}), ...(trouble ? { trouble: trouble.entity_id } : {}) });
          }
          return out.sort((a, b) => a.name.localeCompare(b.name));
        })() : undefined;
        snap.controls.set(e.id, { entityId: e.entity_id, deviceId: d.id, domain, integration, host, ...(zones?.length ? { zones } : {}), ...(remote ? { remote } : {}), ...(maTwin.has(e.entity_id) ? { ma: maTwin.get(e.entity_id) } : {}),
          ...(domain === "media_player" && integration === "apple_tv" ? { box: (d.config_entries as string[]).find((id) => entryDomain.get(id) === "apple_tv") } : {}),
          ...(wakes ? { entry: (d.config_entries as string[]).find((id) => entryDomain.get(id) === "webostv"), mac: ((d.connections ?? []) as [string, string][]).find((c) => c[0] === "mac")?.[1] } : {}),
          ...(beside.length ? { events: beside.filter((x: string) => /^event\..*_(ding|motion)$/.test(x)), activity: beside.find((x: string) => /^sensor\..*_last_activity$/.test(x)) } : {}) });
        snap.byEntity.set(e.entity_id, e.id);
        if (sense) snap.controls.get(e.id)!.sense = sense;
        controls.push(project(e.id, name, domain, undefined, integration, snap.byEntity, !!remote, undefined, undefined, sense));
      }
      // Readings only for a device that has nothing else to show; the most telling first, four at most, its battery only when it has nothing else to say.
      if (senses.size) {
        const others = controls.some((c) => c.kind !== "sensor" && !GENERAL.has(c.kind));
        const keep = others ? [] : [...senses].sort((a, b) => SENSE_ORDER.indexOf(a[1]) - SENSE_ORDER.indexOf(b[1])).filter(([, k], _i, all) => k !== "battery" || all.length === 1).slice(0, 4).map(([id]) => id);
        for (const id of senses.keys()) if (!keep.includes(id)) { const ref = snap.controls.get(id); if (ref) snap.byEntity.delete(ref.entityId); snap.controls.delete(id); }
        controls.splice(0, controls.length, ...controls.filter((c) => c.kind !== "sensor" || keep.includes(c.id)).sort((a, b) => (a.kind === "sensor" && b.kind === "sensor" ? keep.indexOf(a.id) - keep.indexOf(b.id) : 0)));
        if (!others && keep.length) best = { ...KIND.sensor, category: SENSE_PAGE[senses.get(keep[0])!] };
      }
      // General settings: on a device with proper controls they all wait on its own page; on one that has nothing else
      // (a bed, a sprinkler) the first few are its card and the rest wait on its page. The household can move any of them.
      {
        // Numbers first, then choices, then buttons ("Calibrate" is not what a bed's card opens with); ones not answering last.
        const order = (c: Control) => (c.kind === "level" ? 0 : c.kind === "choice" ? 1 : 2) + (this.ha.states.get(snap.controls.get(c.id)?.entityId ?? "")?.state === "unknown" && c.kind !== "press" ? 3 : 0);
        const general = controls.filter((c) => GENERAL.has(c.kind)).sort((a, b) => order(a) - order(b));
        const rest = controls.filter((c) => !GENERAL.has(c.kind));
        // A light or a switch beside them does not count: a bed with a lamp under it is still a bed.
        // But a light from a maker of lights (a WLED strip with its presets and playlists) is a light: its settings wait on its page.
        const proper = rest.some((c) => !["sensor", "switch", "light"].includes(c.kind)) || (BY_INTEGRATION[integration] === "lights" && rest.some((c) => c.kind === "light"));
        general.forEach((c, i) => { const ref = snap.controls.get(c.id); if (ref) ref.more = proper || i >= CARD_SETTINGS; });
        // Proper controls first, then settings, so a card never opens with a slider nobody asked for. A device that is
        // mostly settings leads with them (its lamp or switch follows), and is filed under "everything else", not lights.
        if (general.length) {
          controls.splice(0, controls.length, ...(proper ? [...rest, ...general] : [...general, ...rest]));
          if (!proper && general.length >= 2 && best) best = { ...best, category: "other" };
        }
      }
      if (!controls.length) continue; // nothing the app could do with it
      const entryIds = d.config_entries as string[];
      this.entriesOf.set(d.id, entryIds);
      // A camera added by its stream address is named after that address and made by "Generic". Its network address says who really made it.
      const own = String(d.name_by_user || d.name || "");
      const at = integration === "generic" ? /^(\d{1,3})[._](\d{1,3})[._](\d{1,3})[._](\d{1,3})$/.exec(own.trim()) : null;
      const madeBy = integration === "generic" ? (at && this.makerAt?.(at.slice(1).join("."))) || "" : "";
      const plain = integration === "generic" && (at || !own) ? `${madeBy || "Stream"} camera` : "";
      // A TV that names itself after its model number ("LG webOS TV 65UT8000AUA.BUSDLJM") is "LG TV" to a household.
      // An Alarm.com panel comes as "Partition 1": to a household it is the alarm.
      const alarm = !d.name_by_user && integration === "alarmdotcom" && /^partition\b/i.test(own) ? "Alarm" : "";
      const tv = !alarm && !d.name_by_user && /\b(webos|bravia|tizen|smart)?\s*tv\b/i.test(own) && /\d{2,}[a-z]|[a-z]\d{3,}/i.test(own) ? `${String(d.manufacturer || "").split(/[ ,]/)[0] || ""} TV`.trim() : "";
      snap.devices.push({
        id: d.id,
        name: plain || alarm || tv || d.name_by_user || d.name || d.model || "Unnamed device",
        makerName: plain || alarm || tv || d.name_by_user || d.name || d.model || "Unnamed device",
        maker: madeBy || (integration === "generic" ? "Camera" : (MAKER[integration] && String(d.manufacturer ?? "").replace(/\W/g, "").toLowerCase() === integration.replace(/_/g, "") ? MAKER[integration] : d.manufacturer || MAKER[integration] || titled(integration))),
        // Some makers report no model and say so in a word: that word is not a model.
        model: /^(unknown|n\/a|none|null)$/i.test(String(d.model ?? "").trim()) ? "" : d.model || "",
        category: best!.category,
        status: "found",
        needs: "ready",
        rooms: [],
        suggestedRoom: d.area_id ? areaName.get(d.area_id) : undefined,
        controls,
        twin: twinOf(integration, String(d.model ?? ""), String(d.name ?? "")),
      });
    }

    for (const f of flows) {
      if (!DISCOVERED.has(f.context?.source) || NOT_HOME.has(f.handler)) continue;
      const id = `found:${f.handler}:${f.context?.unique_id ?? f.flow_id}`;
      const needs: Needs = LOGIN.has(f.handler) ? "login" : "confirm";
      snap.flows.set(id, { flowId: f.flow_id, handler: f.handler });
      snap.devices.push({
        id,
        name: f.context?.title_placeholders?.name || titled(f.handler),
        makerName: f.context?.title_placeholders?.name || titled(f.handler),
        maker: MAKER[f.handler] || titled(f.handler),
        model: "",
        category: BY_INTEGRATION[f.handler] ?? "other",
        status: "found",
        needs,
        rooms: [],
        controls: [],
      });
    }

    snap.devices.sort((a, b) => a.name.localeCompare(b.name));
    return snap;
  }

  /** The household chose a device and said where it is. Ready ones are instant; waiting ones get their yes. */
  async add(id: string, rooms: string[]): Promise<AddResult> {
    const snap = await this.snapshot();
    const dev = snap.devices.find((d) => d.id === id);
    if (!dev) return { ok: false, message: "That device is no longer on the network." };
    const flow = snap.flows.get(id);
    if (!flow) { store.set(id, "added"); store.setRooms(id, rooms); return { ok: true }; }

    // Something the hub found that waits for an answer: a plain yes, or whatever its maker asks for.
    if (!this.steps) return { ok: false, message: `${dev.maker} needs a step Vincent cannot do yet.` };
    const step = await this.steps(flow.flowId, flow.handler, rooms);
    this.invalidate();
    // Set up, and it brought devices (a Sonos system is several speakers): hand them back so each can be given its room.
    if (step.kind === "done") return step.brought?.length ? { ok: true, step } : { ok: true };
    if (step.kind === "stopped") return { ok: false, message: step.text };
    return { ok: false, step };
  }

  /** Set by the hub service: who made the device at a home address, when its network address tells. */
  makerAt?: (ip: string) => string | undefined;
  /** Set by the hub service: walks a waiting discovery through its maker's questions. */
  steps?: (flowId: string, handler: string, rooms: string[]) => Promise<import("../../../packages/core/src/index.ts").Step>;

  async setRooms(id: string, rooms: string[]): Promise<void> {
    if (!(await this.snapshot()).devices.some((d) => d.id === id)) throw new Error("That device is no longer on the network.");
    store.setRooms(id, rooms);
  }

  async rename(id: string, name: string): Promise<void> {
    if (!(await this.snapshot()).devices.some((d) => d.id === id)) throw new Error("That device is no longer on the network.");
    store.setName(id, name);
  }

  async setStatus(id: string, status: "found" | "ignored"): Promise<void> {
    await this.detach(id);
    store.set(id, status);
  }

  /** The devices one maker's account brought (device ids). */
  async broughtBy(entry: string): Promise<string[]> {
    this.invalidate();
    return (await this.snapshot()).devices.filter((d) => this.entriesOf.get(d.id)?.includes(entry)).map((d) => d.id);
  }

  /** A maker's devices arrive a few at a time after its account is connected: wait until the count stops growing. */
  async settle(read: () => Promise<string[]>, longest = 14_000): Promise<string[]> {
    const until = Date.now() + longest;
    let last: string[] = [];
    for (;;) {
      const now = await read();
      if (now.length && now.length === last.length) return now;
      last = now;
      if (Date.now() > until) return last;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  async ids(): Promise<string[]> { this.invalidate(); return (await this.snapshot()).devices.map((d) => d.id); }

  /**
   * An account that was added whole ("everything it brings") is turned into one choice per device,
   * so a single device of it can be left out or moved without the rest following.
   */
  private async detach(id: string): Promise<void> {
    const whole = (this.entriesOf.get(id) ?? []).filter((e) => store.hasEntry(e));
    if (!whole.length) return;
    const snap = await this.snapshot();
    for (const d of snap.devices) {
      const entries = this.entriesOf.get(d.id) ?? [];
      if (!entries.some((e) => whole.includes(e))) continue;
      if (!store.hasOwnRooms(d.id)) store.setRooms(d.id, store.roomsOf(d.id, entries));
      if (!store.own(d.id)) store.set(d.id, "added");
    }
    for (const e of whole) store.dropEntry(e);
  }

  /** Several devices at once: each is added to its rooms, or left under "Add a device". */
  async place(items: { id: string; add: boolean; rooms: string[] }[]): Promise<void> {
    const snap = await this.snapshot();
    for (const it of items) {
      if (!snap.devices.some((d) => d.id === it.id) || snap.flows.has(it.id)) continue;
      await this.detach(it.id);
      if (it.add) { store.set(it.id, "added"); store.setRooms(it.id, it.rooms); }
      else store.set(it.id, "found");
    }
  }

  private reconnected = new Map<string, number>();

  /**
   * An Apple TV can stop answering the hub without the hub noticing: it then shows whatever it was doing
   * hours ago and refuses every command. Setting its link up afresh cures it, and takes a few seconds.
   */
  private async reconnect(box: string, entityId: string, why: string): Promise<boolean> {
    if (Date.now() - (this.reconnected.get(box) ?? 0) < 60_000) return false;
    this.reconnected.set(box, Date.now());
    this.linking.add(box);
    console.log(`[tv] ${entityId} ${why}: connecting to it afresh`);
    try {
      try { await this.ha.rest("POST", `/config/config_entries/entry/${box}/reload`); } catch (e) { console.log(`[tv] could not: ${(e as Error).message}`); return false; }
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 500));
        const st = this.ha.states.get(entityId)?.state;
        if (i > 1 && st && st !== "unavailable" && st !== "unknown") return true;
      }
      return false;
    } finally { this.linking.delete(box); }
  }
  /** TV boxes whose link is being set up afresh this moment. */
  private linking = new Set<string>();
  /** When each TV box last took a press: proof its link was alive then. */
  private pressed = new Map<string, number>();
  /**
   * Its remote was opened in the app. A link that has not carried a press for a few minutes may have gone dead without
   * saying so, and the first press would then wait while that is found out; it is set up afresh now, before the press.
   */
  async ready(id: string): Promise<void> {
    const ref = (await this.snapshot()).controls.get(id);
    if (!ref?.box) return;
    const recent = (at?: number) => Date.now() - (at ?? 0) < 3 * 60_000;
    if (recent(this.pressed.get(ref.box)) || recent(this.reconnected.get(ref.box))) return;
    const st = this.ha.states.get(ref.entityId)?.state;
    if (!st || st === "unavailable" || st === "unknown") return; // not there at all: refreshTvs looks after that
    await this.reconnect(ref.box, ref.entityId, "its remote was opened after a while");
  }

  /** Looks for TV boxes that have sat "paused" or idle for hours, which is how a lost link shows, and connects to them afresh. */
  async refreshBoxes(quietMs: number): Promise<void> {
    if (!this.snap) return;
    for (const ref of this.snap.controls.values()) {
      if (!ref.box) continue;
      const s = this.ha.states.get(ref.entityId);
      if (!s || !["paused", "idle", "playing"].includes(s.state)) continue;
      const quiet = Date.now() - Date.parse(s.last_changed);
      if (quiet < (s.state === "playing" ? 6 * 3600_000 : quietMs) || Date.now() - (this.reconnected.get(ref.box) ?? 0) < quietMs) continue;
      await this.reconnect(ref.box, ref.entityId, `has not changed in ${Math.round(quiet / 60_000)} min`).catch(() => {});
    }
  }

  /**
   * A television that is plainly on (it answers on the network) while Home Assistant has it down as unreachable: its link
   * was lost while it was off and has not come back. It is connected to afresh, at most every few minutes for each TV.
   */
  private tvReloaded = new Map<string, number>();
  private tvWalked = new Map<string, number>();
  async refreshTvs(): Promise<void> {
    if (!this.snap) return;
    for (const ref of this.snap.controls.values()) {
      if (!ref.entry || ref.domain !== "media_player") continue;
      const st = this.ha.states.get(ref.entityId)?.state;
      // Unreachable, or simply "off": Home Assistant calls a TV off when nothing answers at the address it has, which is
      // also how a TV that moved to a new address looks.
      const off = st === "off";
      // On, and Home Assistant is talking to it: the moment to note its hardware address (for waking it, and for finding it if its address changes).
      if (!off && st !== "unavailable" && st !== "unknown" && st !== undefined) { learnTv(ref.entry).catch(() => {}); continue; }
      if (Date.now() - (this.reconnected.get(ref.entry) ?? 0) < 55_000) continue;
      const tv = await tvAnswers(ref.entry).catch(() => undefined);
      if (!tv) continue;
      // Shown as off while it answers where it is expected: Home Assistant normally notices by itself; if it has not in ten minutes, connect afresh.
      if (off && tv.on) { const since = Date.parse(this.ha.states.get(ref.entityId)?.last_changed ?? ""); if (!(Date.now() - since > 10 * 60_000) || Date.now() - (this.tvReloaded.get(ref.entry) ?? 0) < 10 * 60_000) { this.reconnected.set(ref.entry, Date.now()); continue; } this.tvReloaded.set(ref.entry, Date.now()); }
      if (!tv.on) {
        this.reconnected.set(ref.entry, Date.now());
        // A TV that is off is looked for in the network's own table each time, and by knocking on every address only now and then.
        const walk = Date.now() - (this.tvWalked.get(ref.entry) ?? 0) > (off ? 30 : 10) * 60_000;
        if (walk) this.tvWalked.set(ref.entry, Date.now());
        // Nothing at the address Home Assistant has for it. The router may have given the TV a new one: it is looked for by
        // its hardware address, and if it answers somewhere else, its setup is pointed there (Home Assistant checks it is the same TV).
        const found = await tvElsewhere([ref.mac, store.tvMac(ref.entry)], tv.host, walk).catch(() => []);
        if (!found.length) { if (walk) console.log(`[tv] ${ref.entityId}: nothing answers at ${tv.host}, and no LG television answers anywhere else: it is off`); continue; }
        for (const c of found.slice(0, 3)) {
          try {
            const flow = await this.ha.rest("POST", "/config/config_entries/flow", { handler: "webostv", entry_id: ref.entry, show_advanced_options: false }) as { flow_id?: string; type?: string };
            const done = flow?.flow_id && flow.type === "form" ? await this.ha.rest("POST", `/config/config_entries/flow/${flow.flow_id}`, { host: c.ip }) as { type?: string; reason?: string; errors?: Record<string, string> } : undefined;
            const moved = done?.reason === "reconfigure_successful";
            console.log(`[tv] ${ref.entityId} was at ${tv.host}; an LG television answers at ${c.ip}: ${moved ? "its setup now points there" : `not moved (${done?.reason ?? Object.values(done?.errors ?? {}).join(", ") ?? done?.type ?? "no answer"})`}`);
            // A move that was refused leaves its question open in Home Assistant: it is closed.
            if (!moved && flow?.flow_id && done?.type === "form") await this.ha.rest("DELETE", `/config/config_entries/flow/${flow.flow_id}`).catch(() => {});
            if (moved) { if (c.mac) store.setTvMac(ref.entry, c.mac); break; }
          } catch (e) { console.log(`[tv] ${ref.entityId}: moving its setup to ${c.ip} failed: ${(e as Error).message}`); }
        }
        continue;
      }
      const back = await this.reconnect(ref.entry, ref.entityId, `answers at ${tv.host} but shows as unreachable`).catch(() => false);
      console.log(`[tv] ${ref.entityId} ${back ? "is back" : "is still unreachable after connecting afresh: it may be asking to be paired again on its screen"}`);
    }
  }

  /** Commands only reach devices the household added. */
  async control(req: ControlRequest): Promise<void> {
    // Remote presses made while a TV box's link is being set up afresh are let go (the one that found the link dead is
    // sent again when it is back). Landing seconds late, a row of them would move things nobody meant to move.
    if (req.action === "key") { const box = this.snap?.controls.get(req.id)?.box; if (box && this.linking.has(box)) throw new Error("Waking it. One moment."); }
    try { await this.act(req); } catch (e) {
      const ref = (await this.snapshot()).controls.get(req.id);
      if (!ref?.box || /unknown|not been added/.test((e as Error).message) || !(await this.reconnect(ref.box, ref.entityId, `refused a command (${(e as Error).message})`))) throw e;
      await this.act(req);
    }
    if (req.action === "key") { const box = this.snap?.controls.get(req.id)?.box; if (box) this.pressed.set(box, Date.now()); }
  }

  private async act(req: ControlRequest): Promise<void> {
    const snap = await this.snapshot();
    const ref = snap.controls.get(req.id);
    const dev = ref && snap.devices.find((d) => d.id === ref.deviceId);
    if (!ref || !dev) throw new Error("unknown control");
    if (dev.status !== "added") throw new Error("that device has not been added to Vincent");
    const { domain, entityId } = ref;
    const v = req.value;
    const call = (service: string, data = {}, dom = domain) => this.ha.service(dom, service, entityId, data);
    switch (req.action) {
      case "on":
        // An LG that is off hears only a wake-up sent to its hardware address; its usual "turn on" does nothing by itself.
        if (ref.entry !== undefined || ref.mac) { await wakeTv([ref.entry ? store.tvMac(ref.entry) : undefined, ref.mac]).catch(() => false); await call("turn_on", {}, "homeassistant").catch(() => {}); break; }
        await call("turn_on", {}, "homeassistant"); break;
      case "off": await call("turn_off", {}, "homeassistant"); break;
      case "brightness": await call("turn_on", { brightness_pct: clamp(v, 1, 100), ...tint(req) }); break;
      case "color": case "white": if (domain !== "light" || !Object.keys(tint(req)).length) throw new Error("unknown action"); await call("turn_on", tint(req)); break;
      case "play": await call("media_play"); break;
      case "pause": if (domain === "vacuum" || domain === "lawn_mower") await call("pause"); else await call("media_pause"); break;
      case "start": if (domain === "vacuum") await call("start"); else if (domain === "lawn_mower") await call("start_mowing"); else throw new Error("unknown action"); break;
      case "dock": if (domain === "vacuum") await call("return_to_base"); else if (domain === "lawn_mower") await call("dock"); else throw new Error("unknown action"); break;
      case "speed": if (domain !== "fan") throw new Error("unknown action"); if (clamp(v, 0, 100) === 0) await call("turn_off"); else await call("set_percentage", { percentage: clamp(v, 1, 100) }); break;
      case "humidity": if (domain !== "humidifier") throw new Error("unknown action"); await call("set_humidity", { humidity: clamp(v, 0, 100) }); break;
      case "next": await call("media_next_track"); break;
      case "previous": await call("media_previous_track"); break;
      case "volume": {
        // Asked for a level it cannot be set to (a scene, the host): it is stepped that way instead, a step for every five points.
        const at = this.ha.states.get(entityId)?.attributes ?? {};
        if (!stepsOnly(at)) { await call("volume_set", { volume_level: clamp(v, 0, 100) / 100 }); break; }
        const from = typeof at.volume_level === "number" ? Math.round(at.volume_level * 100) : 50, to = clamp(v, 0, 100);
        for (let i = Math.min(8, Math.ceil(Math.abs(to - from) / 5)); i > 0; i--) await call(to > from ? "volume_up" : "volume_down");
        break;
      }
      case "louder": await call("volume_up"); break;
      case "quieter": await call("volume_down"); break;
      // Sound off, or back on: the other of what it is now, unless told which.
      case "mute": await call("volume_mute", { is_volume_muted: req.value === undefined ? !this.ha.states.get(entityId)?.attributes?.is_volume_muted : req.value > 0 }); break;
      case "target": await call("set_temperature", { temperature: v }); break;
      case "low": case "high": {
        // A thermostat keeping a range wants both ends each time; the other end is what it has now.
        const now = this.ha.states.get(entityId)?.attributes ?? {};
        const low = req.action === "low" ? v : now.target_temp_low, high = req.action === "high" ? v : now.target_temp_high;
        if (typeof low !== "number" || typeof high !== "number") throw new Error("That thermostat is not keeping a range right now.");
        await call("set_temperature", { target_temp_low: Math.min(low, high - 1), target_temp_high: Math.max(high, low + 1) });
        break;
      }
      case "mode": {
        if (domain === "water_heater") {
          const list = (this.ha.states.get(entityId)?.attributes?.operation_list as string[] | undefined) ?? [];
          if (!req.mode || !list.includes(req.mode)) throw new Error("That water heater does not have that setting.");
          await call("set_operation_mode", { operation_mode: req.mode });
          break;
        }
        const theirs = Object.entries(MODE_OURS).find(([, ours]) => ours === req.mode)?.[0];
        const has = (this.ha.states.get(entityId)?.attributes?.hvac_modes as string[] | undefined) ?? [];
        if (domain !== "climate" || !theirs || !has.includes(theirs)) throw new Error("That thermostat does not have that mode.");
        await call("set_hvac_mode", { hvac_mode: theirs });
        break;
      }
      case "lock": case "unlock": {
        // Written down, with how long each part took: when a lock is slow, this says whether the wait was ours, Home Assistant's or the lock's.
        const asked = Date.now(), was = this.ha.states.get(entityId)?.state ?? "?";
        try { await call(req.action); } catch (e) { console.log(`[lock] ${req.action} ${entityId}: Home Assistant refused after ${((Date.now() - asked) / 1000).toFixed(1)} s: ${(e as Error).message}`); throw e; }
        console.log(`[lock] ${req.action} ${entityId} (was ${was}): Home Assistant took ${((Date.now() - asked) / 1000).toFixed(1)} s to pass it on`);
        let told = false;
        const look = (ms: number) => () => {
          const now = this.ha.states.get(entityId)?.state ?? "?";
          if (!told && now !== was) { told = true; console.log(`[lock] ${entityId} now ${now}, ${((Date.now() - asked) / 1000).toFixed(0)} s after asking`); }
          if (!told && ms === 100000) console.log(`[lock] ${entityId} still ${now} ${((Date.now() - asked) / 1000).toFixed(0)} s after asking: the lock never said it moved`);
          if (!told) this.ha.service("homeassistant", "update_entity", entityId).catch(() => {});
        };
        // Many locks answer through their maker's service and are only read every half minute: and the lock itself can take up to a minute to act. Asked again every few seconds for a while, the app sees it move soon after it does.
        for (const ms of [2000, 4000, 7000, 11000, 16000, 25000, 35000, 45000, 55000, 70000, 85000, 100000]) setTimeout(look(ms), ms);
        break;
      }
      case "arm": case "disarm": {
        if (domain !== "alarm_control_panel") throw new Error("unknown action");
        const a = this.ha.states.get(entityId)?.attributes ?? {};
        const code = typeof req.code === "string" && /^[0-9A-Za-z]{1,12}$/.test(req.code) ? { code: req.code } : {};
        if (a.code_format && !code.code && (req.action === "disarm" || a.code_arm_required)) throw new Error("The alarm asks for its code.");
        const svc = req.action === "disarm" ? "alarm_disarm" : ({ home: "alarm_arm_home", away: "alarm_arm_away", night: "alarm_arm_night" } as Record<string, string>)[String(req.mode ?? "")];
        if (!svc) throw new Error("The alarm does not have that setting.");
        // Written down with the mode, never the code. Its maker's service can take a while to say it changed: asked again for a minute.
        console.log(`[alarm] ${req.action}${req.mode ? ` ${req.mode}` : ""} ${entityId} (was ${this.ha.states.get(entityId)?.state ?? "?"})`);
        await call(svc, code);
        for (const ms of [3000, 8000, 15000, 30000, 60000]) setTimeout(() => this.ha.service("homeassistant", "update_entity", entityId).catch(() => {}), ms);
        break;
      }
      case "bypass": case "unbypass": {
        // Alarm.com only (its community part): the panel sets without watching this sensor, or watches it again.
        const z = ref.zones?.find((x) => x.main === req.zone);
        if (domain !== "alarm_control_panel" || !z?.bypass || ref.integration !== "alarmdotcom") throw new Error("This sensor cannot be bypassed from here.");
        if (this.ha.states.get(entityId)?.state !== "disarmed") throw new Error("Turn the alarm off first, then choose which sensors it skips.");
        const resource = this.ha.states.get(z.bypass)?.attributes?.resource_id ?? this.ha.states.get(z.main)?.attributes?.resource_id;
        if (!resource) throw new Error("Alarm.com did not say how to reach this sensor. Try again in a minute.");
        console.log(`[alarm] ${req.action} ${z.main} on ${entityId}`);
        await this.ha.call({ type: "call_service", domain: "alarmdotcom", service: req.action === "bypass" ? "bypass_sensor" : "unbypass_sensor", service_data: { resource_id: String(resource) } }).catch((e: Error) => {
          throw new Error(/does not support bypass/i.test(e.message) ? "The alarm panel does not allow bypassing this sensor." : `Alarm.com did not take it: ${e.message}`);
        });
        for (const ms of [2000, 5000, 10000, 20000, 40000]) setTimeout(() => { this.ha.service("homeassistant", "update_entity", z.bypass!).catch(() => {}); }, ms);
        break;
      }
      case "key": {
        const word = REMOTE_WORDS[ref.integration]?.[String(req.key ?? "")];
        if (!ref.remote || !word) throw new Error("unknown action");
        // A TV box that has dozed drops the first press while it reconnects (and answers with nothing a person can read).
        // Asked once more a moment later it nearly always takes it.
        // No pause after the press (the maker's own remote adds 0.4s to each): a swipe sends several in a row.
        // A box whose link has gone dead can hang for many seconds before saying so: a press that has not landed in 2.5 seconds
        // is given up on, so the link is set up afresh at once (see control) instead of after a long silence.
        const press = () => Promise.race([
          this.ha.service("remote", "send_command", ref.remote!, { command: word, delay_secs: 0 }),
          new Promise((_, fail) => setTimeout(() => fail(new Error("no answer")), 2500)),
        ]);
        // A TV or box that is off: switched on first, so the press lands on something that is listening.
        if (ref.domain === "media_player") await this.powerOn(req.id, 20_000).catch(() => {});
        try { await press(); } catch (e) {
          if ((e as Error).message === "no answer") throw new Error("It did not take that press. Give it a moment to wake, then try again.");
          await new Promise((r) => setTimeout(r, 1200));
          try { await press(); } catch { throw new Error("It did not take that press. Give it a moment to wake, then try again."); }
        }
        break;
      }
      case "set": {
        if (domain !== "number" || typeof v !== "number" || !Number.isFinite(v)) throw new Error("That setting does not take a number.");
        const a = this.ha.states.get(entityId)?.attributes ?? {}, lo = Number(a.min ?? v), hi = Number(a.max ?? v);
        await call("set_value", { value: Math.min(hi, Math.max(lo, v)) }); break;
      }
      case "choose": {
        const options: string[] = (this.ha.states.get(entityId)?.attributes?.options ?? []).map(String);
        if (domain !== "select" || !req.option || !options.includes(req.option)) throw new Error("That is not one of its choices.");
        await call("select_option", { option: req.option }); break;
      }
      case "press": if (domain !== "button") throw new Error("That is not something to press."); await call("press"); break;
      case "open": await call(domain === "valve" ? "open_valve" : "open_cover"); break;
      case "close": await call(domain === "valve" ? "close_valve" : "close_cover"); break;
      default: throw new Error("unknown action");
    }
  }

  /** A media player the household added: what the hub needs to browse it and play on it. */
  /**
   * Makes sure a TV or TV box is on and answering before it is asked for an input or an app:
   * switches it on if it is off, and waits (a TV takes a while to start). Throws if it never comes on.
   */
  async powerOn(controlId: string, waitMs = 30_000): Promise<void> {
    const snap = await this.snapshot();
    const ref = snap.controls.get(controlId);
    if (!ref || ref.domain !== "media_player") return;
    const isOff = () => { const st = this.ha.states.get(ref.entityId)?.state; return st === undefined || st === "off" || st === "standby" || st === "unavailable" || st === "unknown"; };
    if (!isOff()) return;
    await this.control({ id: controlId, action: "on" }).catch(() => {});
    const until = Date.now() + waitMs;
    while (isOff() && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
    if (isOff()) throw new Error("it did not switch on");
    // On, but still starting: an input asked for in the first moments is often ignored.
    await new Promise((r) => setTimeout(r, 2500));
  }

  async player(controlId: string): Promise<{ entityId: string; integration: string; host?: string; ma?: string }> {
    const snap = await this.snapshot();
    const ref = snap.controls.get(controlId);
    const dev = ref && snap.devices.find((d) => d.id === ref.deviceId);
    if (!ref || !dev || ref.domain !== "media_player") throw new Error("unknown player");
    if (dev.status !== "added") throw new Error("that device has not been added to Vincent");
    return ref;
  }

  async camera(controlId: string): Promise<{ entityId: string; integration: string }> {
    const snap = await this.snapshot();
    const ref = snap.controls.get(controlId);
    const dev = ref && snap.devices.find((d) => d.id === ref.deviceId);
    if (!ref || !dev || ref.domain !== "camera") throw new Error("unknown camera");
    if (dev.status !== "added") throw new Error("that device has not been added to Vincent");
    return ref;
  }
  /** Every added camera: control id and entity. */
  async cameras(): Promise<[string, string][]> {
    const snap = await this.snapshot();
    const added = new Set(snap.devices.filter((d) => d.status === "added").map((d) => d.id));
    return [...snap.controls].filter(([, r]) => r.domain === "camera" && added.has(r.deviceId)).map(([id, r]) => [id, r.entityId]);
  }

  /**
   * The last time a camera saw motion or its button was pressed. Two sources, the later wins:
   * the maker's instant event, and a slower polled "last activity" that keeps up when the instant one stalls.
   */
  private lastEvent(ref: { entityId: string; events?: string[]; activity?: string }): { at: string; kind: "motion" | "ding" } | undefined {
    // Remembered, because the polled source forgets: watching live replaces "motion" there with "on demand".
    let best = this.seen.get(ref.entityId);
    const take = (at: unknown, kind: unknown) => {
      if (typeof at !== "string" || (kind !== "motion" && kind !== "ding") || isNaN(Date.parse(at))) return;
      if (!best || Date.parse(at) > Date.parse(best.at)) best = { at, kind };
    };
    for (const e of ref.events ?? []) take(this.ha.states.get(e)?.state, e.endsWith("_ding") ? "ding" : "motion");
    const a = ref.activity && this.ha.states.get(ref.activity);
    if (a) take(a.state, a.attributes?.category);
    if (best) this.seen.set(ref.entityId, best);
    return best;
  }

  /** The network address of the device behind an entity, or of any device of one make. */
  async hostOf(entityId: string): Promise<string | undefined> {
    for (const ref of (await this.snapshot()).controls.values()) if (ref.entityId === entityId) return ref.host;
    return undefined;
  }
  /** The entities of every added player that one maker's driver brought. */
  async playersOf(integration: string): Promise<string[]> {
    const snap = await this.snapshot();
    return [...snap.controls.values()].filter((r) => r.integration === integration && r.domain === "media_player" && snap.devices.find((d) => d.id === r.deviceId)?.status === "added").map((r) => r.entityId);
  }

  async anyHost(integration: string): Promise<string | undefined> {
    for (const ref of (await this.snapshot()).controls.values()) if (ref.integration === integration && ref.host) return ref.host;
    return undefined;
  }

  /** Does this entity belong to a device the app shows? Decides whether a change is worth a push. */
  shown(entityId: string): boolean {
    if (!this.snap) return false;
    for (const ref of this.snap.controls.values()) if (ref.entityId === entityId || ref.activity === entityId || ref.events?.includes(entityId) || ref.zones?.some((z) => z.main === entityId || z.bypass === entityId || z.trouble === entityId)) return true;
    return false;
  }
}

function project(id: string, name: string, domain: string, s: HaState | undefined, integration: string, byEntity: Map<string, string>, remote = false, zoneRefs?: Zone[], get?: (entityId: string) => HaState | undefined, sense?: SenseKind): Control {
  const a = s?.attributes ?? {};
  const base = { id, name, available: !!s && s.state !== "unavailable" && s.state !== "unknown", changed: s?.last_changed };
  switch (KIND[domain].kind) {
    case "light": {
      const modes: string[] = a.supported_color_modes ?? [];
      const isOn = s?.state === "on";
      const colors = modes.some((m) => ["hs", "rgb", "rgbw", "rgbww", "xy"].includes(m));
      const lo = Number(a.min_color_temp_kelvin), hi = Number(a.max_color_temp_kelvin);
      const whites = modes.includes("color_temp") && lo > 0 && hi > lo ? ([lo, hi] as [number, number]) : undefined;
      const rgb = Array.isArray(a.rgb_color) ? (a.rgb_color[0] << 16) | (a.rgb_color[1] << 8) | a.rgb_color[2] : undefined;
      // A light showing a white reports that white; one showing a colour reports the colour.
      const white = isOn && a.color_mode === "color_temp" && a.color_temp_kelvin ? Number(a.color_temp_kelvin) : undefined;
      return {
        ...base, kind: "light", on: isOn, dimmable: modes.some((m) => m !== "onoff"), brightness: a.brightness ? Math.round((a.brightness / 255) * 100) : 0,
        ...(colors ? { colors } : {}), ...(whites ? { whites } : {}), ...(white ? { kelvin: white } : isOn && colors && rgb !== undefined ? { rgb } : {}),
      };
    }
    case "media": {
      // "Playing", by a song that should have ended minutes ago with nothing said since: the player stopped and never said so (an Echo does this). It is not playing.
      const st = s?.state === "playing" ? (playedOut(a, Date.now()) ? "idle" : "playing") : s?.state === "paused" ? "paused" : s?.state === "off" ? "off" : "idle";
      const sonos = integration === "sonos";
      // A Sonos lists its favourites as inputs too; those are shown as favourites, so only the real inputs stay here.
      let inputs = (Array.isArray(a.source_list) ? (a.source_list as string[]) : []).filter((x) => !sonos || /^(tv|line-in)$/i.test(x));
      // A TV that is off often stops listing its inputs; what it listed while on still holds.
      if (s && !sonos) { if (inputs.length) lastInputs.set(s.entity_id, inputs); else inputs = lastInputs.get(s.entity_id) ?? []; }
      // An Echo asked for something new sometimes keeps reporting the song it played before. Until its report changes,
      // what was asked for is shown, rather than a song that is no longer playing.
      const ask = s ? asked.get(s.entity_id) : undefined;
      const stale = !!ask && st === "playing" && Date.now() - ask.at < 30 * 60_000 && String(a.media_title ?? "") === ask.was;
      if (ask && !stale && (Date.now() - ask.at > 15_000 || String(a.media_title ?? "") !== ask.was)) asked.delete(s!.entity_id);
      return {
        ...base, kind: "media", state: st, started: s ? stillStarted(s.entity_id, st, a) : "", ...(s?.state === "on" ? { powered: true } : {}), ...(s?.state === "on" && integration === "control4" && typeof a.source === "string" && a.source && !c4Stopped(s, a) ? { sounding: true } : {}), title: said(a.media_title), artist: said(a.media_artist), album: said(a.media_album_name),
        // A TV playing through a soundbar or receiver cannot be set to a level, only stepped up and down: the level it reports is not the one heard.
        ...(stepsOnly(a) ? { volumeSteps: true } : { volume: (() => {
          if (typeof a.volume_level === "number") { const v = Math.round(a.volume_level * 100); if (s) lastVolume.set(s.entity_id, v); return v; }
          // Still settable (HA's volume-set feature) while it is not saying its level: keep the slider, at the level last heard.
          // Never guessed: a box that has never said its level (an Apple TV) shows the TV it plays through instead.
          return s ? lastVolume.get(s.entity_id) : undefined;
        })() }),
        art: a.entity_picture ? `/api/art/${id}?v=${hash(String(a.entity_picture))}` : undefined,
        source: typeof a.source === "string" ? a.source : undefined, inputs, library: sonos ? "sonos" : "none",
        group: (Array.isArray(a.group_members) && a.group_members.length ? (a.group_members as string[]).map((e) => byEntity.get(e)).filter((x): x is string => !!x) : [id]),
        // Any speaker Home Assistant says can join others (Sonos, Denon/Marantz HEOS, WiiM and other LinkPlay, Bluesound, MusicCast):
        // it plays together with speakers of its own kind.
        ...(sonos || canGroup(a) ? { groups: true, groupKind: integration } : { groups: false }),
        ...((Number(a.supported_features ?? 0) & 8) === 8 ? { mutes: true, muted: !!a.is_volume_muted } : {}),
        ...(remote ? { remote: true } : {}), ...(typeof a.app_name === "string" && a.app_name ? { app: a.app_name } : {}),
        ...(stale ? { title: ask!.title, artist: ask!.from, album: undefined, art: undefined } : {}),
      };
    }
    case "climate": {
      const modes = (Array.isArray(a.hvac_modes) ? (a.hvac_modes as string[]) : []).map((m) => MODE_OURS[m]).filter(Boolean);
      const num = (v: unknown) => (typeof v === "number" ? v : undefined);
      const doing = ({ heating: "heating", preheating: "heating", cooling: "cooling", fan: "fan", idle: "idle", drying: "drying" } as Record<string, string>)[String(a.hvac_action ?? "")];
      return {
        ...base, kind: "climate", current: num(a.current_temperature), target: num(a.temperature), low: num(a.target_temp_low), high: num(a.target_temp_high),
        mode: MODE_OURS[s?.state ?? ""] ?? "off", modes: CLIMATE_MODES.map((m) => m.id).filter((m) => modes.includes(m)), ...(doing ? { doing } : {}),
      };
    }
    case "lock": return { ...base, kind: "lock", locked: s?.state === "locked", ...(s?.state === "jammed" ? { jammed: true } : {}) };
    case "alarm": {
      // Home Assistant's features: 1 = Stay (armed home), 2 = Away, 4 = Night. A vacation or bypass setting reads as Away / Stay.
      const f = Number(a.supported_features ?? 0);
      const modes = ([[1, "home"], [2, "away"], [4, "night"]] as const).filter(([b]) => (f & b) === b).map(([, m]) => m);
      const st = String(s?.state ?? "");
      const state = ({ disarmed: "off", armed_home: "home", armed_away: "away", armed_night: "night", armed_vacation: "away", armed_custom_bypass: "home", arming: "arming", disarming: "arming", pending: "pending", triggered: "triggered" } as Record<string, Extract<Control, { kind: "alarm" }>["state"]>)[st] ?? "off";
      const zones: AlarmZone[] = (zoneRefs ?? []).map((z) => {
        const m = get?.(z.main);
        return { name: z.name, id: z.main, kind: m?.attributes?.device_class ? ZONE_KIND[String(m.attributes.device_class)] ?? "other" : "door", open: m?.state === "on", ...(z.bypass && integration === "alarmdotcom" ? { canBypass: true } : {}),
          ...(z.bypass && get?.(z.bypass)?.state === "on" ? { bypassed: true } : {}), ...(z.trouble && get?.(z.trouble)?.state === "on" ? { trouble: true } : {}),
          ...(!m || m.state === "unavailable" ? { offline: true } : {}) };
      });
      const ready = !zones.some((z) => (z.kind === "door" || z.kind === "window") && z.open && !z.bypassed);
      return { ...base, kind: "alarm", state, modes: modes.length ? [...modes] : ["home", "away"], ...(a.code_format ? { needsCode: true, ...(a.code_arm_required ? { armCode: true } : {}) } : {}), ...(zones.length ? { zones, ready } : {}) };
    }
    case "cover": return { ...base, kind: "cover", open: s?.state !== "closed", door: ["garage", "door", "gate"].includes(String(a.device_class ?? "")) };
    // Feature 2 = it can stream. A sleeping battery camera says "idle", never "unavailable".
    case "camera": return { ...base, kind: "camera", still: `/api/cameras/${id}/still`, live: (Number(a.supported_features ?? 0) & 2) === 2 };
    case "sensor": {
      const k = sense ?? "other", st = String(s?.state ?? "");
      if (domain === "binary_sensor") { const on = st === "on"; return { ...base, kind: "sensor", sense: k, on, ...(on && ["leak", "smoke", "co", "gas"].includes(k) ? { alert: true } : {}) }; }
      const n = Number(st);
      if (st !== "" && Number.isFinite(n) && k !== "state") return { ...base, kind: "sensor", sense: k, value: Math.round(n * 10) / 10, ...(a.unit_of_measurement ? { unit: String(a.unit_of_measurement) } : {}) };
      return { ...base, kind: "sensor", sense: k, ...(st && !/^(unknown|unavailable)$/.test(st) ? { text: st.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) } : {}) };
    }
    case "robot": {
      const st = String(s?.state ?? "");
      const state = ({ cleaning: "working", mowing: "working", docked: "docked", returning: "returning", paused: "paused", idle: "idle", error: "error" } as Record<string, Extract<Control, { kind: "robot" }>["state"]>)[st] ?? "idle";
      return { ...base, kind: "robot", state, ...(domain === "lawn_mower" ? { mower: true } : {}), ...(typeof a.battery_level === "number" ? { battery: Math.round(a.battery_level) } : {}) };
    }
    case "valve": return { ...base, kind: "valve", open: s?.state === "open" || s?.state === "opening" };
    case "level": {
      const n = Number(s?.state), min = Number(a.min ?? 0), max = Number(a.max ?? 100), step = Number(a.step ?? 1) || 1;
      return { ...base, available: base.available && Number.isFinite(n), kind: "level", value: Number.isFinite(n) ? n : min, min, max, step, ...(a.unit_of_measurement ? { unit: String(a.unit_of_measurement) } : {}) };
    }
    case "choice": {
      const options = Array.isArray(a.options) ? a.options.map(String) : [];
      return { ...base, available: base.available && options.length > 0, kind: "choice", value: String(s?.state ?? ""), options };
    }
    // A button has no state of its own: Home Assistant only keeps when it was last pressed ("unknown" = never).
    case "press": return { ...base, available: !!s && s.state !== "unavailable", kind: "press" };
    case "water": {
      const num = (v: unknown) => (typeof v === "number" ? v : undefined);
      return { ...base, kind: "water", current: num(a.current_temperature), target: num(a.temperature), mode: String(a.operation_mode ?? s?.state ?? ""), modes: Array.isArray(a.operation_list) ? (a.operation_list as string[]) : [], min: num(a.min_temp), max: num(a.max_temp) };
    }
    case "humidity": {
      const num = (v: unknown) => (typeof v === "number" ? v : undefined);
      return { ...base, kind: "humidity", on: s?.state === "on", target: num(a.humidity), current: num(a.current_humidity), ...(a.device_class === "dehumidifier" ? { dry: true } : {}), min: num(a.min_humidity), max: num(a.max_humidity) };
    }
    default: {
      // A fan that has speeds (Home Assistant's feature 1) says how fast it is going.
      const speed = domain === "fan" && (Number(a.supported_features ?? 0) & 1) === 1 ? (s?.state === "on" ? Math.round(Number(a.percentage ?? 0)) : 0) : undefined;
      return { ...base, kind: "switch", on: s?.state === "on", ...(speed !== undefined ? { speed } : {}) };
    }
  }
}

/** Home Assistant's "can join other speakers" feature. */
export const GROUPING = 524288;
const canGroup = (a: Record<string, any>) => (Number(a.supported_features ?? 0) & GROUPING) === GROUPING;

const hash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
const clamp = (v: number | undefined, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number(v ?? lo)));
/** Makers whose Home Assistant name is not how anyone writes them. */
const MAKER: Record<string, string> = { alarmdotcom: "Alarm.com", totalconnect: "Total Connect", alexa_media: "Amazon" };
const titled = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** The colour or white a request asks a light for, in Home Assistant's words. Nothing when it asks for neither. */
function tint(req: ControlRequest): Record<string, unknown> {
  if (req.kelvin && req.kelvin >= 1500 && req.kelvin <= 9000) return { color_temp_kelvin: Math.round(req.kelvin) };
  if (typeof req.rgb === "number" && req.rgb >= 0 && req.rgb <= 0xffffff) return { rgb_color: [req.rgb >> 16, (req.rgb >> 8) & 255, req.rgb & 255] };
  return {};
}
/** What a player says of its song. Some send the word "undefined" or "None" where they have nothing to say. */
function said(v: unknown): string | undefined { const t = typeof v === "string" ? v.trim() : ""; return t && !/^(undefined|null|none)$/i.test(t) ? t : undefined; }
/** Its volume takes steps but not a level (Home Assistant's feature bits: 4 = set a level, 1024 = step). */
function stepsOnly(a: Record<string, unknown>): boolean { const f = Number(a.supported_features ?? 0); return (f & 4) === 0 && (f & 1024) === 1024; }

/**
 * Whether a player that says "playing" has plainly run out: its song has a length and a place in it, and by those it
 * ended more than three minutes ago, with no word from the player since. Something really playing would have moved on
 * to the next song and said so. A stream with no length (a radio station, a TV) never counts.
 */
export function playedOut(a: Record<string, any>, now: number): boolean {
  const length = Number(a.media_duration), at = Number(a.media_position), told = Date.parse(String(a.media_position_updated_at ?? ""));
  if (!(length > 0) || !(at >= 0) || !Number.isFinite(told)) return false;
  return now - (told + Math.max(0, length - at) * 1000) > 3 * 60_000;
}

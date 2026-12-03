/**
 * Walking the household through whatever a maker asks for when a device is added:
 * an address, a sign-in, a code shown on the TV, a button to press.
 *
 * Home Assistant already knows each maker's questions (its "config flows"). This turns one
 * question at a time into a plain form the app can show, carries the answers back, and when
 * the maker is satisfied marks what it brought as added to Vincent.
 */
import type { HA } from "./ha.ts";
import type { Devices } from "./devices.ts";
import { store } from "./store.ts";
import { brand, BRANDS, ECHO_TROUBLE } from "./brands.ts";
import type { Step, StepField } from "../../../packages/core/src/index.ts";

/** Words for the questions makers ask most, when the maker's own wording is missing. */
const LABELS: Record<string, string> = {
  port: "Port", username: "Username", email: "Email", password: "Password",
  pin: "Code", code: "Code", pairing_code: "Pairing code", api_key: "API key", token: "Token", access_token: "Token", name: "Name", device: "Device",
  device_input: "Name or address", "2fa": "Code sent to you", verify_ssl: "Check the device's certificate", mac: "Hardware address",
};
const WHY: Record<string, string> = {
  cannot_connect: "The hub could not reach it. Check the address and that it is switched on.",
  invalid_auth: "That sign-in was not accepted.",
  invalid_host: "That address does not look right.",
  timeout: "It did not answer in time.", timeout_connect: "It did not answer in time.",
  unknown: "Something unexpected went wrong. Try again.",
  already_configured: "That is already on your hub. Look for it under Add a device.",
  already_in_progress: "That is already being set up.",
  no_devices_found: "Nothing was found.",
  single_instance_allowed: "That is already on your hub. Look for it under Add a device.",
  not_supported: "That device is not supported.",
  missing_credentials: "This maker has not approved Vincent to link accounts yet. It is on our list.",
  missing_configuration: "This maker has not approved Vincent to link accounts yet. It is on our list.",
  authorize_url_timeout: "The maker's website did not answer in time. Try again in a moment.",
  oauth_error: "The maker's website refused the sign-in. Try again.", oauth_failed: "The maker's website refused the sign-in. Try again.", oauth_unauthorized: "The maker's website refused the sign-in. Try again.",
  user_rejected_authorize: "The sign-in was cancelled on the maker's website.",
};

/** These always get our word, whatever the maker calls them: nobody at home says "host". */
/** Where a maker's own wording leaves people guessing, ours: by driver, then by the field's name. */
const PLAINER: Record<string, Record<string, { label: string; help: string; required?: boolean }>> = {
  control4: {
    username: { label: "Control4 account email", help: "The email you sign in to the Control4 app with." },
    password: { label: "Control4 account password", help: "The password for that same account. It goes to Control4 once, to prove the home is yours." },
  },
  songpal: { endpoint: { label: "Address", help: "Type http:// then the device's address, then :10000/sony. For example http://192.168.1.42:10000/sony. The address is shown in the device's network settings." } },
  tuya: { user_code: { label: "User Code", help: "From the Smart Life or Tuya Smart app: Me, the gear, Account and Security. Letters and numbers, typed exactly." } },
  generic: {
    stream_source: { required: true, label: "The camera's stream address", help: "Starts with rtsp:// and is shown in the camera's own app where you switched the stream on. Type it exactly." },
    username: { label: "Stream username", help: "Shown beside the address in the camera's app. Not your account email. If the app shows one, type it here." },
    password: { label: "Stream password", help: "Shown beside the address in the camera's app. If the app shows one, type it here." },
  },
  alarmdotcom: {
    username: { label: "Alarm.com username", help: "What you sign in to the Alarm.com app (or your security company's app) with. Often an email address." },
    password: { label: "Alarm.com password", help: "Sent encrypted, straight to Alarm.com." },
    otp_method: { label: "Where to send your code", help: "Alarm.com sends a one-time code to check it is you." },
    otp: { label: "The code Alarm.com sent you", help: "Type the code from the text or email, or from your authenticator app if you chose that." },
    resend_code: { label: "Send me another code", help: "Turn this on and continue if the code has not arrived." },
  },
  alexa_devices: {
    username: { label: "Amazon email", help: "The email you sign in to Amazon with." },
    password: { label: "Amazon password", help: "Sent encrypted, straight to Amazon." },
    code: { label: "Six-digit code from your authenticator app", help: "Open your authenticator app (Google Authenticator, Microsoft Authenticator, 1Password or similar), find Amazon, and type the six digits it shows right now. Nothing is texted to you: Amazon only allows an authenticator app for this. No Amazon entry in an authenticator app yet? On amazon.com go to Account, Login and security, Two-step verification, and add an authenticator app first." },
  },
};
/** Tuya says "login error" for two different things; which one depends on the step. */
/** When the hub could not find the device by itself: what to do, and where the address is. */
const HOST_HELP: Record<string, { text: string; help: string }> = {
  webostv: { text: "No LG TV is answering on your home network. Turn the TV on, give it a few seconds, then tap Look again.", help: "On the TV open Settings, then Network, then your Wi-Fi or wired connection, and type the address shown there. It is four numbers with dots, like 192.168.1.42." },
};
/** Said under the address when looking again still found nothing, or a typed address is not the device. */
const HOST_STILL: Record<string, { none: string; wrong: string }> = {
  webostv: { none: "Still no LG TV answering. If the TV is on, open its Settings, then Network. If it does not say Connected, connect it there, then tap Look again.", wrong: "No LG TV answers at that address. Check the numbers, and that the TV is on." },
};
/** A maker's reasons in our words where the general ones mislead: by driver. */
const WHY_FOR: Record<string, Record<string, string>> = {
  alarmdotcom: {
    invalid_auth: "Alarm.com did not accept that username and password. Check them by signing in to the Alarm.com app (or your security company's app), then try again.",
    invalid_otp: "That code was not accepted. Codes run out after a few minutes: ask for another and type the newest one.",
    must_enable_2fa: "Alarm.com asks for two-step sign-in to be switched on first. Sign in at alarm.com, open your profile, then Login information, switch on two-step verification, then try again here.",
    cannot_connect: "The hub could not reach Alarm.com. Check the hub's internet connection and try again.",
  },
  savanthost: {
    cannot_connect: "The Savant host did not answer. Its Open API has to be switched on by your Savant installer; ask them, then try again.",
    avc_cannot_connect: "The Savant host answered, but not its lighting service. Ask your Savant installer to check the host, then try again.",
  },
  webostv: { cannot_connect: "The TV did not answer. Check it is on and connected to your home network (on the TV: Settings, then Network), then tap Continue.", error_pairing: "The TV did not get a yes. Tap Continue, then choose Yes on the TV with its remote." },
};
const TUYA_WHY: Record<string, string> = {
  user: "That User Code was not accepted. Look at it again in the app (Me, the gear, Account and Security) and type it exactly: capitals matter.",
  scan: "The Smart Life app has not approved it yet, or the code ran out. Scan the new code below and confirm in the app, then tap Continue.",
};
/** Where a maker's own words for a whole step leave people guessing, ours: by driver, then by the step. */
const STEPS: Record<string, Record<string, { title: string; text: string; picture?: string }>> = {
  alarmdotcom: {
    user: { title: "Sign in to Alarm.com", text: "Use the username and password from the Alarm.com app, or from your security company's app if it says \"powered by Alarm.com\"." },
    otp_select_method: { title: "Check it is you", text: "Alarm.com sends a code to check it is you. Choose where it goes." },
    otp_submit: { title: "Type the code", text: "Alarm.com has sent you a code. It shows above the keyboard when it arrives: tap it, or type it." },
    otp_app_submit: { title: "Code from your authenticator app", text: "Open the authenticator app linked to your Alarm.com account and type the code it shows now." },
  },
  webostv: { pairing: { title: "Say yes on the TV", text: "Tap Continue, then look at the TV. It asks whether Vincent may connect: choose Yes with the TV's remote. Nothing to type." } },
  tuya: {
    user: { title: "Your Tuya or Smart Life account", text: "Vincent uses the account you already have, with everything already set up in it. Open the Smart Life or Tuya Smart app on your phone and tap Me at the bottom right. Tap the settings button at the top right, then Account and Security. Your User Code is at the bottom of that page." },
    scan: { title: "Approve it in the Smart Life app", picture: "help/tuya-scan.jpg", text: "Open the Smart Life or Tuya Smart app and tap Me at the bottom right. The scan button is at the top right, next to the settings button, as circled in the picture. Point it at the code below and confirm. If the app is on this same phone, take a screenshot of this page first, then in the app's scanner choose the picture from your photos. Come back here and tap Continue." },
  },
};
/** Questions a household cannot answer and need not: left out, the maker's default stands. */
/** A maker's words for a choice, where ours are plainer. */
const OPTION_WORDS: Record<string, string> = { sms: "Text message", email: "Email", app: "Authenticator app", otp_app: "Authenticator app", authenticator: "Authenticator app", phone: "Phone call" };
const HIDDEN: Record<string, string[]> = { generic: ["still_image_url"] };
/** Technical settings a brand needs set differently from the driver's suggestion: by driver, then by the brand's name. */
const NESTED: Record<string, Record<string, Record<string, unknown>>> = { generic: { "eufy cameras": { authentication: "digest", rtsp_transport: "tcp" } } };
const OURS: Record<string, string> = { host: "Address", ip_address: "Address", address: "Address", device_input: "Name or address" };

const plain = (s: string, vars: Record<string, unknown> = {}) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? "")).replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*_`]{1,2}([^*_`]+)[*_`]{1,2}/g, "$1")
    .replace(/Home Assistant/g, "Vincent").replace(/\bSubmit\b/g, "Continue").replace(/\b[Tt]he host\b/g, "the address").replace(/\bIP address\b/g, "address").replace(/\n{2,}/g, "\n").trim();
const titled = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

interface Open { domain: string; rooms: string[]; fields: StepField[]; menu: boolean; tips?: string; name?: string; step?: string; look?: boolean; /** Our words for a search that found nothing, kept while the question keeps coming back. */ said?: Step; link?: boolean; hassUrl?: string; prepare?: boolean; nested?: Record<string, Record<string, unknown>> }

/** Not brands of things in a home: Home Assistant's own helpers, weather, calendars, messaging and the like. Never offered under "any other brand". */
const NOT_BRANDS = new Set("sun met backup cloud mobile_app google_translate radio_browser shopping_list local_todo local_calendar holiday workday moon season tod uptime version dnsip local_ip cert_expiry ping systemmonitor speedtestdotnet fastdotcom file folder_watcher command_line rest scrape sql template group derivative integration min_max statistics threshold trend utility_meter generic_thermostat generic_hygrostat switch_as_x random filter history_stats proximity mqtt otbr thread matter zha zwave_js bluetooth ibeacon private_ble_device usb zeroconf ssdp dhcp homeassistant hassio analytics go2rtc rtsp_to_webrtc ffmpeg stream wake_on_lan wyoming piper whisper openai_conversation google_generative_ai_conversation anthropic ollama conversation assist_pipeline telegram_bot slack discord twilio pushover pushbullet ntfy smtp imap caldav google todoist github jellyfin kodi emby steam_online twitch lastfm discogs waze_travel_time google_travel_time here_travel_time nmap_tracker unifi fritz fritzbox asuswrt netgear tplink_omada mikrotik pi_hole adguard nextdns tailscale glances proxmoxve synology_dsm qnap nut apcupsd octoprint prusalink ipp brother hp_ilo vlc_telnet mpd snapcast forecast_solar co2signal openweathermap accuweather nws tomorrowio pirateweather weatherkit airvisual airnow aemet ipma smhi environment_canada bom".split(" "));

/** Something a brand needs on the hub before its sign-in can start (Echo: a part fetched once). */
export interface Preparer { has(): Promise<boolean>; prepare(): void; state: string; message: string }
const AMAZONS = [["amazon.com", "United States"], ["amazon.ca", "Canada"], ["amazon.co.uk", "United Kingdom"], ["amazon.de", "Germany"], ["amazon.fr", "France"], ["amazon.it", "Italy"], ["amazon.es", "Spain"], ["amazon.com.au", "Australia"], ["amazon.co.jp", "Japan"], ["amazon.in", "India"], ["amazon.com.mx", "Mexico"], ["amazon.com.br", "Brazil"], ["amazon.nl", "Netherlands"]];
const GETTING_READY = (what: string) => `Getting your hub ready for ${what}. This happens once and takes about two minutes. Keep this open.`;

export class Flows {
  private ha: HA;
  private devices: Devices;
  private open = new Map<string, Open>();
  private words = new Map<string, Record<string, string>>();

  constructor(ha: HA, devices: Devices) { this.ha = ha; this.devices = devices; }

  /** For a maker that asks every app for its own registration: puts Vincent's on the hub. "ok" = there (or not needed), "refused" = Vincent has none for this maker yet. */
  credentials?: (driver: string) => Promise<"ok" | "none" | "refused">;
  /** Every brand Home Assistant itself knows, for "any other brand": its driver and its name. */
  async others(): Promise<{ driver: string; name: string }[]> {
    if (this.otherList && Date.now() - this.otherAt < 6 * 3600_000) return this.otherList;
    const [desc, can] = await Promise.all([this.ha.call({ type: "integration/descriptions" }).catch(() => null), this.ha.restRaw("GET", "/config/config_entries/flow_handlers").catch(() => null)]);
    const able = new Set<string>(Array.isArray(can?.body) ? can!.body : []);
    const ours = new Set(BRANDS.map((b) => b.driver).filter(Boolean) as string[]);
    const out: { driver: string; name: string }[] = [];
    const take = (domain: string, x: any) => { if (x?.name && able.has(domain) && !ours.has(domain) && !NOT_BRANDS.has(domain) && (x.config_flow ?? true) && !["helper", "system", "entity", "hardware", "virtual"].includes(String(x.integration_type ?? "hub"))) out.push({ driver: domain, name: String(x.name) }); };
    for (const [domain, x] of Object.entries((desc?.core?.integration ?? {}) as Record<string, any>)) {
      // A maker with several products lists them under its own name ("Google": Nest, Cast...).
      if (x?.integrations) for (const [d2, y] of Object.entries(x.integrations as Record<string, any>)) take(d2, y);
      else take(domain, x);
    }
    this.otherList = out.sort((a, b) => a.name.localeCompare(b.name)); this.otherAt = Date.now();
    return this.otherList;
  }
  private otherList?: { driver: string; name: string }[];
  private otherAt = 0;
  /** Starts adding a brand Vincent has not tried, by Home Assistant's own name for it. */
  async startOther(driver: string, rooms: string[] = [], host = ""): Promise<Step> {
    const it = (await this.others()).find((o) => o.driver === driver);
    if (!it) return stopped("Vincent does not know that brand.");
    const hassUrl = this.haUrl && host ? await this.haUrl(host).catch(() => undefined) : undefined;
    return this.begin(driver, rooms, undefined, it.name, hassUrl);
  }
  /** The maker's website sent the household back with its answer (a code): handed to Home Assistant, which finishes the sign-in. */
  async linked(query: string): Promise<boolean> {
    const q = new URLSearchParams(query), code = q.get("code"), state = q.get("state");
    if (!state || (!code && !q.get("error"))) return false;
    const r = await fetch(`${this.ha.url}/auth/external/callback?${q.toString()}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    return !!r?.ok;
  }
  /** By driver: what must be on the hub first. */
  preparers: Record<string, Preparer> = {};
  /** The address a phone on the home Wi-Fi can open Home Assistant's own pages at, given the address it reaches this hub by. */
  haUrl?: (host: string) => Promise<string>;
  /** By driver: the addresses on the home network where that maker's device is answering now, so the household is not asked to type one. */
  hostsFor?: (driver: string) => Promise<string[]>;
  /** Whether the device of this driver really answers at an address, so a wrong one is caught before the maker's step. */
  hostAnswers?: (driver: string, host: string) => Promise<boolean>;
  /** Sign-ins whose website visit has finished (Home Assistant says so; asking it before then would end the visit early). */
  private finished = new Set<string>();
  /** The hub saw the website visit finish (the closing page was asked for). */
  linkDone(flowId: string): void { this.finished.add(flowId); }
  private unlisten?: () => void;
  /** Subscribed afresh for each visit: a subscription does not survive Home Assistant restarting. */
  private async listen(): Promise<void> {
    try { this.unlisten?.(); } catch { /* the old line had already gone */ }
    this.unlisten = await this.ha.open({ type: "subscribe_events", event_type: "data_entry_flow_progressed" }, (e) => { const id = e?.data?.flow_id; if (id) this.finished.add(String(id)); }).catch(() => undefined);
  }

  /** The maker's own wording for its questions, in English. */
  private async wording(domain: string): Promise<Record<string, string>> {
    const hit = this.words.get(domain);
    if (hit) return hit;
    const r = await this.ha.call({ type: "frontend/get_translations", language: "en", category: "config", integration: [domain] }).catch(() => null);
    const words = (r?.resources ?? {}) as Record<string, string>;
    this.words.set(domain, words);
    return words;
  }

  /** Starts adding a brand. `rooms` are where what it brings should go. */
  async startBrand(brandId: string, rooms: string[] = [], host = ""): Promise<Step> {
    const b = brand(brandId);
    if (!b) return stopped("Vincent does not know that brand.");
    if (b.how === "none" || !b.driver) return stopped(b.tips);

    const hassUrl = this.haUrl && host ? await this.haUrl(host).catch(() => undefined) : undefined;
    const prep = this.preparers[b.driver];
    if (prep && !(await prep.has())) {
      prep.prepare();
      const id = `prepare${Math.random().toString(36).slice(2, 12)}`;
      this.open.set(id, { domain: b.driver, rooms, fields: [], menu: false, tips: b.tips, name: b.name, prepare: true, hassUrl });
      const step: Step = { kind: "wait", flow: id, title: b.name, text: GETTING_READY(b.driver === "alexa_media" ? "Echo speakers" : b.name), doing: "Installing…", fields: [] };
      this.last.set(id, step);
      return step;
    }
    return this.begin(b.driver, rooms, b.tips, b.name, hassUrl);
  }
  private async begin(driver: string, rooms: string[], tips?: string, name?: string, hassUrl?: string, searched = false): Promise<Step> {
    let r = await this.ha.restRaw("POST", "/config/config_entries/flow", { handler: driver, show_advanced_options: false });
    // The maker asks every app to register first (credentials.ts): Vincent's registration is fetched, and the sign-in starts again.
    if (r.body?.type === "abort" && /^missing_(credentials|configuration)$/.test(String(r.body.reason)) && this.credentials && (await this.credentials(driver).catch(() => "refused")) === "ok")
      r = await this.ha.restRaw("POST", "/config/config_entries/flow", { handler: driver, show_advanced_options: false });
    let step = await this.read(r.body, driver, rooms, undefined, tips, name);
    if (step.flow && hassUrl) { const o = this.open.get(step.flow); if (o) o.hassUrl = hassUrl; }
    // The maker offers to search when the address is left empty. Then the search is simply done: nobody is shown an empty box to skip.
    const canSearch = step.kind === "form" && step.flow && step.fields.some((f) => f.name === "host" && !f.required) && step.fields.every((f) => !f.required);
    if (canSearch && !searched) {
      const next = await this.answer(step.flow!, {});
      const again = next.kind === "form" && next.fields.some((f) => f.name === "host");
      if (next.kind !== "stopped" && !again) return next;
      // Nothing found. The question comes back, saying so, with the address as the way out.
      if (again && next.flow) await this.cancel(next.flow);
      const back = await this.begin(driver, rooms, tips, name, hassUrl, true);
      if (back.kind !== "form" || !back.flow) return back;
      const what = name ?? "it";
      const fields = back.fields.map((f) => (f.name === "host" ? { ...f, label: "Its address, only if the search keeps finding nothing", help: "Leave this empty to search again. The device shows its address in its own network settings: four numbers with dots, like 192.168.1.42." } : f));
      const told: Step = { ...back, title: name ?? back.title, text: `Vincent searched your home network for ${what} and found nothing. Check it is switched on and on the same network as your hub, then tap Continue to search again.`, fields };
      const o = this.open.get(back.flow); if (o) { o.fields = fields; o.said = told; } this.last.set(back.flow, told);
      return told;
    }
    if (canSearch) return step;
    // The maker asks for the device's address first. Nobody knows that by heart: the hub looks for it instead.
    const asksHost = step.kind === "form" && step.flow && step.fields.some((f) => f.name === "host") && step.fields.every((f) => f.name === "host" || !f.required);
    if (asksHost && this.hostsFor) {
      const hosts = await this.hostsFor(driver).catch(() => [] as string[]);
      if (hosts.length === 1) {
        const next = await this.answer(step.flow!, { host: hosts[0] });
        // Only when that address was accepted; otherwise the question stands, with what to check.
        if (!(next.kind === "form" && next.fields.some((f) => f.name === "host"))) return next;
      } else if (hosts.length > 1) {
        return this.which(step, hosts);
      }
    }
    // The maker asks for the address together with a sign-in (Control4). The hub finds the address; the household types only the sign-in.
    const hostAmong = step.kind === "form" && step.flow && !asksHost && step.fields.some((f) => f.name === "host" && f.type === "text");
    if (hostAmong && this.hostsFor) {
      const hosts = await this.hostsFor(driver).catch(() => [] as string[]);
      if (hosts.length) {
        const fields = step.fields.map((f): StepField => f.name !== "host" ? f : hosts.length === 1
          ? { ...f, value: hosts[0], help: "Vincent found it on your home network. Leave this as it is." }
          : { ...f, type: "choice", value: hosts[0], options: hosts.map((h) => ({ value: h, label: h })), help: `Vincent found more than one on your home network. The controller shows its address in its own network settings.` });
        step = { ...step, fields };
        const o = this.open.get(step.flow!); if (o) o.fields = fields; this.last.set(step.flow!, step);
      }
    }
    const lost = HOST_HELP[driver];
    if (asksHost && lost) { step = { ...step, text: lost.text, action: "Look again", fields: step.fields.map((f) => (f.name === "host" ? { ...f, label: "The TV's address", required: false, help: lost.help, lastResort: true } : f)) }; const o = this.open.get(step.flow!); if (o) { o.fields = step.fields; o.look = true; } this.last.set(step.flow!, step); }
    // A maker that asks for an address and says nothing more: our words on where that address is shown.
    if (step.kind === "form" && step.flow && step.fields.some((f) => f.name === "host" && f.type === "text")) {
      const fields = step.fields.map((f) => (f.name === "host" && !f.help ? { ...f, help: "The device shows its address in its own network settings. It is four numbers with dots, like 192.168.1.42." } : f.name === "port" && !f.help ? { ...f, help: "Leave this as it is unless the device's settings show a different number." } : f));
      step = { ...step, text: !step.text || step.text.length < 90 ? tips ?? step.text : step.text, fields };
      const o = this.open.get(step.flow!); if (o) o.fields = fields; this.last.set(step.flow!, step);
    }
    return step;
  }
  /** More than one found: which one is asked, never an address typed. */
  private which(step: Step, hosts: string[]): Step {
    const o = this.open.get(step.flow!);
    const field: StepField = { name: "host", label: "Which TV?", help: "Vincent found more than one that is on. If you are not sure which is which, the TV shows its address under Settings, Network.", type: "choice", required: true, value: hosts[0], options: hosts.map((h, i) => ({ value: h, label: `TV ${i + 1} (${h})` })) };
    if (o) { o.fields = [field]; o.look = false; }
    const next: Step = { ...step, text: "Turn on the TV you want to add, then choose it.", errors: {}, fields: [field] };
    this.last.set(step.flow!, next);
    return next;
  }

  /** Carries on with something the hub found that is waiting for an answer. */
  async startFound(flowId: string, domain: string, rooms: string[]): Promise<Step> {
    const r = await this.ha.restRaw("GET", `/config/config_entries/flow/${flowId}`);
    if (r.status === 404) return stopped("That device is no longer waiting. Look for it again in a moment.");
    return this.read(r.body, domain, rooms);
  }

  async answer(flowId: string, values: Record<string, unknown>): Promise<Step> {
    const o = this.open.get(flowId);
    if (!o) return stopped("That setup has ended. Start it again.");
    // The hub was asked to look again (nothing answered the first time), or an address was typed: it must really be the device.
    if (o.look) {
      const still = HOST_STILL[o.domain]; const was = this.last.get(flowId)!;
      const typed = String(values.host ?? "").trim();
      if (typed) { if (this.hostAnswers && !(await this.hostAnswers(o.domain, typed).catch(() => true))) return { ...was, errors: { host: still?.wrong ?? WHY.cannot_connect } }; }
      else {
        const hosts = this.hostsFor ? await this.hostsFor(o.domain).catch(() => [] as string[]) : [];
        if (!hosts.length) return { ...was, errors: { host: still?.none ?? WHY.cannot_connect } };
        if (hosts.length > 1) return this.which(was, hosts);
        values = { ...values, host: hosts[0] };
      }
    }
    const data: Record<string, unknown> = {};
    // Echo: the household is asked three things; the hub fills in where Amazon's page is to be shown from.
    if (o.domain === "alexa_media" && o.step === "user") { data.email = ""; data.password = ""; if (o.hassUrl) data.hass_url = o.hassUrl; }
    Object.assign(data, o.nested ?? {});
    if (o.menu) data.next_step_id = String(values.choice ?? "");
    else for (const f of o.fields) {
      const v = values[f.name];
      if (f.type === "qr") continue;
      if (f.type === "toggle") data[f.name] = !!v;
      else if (v === undefined || v === null || v === "") { if (f.required) return { ...this.last.get(flowId)!, errors: { [f.name]: "This is needed." } }; }
      else data[f.name] = f.type === "number" ? Number(v) : String(v);
    }
    const r = await this.ha.restRaw("POST", `/config/config_entries/flow/${flowId}`, data);
    if (r.status >= 400 && !r.body?.type) {
      // Home Assistant refused the answers outright (a missing or mistyped field).
      const bad = (r.body?.errors ?? {}) as Record<string, string>;
      return { ...this.last.get(flowId)!, errors: Object.fromEntries(Object.entries(bad).map(([k, v]) => [k, titled(String(v))])), message: r.body?.message ? plain(String(r.body.message)) : undefined };
    }
    const next = await this.read(r.body, o.domain, o.rooms, flowId, o.tips);
    // Searched again and still nothing: the same plain words, not the maker's.
    if (o.said && next.kind === "form" && next.flow && next.fields.some((f) => f.name === "host")) {
      const kept: Step = { ...o.said, flow: next.flow, errors: { host: "Still nothing found." } };
      const now = this.open.get(next.flow); if (now) { now.fields = kept.fields; now.said = o.said; }
      this.last.set(next.flow, kept);
      return kept;
    }
    return next;
  }

  /** For a step that is waiting on the device itself (a button press, a search): ask again. */
  async poll(flowId: string): Promise<Step> {
    const o = this.open.get(flowId);
    if (!o) return stopped("That setup has ended. Start it again.");
    if (o.prepare) {
      const prep = this.preparers[o.domain];
      if (prep?.state === "failed") { this.open.delete(flowId); this.last.delete(flowId); return stopped(prep.message || "The hub could not get ready. Try again in a few minutes."); }
      if (!prep || prep.state === "working" || !(await prep.has())) return this.last.get(flowId)!;
      this.open.delete(flowId); this.last.delete(flowId);
      return this.begin(o.domain, o.rooms, o.tips, o.name, o.hassUrl);
    }
    // A website visit under way: Home Assistant must not be asked until it says the visit is over.
    if (o.link && !this.finished.has(flowId)) return this.last.get(flowId)!;
    this.finished.delete(flowId);
    const r = await this.ha.restRaw("GET", `/config/config_entries/flow/${flowId}`);
    if (r.status === 404) return stopped("That setup has ended. Start it again.");
    return this.read(r.body, o.domain, o.rooms, flowId, o.tips);
  }

  async cancel(flowId: string): Promise<void> {
    const was = this.open.get(flowId);
    if (!this.open.delete(flowId)) return;
    this.last.delete(flowId);
    if (was?.prepare) return;
    await this.ha.restRaw("DELETE", `/config/config_entries/flow/${flowId}`).catch(() => {});
  }

  private last = new Map<string, Step>();

  private async read(r: any, domain: string, rooms: string[], was?: string, tips?: string, name?: string): Promise<Step> {
    name ??= (was && this.open.get(was)?.name) || undefined;
    const words = await this.wording(domain);
    const say = (key: string) => words[`component.${domain}.config.${key}`];
    const id: string | undefined = r?.flow_id ?? was;
    const end = (step: Step): Step => { if (id) { this.open.delete(id); this.last.delete(id); } return step; };

    switch (r?.type) {
      case "create_entry": {
        const entry = r.result?.entry_id as string | undefined;
        const maker = (name && !/^Anything/.test(name) ? name : undefined) ?? brandOf(domain) ?? (r.title ? String(r.title) : titled(domain));
        const brought = entry ? await this.devices.settle(() => this.devices.broughtBy(entry)) : [];
        // One device, and the household already said where it goes: nothing more to ask.
        if (brought.length === 1 && rooms.length) {
          await this.devices.place([{ id: brought[0], add: true, rooms }]);
          return end({ kind: "done", title: `${maker} is in Vincent`, text: "It is in the room you chose, ready to use.", fields: [], maker });
        }
        if (brought.length) return end({ kind: "done", title: `${maker} is connected`, text: "", fields: [], brought, maker });
        // Nothing has arrived yet. If rooms were chosen, whatever comes is added there; otherwise it waits under Add a device.
        if (entry && rooms.length) { store.addEntry(entry); store.setEntryRooms(entry, rooms); }
        this.devices.invalidate();
        return end({ kind: "done", title: `${maker} is connected`, text: rooms.length ? "Nothing has shown up from it yet. When it does, it goes in the room you chose." : "Nothing has shown up from it yet. Give it a minute, then look under Add a device.", fields: [], maker });
      }
      case "abort": {
        const reason = String(r.reason ?? "unknown");
        const why = plain(WHY_FOR[domain]?.[reason] ?? WHY[reason] ?? say(`abort.${reason}`) ?? titled(reason), r.description_placeholders);
        // An Apple Home code only works on a device that is in nobody's Apple Home: say so plainly, and what to do.
        if (domain === "homekit_controller" && reason === "no_devices") return end(stopped("The hub could not find this device waiting to be paired. First check that it has been set up in its maker's own app (that is what puts it on your Wi-Fi), and that it is plugged in and has had a minute to come back: a device that is new out of the box, or unplugged to read its code, cannot be found. If it is on, it is already paired somewhere else, most likely Apple Home (or another home hub), and a device with an Apple Home code can only be paired in one place at a time: open the Home app on an iPhone, remove the device there (it stays in its maker's own app), then scan its code here again."));
        const sentence = /[.!?]$/.test(why) ? why : `${why}.`;
        // Nothing found, or nothing answered: say what to check, not just that it failed.
        if (domain === "alexa_media") return end({ ...stopped(sentence), trouble: ECHO_TROUBLE });
        return end(stopped(tips && /no_dev|cannot_connect|timeout/.test(reason) ? `${sentence} ${tips}` : why));
      }
      case "external_done": {
        // The website visit is over: Home Assistant is told to carry on, and what it says next is the next step.
        if (!id) return end(stopped("That setup has ended. Start it again."));
        const next = await this.ha.restRaw("POST", `/config/config_entries/flow/${id}`, {});
        if (next.body?.type && next.body.type !== "external_done") return this.read(next.body, domain, rooms, id, tips, name);
        return end(stopped("The sign-in did not finish. Start it again."));
      }
      case "external":
        if (r.url && id) {
          const url = String(r.url), echo = domain === "alexa_media", maker = name ?? brandOf(domain) ?? titled(domain);
          await this.listen();
          this.finished.delete(id);
          const before = this.open.get(id);
          this.open.set(id, { domain, rooms, fields: [], menu: false, tips, name, link: true, hassUrl: before?.hassUrl });
          const step: Step = echo
            ? { kind: "link", flow: id, url, title: name ?? "Amazon", text: "Amazon's sign-in opens next, shown through your hub. Sign in the way you always do. If Amazon texts you a code, type it there. Vincent carries on by itself when you are done.", trouble: ECHO_TROUBLE, fields: [] }
            : { kind: "link", flow: id, url, title: maker, maker, text: `The sign-in for ${maker} opens next, on the maker's own website. Sign in the way you do in its app, and say yes when it asks to share with Home Assistant: that is the software inside your Vincent hub. Vincent carries on by itself when you are done.`, fields: [] };
          this.last.set(id, step);
          return step;
        }
        if (id) await this.ha.restRaw("DELETE", `/config/config_entries/flow/${id}`).catch(() => {});
        return end(stopped("This maker needs an account link on its own website. Vincent cannot open that for you yet."));
      case "progress": case "show_progress": {
        this.open.set(id!, { domain, rooms, fields: [], menu: false, tips, name });
        const ph = (r.description_placeholders ?? {}) as Record<string, unknown>;
        const site = Object.values(ph).map(String).find((v) => /^https:\/\//.test(v));
        if (site) {
          // The maker waits while the household approves on its website (tado): the page is opened for them, and any short code is said in case it asks.
          const maker = name ?? brandOf(domain) ?? titled(domain), code = Object.entries(ph).find(([k, v]) => /code/i.test(k) && /^[A-Z0-9-]{4,12}$/i.test(String(v)))?.[1];
          await this.listen();
          this.finished.delete(id!);
          this.open.set(id!, { domain, rooms, fields: [], menu: false, tips, name, link: true });
          const linkStep: Step = { kind: "link", flow: id, url: site, title: maker, maker, text: `The website for ${maker} opens next. Sign in there and approve.${code ? ` If it asks for a code, it is ${code}.` : ""} Vincent carries on by itself when you are done.`, fields: [] };
          this.last.set(id!, linkStep);
          return linkStep;
        }
        const step: Step = { kind: "wait", flow: id, title: plain(say(`step.${r.step_id}.title`) ?? "Working"), text: plain(say(`progress.${r.progress_action}`) ?? say(`step.${r.step_id}.description`) ?? "One moment.", r.description_placeholders), fields: [] };
        this.last.set(id!, step);
        return step;
      }
      case "menu": {
        const opts: string[] = Array.isArray(r.menu_options) ? r.menu_options : Object.keys(r.menu_options ?? {});
        const fields: StepField[] = [{ name: "choice", label: "Choose one", type: "choice", required: true, value: opts[0], options: opts.map((o) => ({ value: o, label: plain(say(`step.${r.step_id}.menu_options.${o}`) ?? (Array.isArray(r.menu_options) ? titled(o) : String(r.menu_options[o]))) })) }];
        this.open.set(id!, { domain, rooms, fields, menu: true, tips, name });
        const step: Step = { kind: "form", flow: id, title: plain(say(`step.${r.step_id}.title`) ?? "Choose"), text: plain(say(`step.${r.step_id}.description`) ?? "", r.description_placeholders), fields };
        this.last.set(id!, step);
        return step;
      }
      case "form": {
        // A camera's stream has already been opened and checked by the hub when this step arrives; "everything looks good" is not a question for the household.
        if (domain === "generic" && r.step_id === "user_confirm" && id && !r.errors?.base) {
          const next = await this.ha.restRaw("POST", `/config/config_entries/flow/${id}`, { confirmed_ok: true });
          if (next.body?.type && !(next.body.type === "form" && next.body.step_id === "user_confirm")) return this.read(next.body, domain, rooms, id, tips, name);
        }
        // Optional questions the app has no way to draw (lists of several answers) are left out; the maker's default stands.
        // A folded-away group of technical settings ("advanced") is not asked: its suggested answers are sent as they stand.
        const nested: Record<string, Record<string, unknown>> = {};
        for (const e of (r.data_schema ?? []) as any[]) if (e.type === "expandable") {
          nested[e.name] = Object.fromEntries(((e.schema ?? []) as any[]).flatMap((x): [string, unknown][] => { const v = x.default ?? x.description?.suggested_value; return v === undefined ? [] : [[x.name, v]]; }));
          Object.assign(nested[e.name], NESTED[domain]?.[name ?? ""] ?? {});
        }
        let fields = ((r.data_schema ?? []) as any[]).filter((e) => e.type !== "expandable" && !HIDDEN[domain]?.includes(e.name)).filter((e) => e.required || !(e.type === "multi_select" || e.selector?.select?.multiple || e.selector?.select?.custom_value))
          .map((e): StepField => field(e, say(`step.${r.step_id}.data.${e.name}`), say(`step.${r.step_id}.data_description.${e.name}`)))
          .map((f): StepField => ({ ...f, ...(PLAINER[String(r.handler)]?.[f.name] ?? {}) }));
        const errors = Object.fromEntries(Object.entries((r.errors ?? {}) as Record<string, string>).map(([k, v]) => [k, plain(WHY_FOR[domain]?.[v] ?? WHY[v] ?? (domain === "tuya" && v === "login_error" ? TUYA_WHY[String(r.step_id)] : undefined) ?? say(`error.${v}`) ?? titled(String(v)), r.description_placeholders)]));
        // Echo's first form has a dozen technical settings; a household is asked for three things and the rest keep their defaults.
        const echoFirst = domain === "alexa_media" && r.step_id === "user";
        if (echoFirst) {
          const was = (n: string) => fields.find((f) => f.name === n)?.value;
          fields = [
            { name: "url", label: "Your Amazon site", help: "The Amazon you shop at. It decides which Alexa your speakers belong to.", type: "choice", required: true, value: String(was("url") || "amazon.com"), options: AMAZONS.map(([value, label]) => ({ value, label: `${label} (${value})` })) },
          ];
        }
        this.open.set(id!, { domain, rooms, fields, menu: false, tips, name, step: String(r.step_id ?? ""), hassUrl: this.open.get(id!)?.hassUrl, nested });
        const step: Step = { kind: "form", flow: id, title: plain(say(`step.${r.step_id}.title`) ?? name ?? "A question from the maker"), text: echoFirst ? "Amazon's sign-in opens next. You type your email and password there, and a code texted to your phone works." : plain(say(`step.${r.step_id}.description`) ?? "", r.description_placeholders), fields, errors };
        const ours = STEPS[domain]?.[String(r.step_id)];
        if (ours) { step.title = ours.title; step.text = ours.text; step.picture = ours.picture; }
        // Alarm.com's code: six boxes that take the keyboard's code suggestion and send by themselves. "Send another"
        // is a link under them, not a switch to turn on and then continue.
        if (domain === "alarmdotcom" && fields.some((f) => f.name === "otp")) {
          const all = fields.map((f) => (f.name === "otp" ? { ...f, type: "code" as const, digits: 6, required: false, help: undefined, label: "The code Alarm.com sent you" } : f));
          this.open.get(id!)!.fields = all;
          fields = all.filter((f) => f.name !== "resend_code");
          step.fields = fields;
          if (all.some((f) => f.name === "resend_code")) step.again = { label: "Didn't get it? Send another code", values: { resend_code: true } };
        }
        // A question with only one possible answer is not asked: it is answered.
        if (fields.length === 1 && fields[0].type === "choice" && fields[0].options?.length === 1 && !Object.keys(errors).length) return this.answer(id!, { [fields[0].name]: fields[0].options[0].value });
        // An Apple TV shows four digits on the screen, sometimes more than once: four boxes, and no talk of protocols.
        if (domain === "apple_tv" && fields.length === 1 && fields[0].name === "pin") {
          fields[0] = { ...fields[0], label: "The code on your TV", help: undefined, type: "code", digits: 4 };
          step.title = "The code on your TV";
          step.text = "Your Apple TV is showing four digits. Type them here. It may ask a second time: that is a new code each time.";
        }
        this.last.set(id!, step);
        return step;
      }
      default:
        return end(stopped(r?.message ? plain(String(r.message)) : "The hub could not start that. Try again in a moment."));
    }
  }
}

/** The household's name for a maker, from Home Assistant's name for its driver. */
const brandOf = (domain: string): string | undefined => BRANDS.find((b) => b.driver === domain && b.id !== "homekit" && b.id !== "ecobee")?.name;
const stopped = (text: string): Step => ({ kind: "stopped", title: "Not added", text, fields: [] });

/** One of the maker's questions as a field the app can draw. */
function field(e: any, label: string | undefined, help: string | undefined): StepField {
  const name = String(e.name);
  const sel = e.selector ? Object.keys(e.selector)[0] : "";
  const selCfg = sel ? e.selector[sel] ?? {} : {};
  let type: StepField["type"] = "text";
  let options: StepField["options"];
  // A square code for the maker's own app to scan (Tuya): shown, never answered.
  if (sel === "qr_code") return { name, label: "Scan this with the maker's app", type: "qr", required: false, value: String(selCfg.data ?? "") };
  if (e.type === "boolean" || sel === "boolean") type = "toggle";
  else if (e.type === "integer" || e.type === "float" || e.type === "positive_int" || sel === "number") type = "number";
  else if (e.type === "select" || sel === "select") {
    type = "choice";
    const raw: any[] = e.options ?? selCfg.options ?? [];
    options = raw.map((o) => (Array.isArray(o) ? { value: String(o[0]), label: String(o[1]) } : typeof o === "object" ? { value: String(o.value), label: String(o.label ?? o.value) } : { value: String(o), label: titled(String(o)) }))
      .map((o) => ({ ...o, label: OPTION_WORDS[o.label.toLowerCase()] ?? o.label }));
  } else if (selCfg.type === "password" || /pass|secret|token|api_key/i.test(name)) type = "password";
  else if (/^(pin|code|pairing_code|2fa)$/i.test(name)) type = "code";
  const value = e.default ?? e.description?.suggested_value;
  return { name, label: OURS[name] ?? (label ? plain(label) : LABELS[name] ?? titled(name)), help: help ? plain(help) : undefined, type, required: !!e.required, value: value === undefined || typeof value === "object" ? undefined : value, options };
}

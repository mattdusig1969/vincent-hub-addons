/**
 * A voice speaker in a room (Home Assistant Voice, or any speaker Home Assistant runs as an "assist satellite").
 *
 * The speaker hears its own wake word, then hands what was said to Home Assistant, which needs three helpers: one to
 * turn sound into words, one to answer, one to speak the answer. This file IS those three helpers, offered to Home
 * Assistant over its "Wyoming" protocol on this machine, so the answer comes from the home's own Vincent host, in the
 * host's voice, and knows which room the speaker is in.
 *
 * `ensure()` sets Home Assistant up to use them: no person has to open Home Assistant.
 */
import { createServer, type Socket } from "node:net";
import type { HA } from "./ha.ts";

export const VOICE_PORT = Number(process.env.VINCENT_VOICE_PORT) || 10310;
const PIPELINE = "Vincent";

export interface VoiceBoxDeps {
  /** Sound (16-bit, one channel) to the words in it. "" when nobody spoke. */
  hear(pcm: Buffer, rate: number): Promise<string>;
  /** The host's answer to what was said by the speaker with this Home Assistant device id ("" when unknown). */
  answer(said: string, device: string): Promise<string>;
  /** The answer as sound: 16-bit, one channel. */
  say(text: string): Promise<{ rate: number; pcm: Buffer }>;
}

interface Event { type: string; data: any; payload: Buffer }

/** Events as Wyoming sends them: a line of JSON, then (maybe) more JSON, then (maybe) raw sound. */
function reader(onEvent: (e: Event) => void): (chunk: Buffer) => void {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      const nl = buf.indexOf(10);
      if (nl < 0) return;
      let head: any;
      try { head = JSON.parse(buf.subarray(0, nl).toString("utf8")); } catch { buf = buf.subarray(nl + 1); continue; }
      const dl = Number(head.data_length) || 0, pl = Number(head.payload_length) || 0;
      if (buf.length < nl + 1 + dl + pl) return;
      let data = head.data ?? {};
      if (dl) { try { data = { ...data, ...JSON.parse(buf.subarray(nl + 1, nl + 1 + dl).toString("utf8")) }; } catch { /* keep what the line carried */ } }
      const payload = Buffer.from(buf.subarray(nl + 1 + dl, nl + 1 + dl + pl));
      buf = buf.subarray(nl + 1 + dl + pl);
      onEvent({ type: String(head.type ?? ""), data, payload });
    }
  };
}

function send(sock: Socket, type: string, data: unknown = {}, payload?: Buffer): void {
  if (sock.destroyed) return;
  sock.write(`${JSON.stringify({ type, data, ...(payload?.length ? { payload_length: payload.length } : {}) })}\n`);
  if (payload?.length) sock.write(payload);
}

const BY = { name: "Vincent", url: "https://vincent-cloud.vercel.app" };
const part = (name: string, description: string) => ({ name, description, attribution: BY, installed: true, version: "1" });
const LANGS = ["en"];
const INFO = {
  asr: [{ ...part("vincent", "Hears what was said"), models: [{ ...part("vincent", "Vincent"), languages: LANGS }] }],
  tts: [{ ...part("vincent", "Speaks in the host's voice"), voices: [{ ...part("host", "The home's host"), languages: LANGS }] }],
  handle: [{ ...part("vincent", "The home's host answers"), models: [{ ...part("vincent", "Vincent"), languages: LANGS }] }],
  intent: [], wake: [], mic: [], snd: [],
};

export class VoiceBox {
  private ha: HA;
  private deps: VoiceBoxDeps;
  private done = new Set<string>();
  private busy = false;
  /** Which speaker began listening last, and when: the one a question came from. */
  private heardFrom = { entity: "", at: 0 };

  constructor(ha: HA, deps: VoiceBoxDeps) { this.ha = ha; this.deps = deps; }

  /** Opens the three helpers on this machine. Home Assistant alone connects, from this same machine. */
  listen(): void {
    const server = createServer((sock) => {
      let pcm: Buffer[] = [], rate = 16000;
      const run = (what: string, work: () => Promise<void>) => work().catch((e) => { console.log(`[voicebox] ${what} failed: ${(e as Error).message}`); sock.destroy(); });
      sock.on("error", () => {});
      sock.on("data", reader((e) => {
        if (e.type === "describe") return send(sock, "info", INFO);
        if (e.type === "audio-start") { pcm = []; rate = Number(e.data.rate) || 16000; return; }
        if (e.type === "audio-chunk") { if (pcm.length < 4000) pcm.push(e.payload); rate = Number(e.data.rate) || rate; return; }
        if (e.type === "audio-stop") {
          const all = Buffer.concat(pcm); pcm = [];
          return void run("hearing", async () => {
            const t0 = Date.now(), text = all.length > rate / 2 ? await this.deps.hear(all, rate) : "";
            console.log(`[voicebox] heard "${text.slice(0, 80)}" (${(all.length / (rate * 2)).toFixed(1)} s of sound, ${Date.now() - t0} ms)`);
            send(sock, "transcript", { text });
          });
        }
        // Words arriving are a question for the host (words going out, above, are what was heard).
        if (e.type === "transcript") {
          const said = String(e.data.text ?? "").trim();
          return void run("answering", async () => {
            const t0 = Date.now(), from = this.asker();
            const text = said ? await this.deps.answer(said, from) : "";
            console.log(`[voicebox] answered in ${Date.now() - t0} ms: "${text.slice(0, 80)}"`);
            send(sock, "handled", { text: text || "I did not catch that." });
          });
        }
        if (e.type === "synthesize") {
          const text = String(e.data.text ?? "").trim();
          return void run("speaking", async () => {
            const out = text ? await this.deps.say(text) : { rate: 22050, pcm: Buffer.alloc(0) };
            const fmt = { rate: out.rate, width: 2, channels: 1 };
            send(sock, "audio-start", fmt);
            for (let i = 0; i < out.pcm.length; i += 4096) send(sock, "audio-chunk", fmt, out.pcm.subarray(i, i + 4096));
            send(sock, "audio-stop", {});
          });
        }
      }));
    });
    server.on("error", (e) => console.log(`[voicebox] could not open its port: ${(e as Error).message}`));
    server.listen(VOICE_PORT, "127.0.0.1", () => console.log(`[voicebox] ready for voice speakers on :${VOICE_PORT}`));
  }

  /** Home Assistant says a speaker changed what it is doing. The last one to start listening is the one asking. */
  note(entity: string, state: string): void {
    if (entity.startsWith("assist_satellite.") && (state === "listening" || state === "processing")) this.heardFrom = { entity, at: Date.now() };
  }

  /** The Home Assistant device id of the speaker a question just came from. */
  private asker(): string {
    const busy = [...this.ha.states.values()].filter((s) => s.entity_id.startsWith("assist_satellite.") && s.state === "processing").map((s) => s.entity_id);
    const entity = busy.length === 1 ? busy[0] : Date.now() - this.heardFrom.at < 60_000 ? this.heardFrom.entity : busy[0] ?? "";
    return entity ? this.deviceOf.get(entity) ?? "" : "";
  }
  private deviceOf = new Map<string, string>();

  /**
   * Makes every voice speaker in the home use the host: the helpers are added to Home Assistant once, a "Vincent"
   * assistant is made from them, and each speaker is pointed at it (and given a wake word when it has none).
   * `added` = is this Home Assistant device one the household added to Vincent? Others are left alone.
   */
  async ensure(added: (device: string) => boolean): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const ents = (await this.ha.call({ type: "config/entity_registry/list" })) as any[];
      const sats = ents.filter((e) => String(e.entity_id).startsWith("assist_satellite.") && !e.disabled_by && e.device_id);
      for (const s of sats) this.deviceOf.set(s.entity_id, s.device_id);
      const todo = sats.filter((s) => added(s.device_id) && !this.done.has(s.device_id));
      if (!todo.length) return;

      // 1. The helpers, as Home Assistant knows them.
      let entries = (await this.ha.call({ type: "config_entries/get" })) as any[];
      let entry = entries.find((e) => e.domain === "wyoming" && /vincent/i.test(String(e.title)));
      if (!entry) {
        const start = await this.ha.restRaw("POST", "/config/config_entries/flow", { handler: "wyoming", show_advanced_options: false });
        const made = start.body?.flow_id ? await this.ha.restRaw("POST", `/config/config_entries/flow/${start.body.flow_id}`, { host: "127.0.0.1", port: VOICE_PORT }) : start;
        if (made.body?.type !== "create_entry") { console.log(`[voicebox] Home Assistant did not take the helpers: ${JSON.stringify(made.body?.errors ?? made.body?.reason ?? made.status).slice(0, 160)}`); return; }
        console.log("[voicebox] added the hearing, answering and speaking helpers to Home Assistant");
        await new Promise((r) => setTimeout(r, 4000));
        entries = (await this.ha.call({ type: "config_entries/get" })) as any[];
        entry = entries.find((e) => e.entry_id === made.body.result?.entry_id) ?? entries.find((e) => e.domain === "wyoming" && /vincent/i.test(String(e.title)));
      }
      if (!entry) { console.log("[voicebox] the helpers were added but cannot be found yet"); return; }
      const mine = ((await this.ha.call({ type: "config/entity_registry/list" })) as any[]).filter((e) => e.config_entry_id === entry.entry_id && !e.disabled_by);
      const of = (domain: string) => mine.find((e) => String(e.entity_id).startsWith(`${domain}.`))?.entity_id as string | undefined;
      const stt = of("stt"), tts = of("tts"), conv = of("conversation");
      if (!stt || !tts || !conv) { console.log(`[voicebox] Home Assistant has not made all three helpers yet (hearing ${!!stt}, answering ${!!conv}, speaking ${!!tts})`); return; }

      // 2. One assistant made of them.
      const want = { name: PIPELINE, language: "en", conversation_engine: conv, conversation_language: "en", stt_engine: stt, stt_language: "en", tts_engine: tts, tts_language: "en", tts_voice: "host", wake_word_entity: null, wake_word_id: null };
      const list = (await this.ha.call({ type: "assist_pipeline/pipeline/list" })) as { pipelines: any[] };
      const had = list.pipelines.find((p) => p.name === PIPELINE);
      if (!had) { await this.ha.call({ type: "assist_pipeline/pipeline/create", ...want }); console.log("[voicebox] made the Vincent assistant in Home Assistant"); }
      else if (had.stt_engine !== stt || had.tts_engine !== tts || had.conversation_engine !== conv) await this.ha.call({ type: "assist_pipeline/pipeline/update", pipeline_id: had.id, ...want });

      // 3. Each speaker: answer through it, and listen for a wake word.
      for (const s of todo) {
        const selects = ents.filter((e) => e.device_id === s.device_id && String(e.entity_id).startsWith("select.") && !e.disabled_by).map((e) => String(e.entity_id)).sort();
        let pointed = false;
        for (let tries = 0; tries < 5 && !pointed; tries++) {
          const pick = selects.find((id) => (this.ha.states.get(id)?.attributes?.options as string[] | undefined)?.includes(PIPELINE));
          if (pick) { if (this.ha.states.get(pick)?.state !== PIPELINE) await this.ha.service("select", "select_option", pick, { option: PIPELINE }); pointed = true; }
          else await new Promise((r) => setTimeout(r, 2000));
        }
        const wake = selects.find((id) => (this.ha.states.get(id)?.attributes?.options as string[] | undefined)?.includes("no_wake_word"));
        if (wake && this.ha.states.get(wake)?.state === "no_wake_word") {
          const first = (this.ha.states.get(wake)!.attributes.options as string[]).find((o) => /nabu/i.test(o)) ?? (this.ha.states.get(wake)!.attributes.options as string[]).find((o) => o !== "no_wake_word");
          if (first) await this.ha.service("select", "select_option", wake, { option: first }).catch(() => {});
        }
        if (pointed) { this.done.add(s.device_id); console.log(`[voicebox] ${s.entity_id} now answers as the home's host`); }
        else console.log(`[voicebox] ${s.entity_id} does not offer the Vincent assistant yet; trying again later`);
      }
    } catch (e) { console.log(`[voicebox] setting up: ${(e as Error).message}`); }
    finally { this.busy = false; }
  }
}

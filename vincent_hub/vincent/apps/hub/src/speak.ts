/**
 * Words said aloud in a host's voice: a scene's announcement ("Dinner is ready"). Made through the same service as
 * the host's conversation, and kept for a while so the same words are not made twice.
 */
import { createHash } from "node:crypto";
import { google } from "./cloud.ts";

const MODEL = process.env.VINCENT_SPEAK_MODEL || "gemini-2.5-flash-preview-tts";
const kept = new Map<string, { wav: Buffer; seconds: number }>();

/** The words as a WAV recording, and how long it runs. Throws when it cannot be made. */
export async function speak(text: string, voice: { voice: string; locale: string }, device?: string): Promise<{ wav: Buffer; seconds: number }> {
  const key = createHash("sha1").update(`${voice.voice}|${voice.locale}|${text}`).digest("hex");
  const had = kept.get(key);
  if (had) return had;
  const r = await google(`v1beta/models/${MODEL}:generateContent`, {
    contents: [{ parts: [{ text: `Say this clearly and warmly, as an announcement to a household, exactly as written: ${text}` }] }],
    generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice.voice } } } },
  }, { kind: "talk", device, timeout: 40_000 });
  const j: any = await r.json().catch(() => ({}));
  const part = (j.candidates?.[0]?.content?.parts ?? []).find((p: any) => p.inlineData?.data)?.inlineData;
  if (!r.ok || !part) throw new Error(`speech was not made (${r.status}${j?.error?.message ? `: ${String(j.error.message).slice(0, 120)}` : ""})`);
  // It comes as bare 16-bit sound; a WAV heading makes it something every phone can play.
  const rate = Number(/rate=(\d+)/.exec(String(part.mimeType))?.[1]) || 24000, pcm = Buffer.from(part.data, "base64"), head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + pcm.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(pcm.length, 40);
  const out = { wav: Buffer.concat([head, pcm]), seconds: pcm.length / (rate * 2) };
  if (kept.size > 30) kept.delete(kept.keys().next().value!);
  kept.set(key, out);
  return out;
}

/** The voice for a host's spoken replies: streamed, so the first words play while the rest is still being made. */
const VOICE_MODEL = process.env.VINCENT_VOICE_MODEL || "gemini-3.8-flash-tts";
const said = new Map<string, { rate: number; pieces: string[] }>();

/**
 * A host's reply read aloud in its own voice, piece by piece (raw 16-bit sound, base64) as Google makes it. A reply
 * made recently ("Done.", a weather line) is replayed from memory at once and costs nothing.
 */
export async function speakStream(text: string, voice: { voice: string; locale: string }, device: string | undefined, piece: (pcm: string, rate: number) => void): Promise<{ cached: boolean }> {
  const key = createHash("sha1").update(`${VOICE_MODEL}|${voice.voice}|${text}`).digest("hex");
  const had = said.get(key);
  if (had) { for (const p of had.pieces) piece(p, had.rate); return { cached: true }; }
  const r = await google(`v1beta/models/${VOICE_MODEL}:streamGenerateContent`, {
    contents: [{ parts: [{ text: `Say this naturally, at a brisk conversational pace: ${text}` }] }],
    generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice.voice } } } },
  }, { kind: "talk", device, timeout: 40_000, what: "speak" });
  if (!r.ok || !r.body) throw new Error(`speech was not made (${r.status})`);
  const pieces: string[] = [];
  let rate = 24000, buf = "";
  const reader = r.body.getReader(), dec = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true }).replace(/\r/g, "");
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const ev = buf.slice(0, i); buf = buf.slice(i + 2);
      for (const line of ev.split("\n")) {
        if (!line.startsWith("data:")) continue;
        try {
          const j = JSON.parse(line.slice(5));
          for (const p of j.candidates?.[0]?.content?.parts ?? []) if (p.inlineData?.data) { rate = Number(/rate=(\d+)/.exec(String(p.inlineData.mimeType))?.[1]) || rate; pieces.push(p.inlineData.data); piece(p.inlineData.data, rate); }
        } catch { /* a piece cut across reads: the next one is whole */ }
      }
    }
  }
  if (!pieces.length) throw new Error("speech was not made");
  if (said.size > 60) said.delete(said.keys().next().value!);
  said.set(key, { rate, pieces });
  return { cached: false };
}

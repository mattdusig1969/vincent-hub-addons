/**
 * The logo of a TV app (Disney+, NBA, YouTube…), found by its name in Apple's own app catalogue, which needs no key.
 * A TV's inputs (HDMI 1, Live TV, AV) have none and are not asked about. What was found, and what was not, is kept
 * on the hub so a list of apps is asked about once, not each time it is shown.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir } from "./store.ts";

const FILE = join(dir, "applogos.json");
const MISS_AGAIN_MS = 7 * 86_400_000;
let known: Record<string, { url: string; at: number }> = {};
try { if (existsSync(FILE)) known = JSON.parse(readFileSync(FILE, "utf8")); } catch { /* start empty */ }
let dirty = false;

const flat = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\+/g, "plus").replace(/[^a-z0-9]/g, "");
const NOT_AN_APP = /^(hdmi|av|component|composite|usb|tv|live ?tv|antenna|cable|optical|line|input|source|airplay|home|settings)\b/i;

async function lookUp(name: string): Promise<string> {
  const r = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(name)}&entity=software&country=us&limit=5`, { signal: AbortSignal.timeout(4000) });
  if (!r.ok) throw new Error(String(r.status));
  const results = ((await r.json()) as { results?: { trackName?: string; artworkUrl100?: string }[] }).results ?? [];
  const want = flat(name);
  // The app whose name starts with what the TV calls it ("NBA" → "NBA: Live Games & Scores"), never a game that mentions it later.
  const hit = results.find((x) => flat(x.trackName ?? "").startsWith(want)) ?? (want.length >= 4 ? results.find((x) => flat(x.trackName ?? "").includes(want)) : undefined);
  return hit?.artworkUrl100?.replace(/\/100x100bb\./, "/120x120bb.") ?? "";
}

/** Logos for these names, as far as they are known within a couple of seconds; the rest are found for next time. */
export async function appLogos(names: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const ask = [...new Set(names)].filter((n) => !NOT_AN_APP.test(n.trim()) && (!known[n] || (!known[n].url && now - known[n].at > MISS_AGAIN_MS)));
  const work = Promise.all(ask.slice(0, 40).map(async (n) => {
    try { known[n] = { url: await lookUp(n), at: Date.now() }; dirty = true; } catch { /* asked again next time */ }
  })).then(() => { if (dirty) { dirty = false; try { writeFileSync(FILE, JSON.stringify(known)); } catch { /* next time */ } } });
  await Promise.race([work, new Promise((r) => setTimeout(r, 2500))]);
  return Object.fromEntries(names.filter((n) => known[n]?.url).map((n) => [n, known[n].url]));
}

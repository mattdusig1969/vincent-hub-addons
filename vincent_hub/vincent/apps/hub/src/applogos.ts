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
const NOT_AN_APP = /^(hdmi|av|component|composite|usb|live ?tv|antenna|cable|optical|line|input|source|airplay|home|settings|search)\b/i;
/** What a TV box calls an app, where that is not its name in the catalogue. */
const ALIAS: Record<string, string> = { tv: "Apple TV", music: "Apple Music", "app store": "App Store", "tv provider": "", "spotify connect": "Spotify", tunein: "TuneIn Radio", siriusxm: "SiriusXM", stations: "", "my music": "", "digital media": "", "shairbridge": "" };

// A name whose meaning was corrected above is asked about afresh, once: what was kept for it before may be the wrong picture.
const ALIASED_AT = Date.parse("2026-12-03T19:00:00Z");
for (const n of Object.keys(known)) if (n.trim().toLowerCase() in ALIAS && known[n].at < ALIASED_AT) delete known[n];

async function lookUp(name: string): Promise<string> {
  const term = ALIAS[name.trim().toLowerCase()] ?? name;
  if (!term) return "";
  const r = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=software&country=us&limit=5`, { signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(String(r.status));
  const results = ((await r.json()) as { results?: { trackName?: string; artworkUrl100?: string }[] }).results ?? [];
  const want = flat(term);
  // The app whose name starts with what the TV calls it ("NBA" → "NBA: Live Games & Scores"), never a game that mentions it later.
  // A whole word, too: "Sing" is not "Singing Monsters".
  const whole = (t: string) => { const a = t.toLowerCase(), b = term.toLowerCase(); return a === b || (a.startsWith(b) && !/[a-z0-9]/.test(a[b.length])); };
  const hit = results.find((x) => whole(x.trackName ?? "")) ?? (want.length >= 6 ? results.find((x) => flat(x.trackName ?? "").startsWith(want)) : undefined);
  return hit?.artworkUrl100?.replace(/\/100x100bb\./, "/120x120bb.") ?? "";
}

// Apple's catalogue answers about twenty questions a minute and then refuses for a while, so the names are asked one
// at a time in the background, a few seconds apart, and the list is shown with whatever is known so far.
const queue: string[] = [];
let running = false;
async function work() {
  if (running) return;
  running = true;
  while (queue.length) {
    const n = queue[0];
    try { known[n] = { url: await lookUp(n), at: Date.now() }; queue.shift(); dirty = true; }
    catch { await new Promise((r) => setTimeout(r, 60_000)); continue; } // refused: wait a minute and ask again
    if (dirty) { dirty = false; try { writeFileSync(FILE, JSON.stringify(known)); } catch { /* next time */ } }
    await new Promise((r) => setTimeout(r, 3200));
  }
  running = false;
}

/** Logos for these names that are known now, and how many are still being looked up. */
export async function appLogos(names: string[]): Promise<{ logos: Record<string, string>; waiting: number }> {
  const now = Date.now();
  const want = [...new Set(names)].filter((n) => !NOT_AN_APP.test(n.trim()) && (!known[n] || (!known[n].url && now - known[n].at > MISS_AGAIN_MS)));
  for (const n of want) if (!queue.includes(n)) queue.push(n);
  void work();
  // The first few usually arrive within a moment: wait that long, no longer.
  for (let i = 0; i < 10 && want.some((n) => !known[n]); i++) await new Promise((r) => setTimeout(r, 250));
  return { logos: Object.fromEntries(names.filter((n) => known[n]?.url).map((n) => [n, known[n].url])), waiting: want.filter((n) => queue.includes(n)).length };
}

/** The logo for the app a box is showing, if known; an unknown app is looked up in the background for next time. */
export function appLogoNow(name: string): string | undefined {
  if (!name || NOT_AN_APP.test(name.trim())) return undefined;
  const k = known[name];
  if (!k || (!k.url && Date.now() - k.at > MISS_AGAIN_MS)) { if (!queue.includes(name)) queue.push(name); void work(); }
  return k?.url || undefined;
}

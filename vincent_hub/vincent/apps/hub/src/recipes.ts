/**
 * The household's recipes, and finding new ones.
 *
 * A recipe is never written by the AI. The host's search service finds real recipe pages on the web, and the hub then
 * reads each page itself: nearly every recipe site carries a machine-readable copy of its recipe (schema.org "Recipe"),
 * with the picture, the ingredients, the steps, how many it serves and how long it takes. That copy is what is shown,
 * credited to the site and linked back to it. A page without one is not offered.
 *
 * Kept recipes, and a copy of each one's picture, live on the hub (so they go into the home's backups and work without
 * the internet). What the household eats (how many, allergies, dislikes, measures) is kept beside them.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir } from "./store.ts";
import { google, CloudLimit } from "./cloud.ts";
import { FOOD_DEFAULT, recipeWarnings, type FoodProfile, type Recipe, type RecipeCard } from "../../../packages/core/src/index.ts";

const FILE = join(dir, "recipes.json"), PICTURES = join(dir, "recipes");
/** Finding pages is a quick search, not a conversation: the light model answers in seconds where the full one takes most of a minute. */
const MODEL = process.env.VINCENT_RECIPE_MODEL || "gemini-3.5-flash-lite";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const idOf = (url: string) => createHash("sha256").update(url.replace(/[?#].*$/, "").replace(/\/$/, "")).digest("hex").slice(0, 12);

export class RecipeRefusal extends Error {}
export { shoppingPlan } from "../../../packages/core/src/index.ts";

// ── Reading a page ──
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…", deg: "°", frac12: "½", frac14: "¼", frac34: "¾", eacute: "é", egrave: "è", ntilde: "ñ", reg: "®", trade: "™", copy: "©" };
function plain(s: unknown): string {
  return String(s ?? "")
    .replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z0-9]+);/gi, (all, n) => ENT[n.toLowerCase()] ?? all)
    .replace(/\s+/g, " ").trim();
}
/** "PT1H30M" → 90. */
function minutesOf(d: unknown): number | undefined {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i.exec(String(d ?? "").trim());
  if (!m) return undefined;
  const n = Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return n > 0 && n < 7 * 1440 ? n : undefined;
}
const typeIs = (o: any, t: string) => o && (o["@type"] === t || (Array.isArray(o["@type"]) && o["@type"].includes(t)));
function findRecipe(node: any, depth = 0): any {
  if (!node || depth > 6) return undefined;
  if (Array.isArray(node)) { for (const x of node) { const r = findRecipe(x, depth + 1); if (r) return r; } return undefined; }
  if (typeof node !== "object") return undefined;
  if (typeIs(node, "Recipe")) return node;
  for (const k of ["@graph", "mainEntity", "mainEntityOfPage", "itemListElement", "item"]) { const r = findRecipe(node[k], depth + 1); if (r) return r; }
  return undefined;
}
function imageOf(i: any): string {
  if (!i) return "";
  if (typeof i === "string") return i;
  if (Array.isArray(i)) {
    // The largest picture on offer, when the page says how large.
    const all = i.map((x) => ({ url: typeof x === "string" ? x : x?.url ?? x?.contentUrl ?? "", w: Number(x?.width ?? 0) })).filter((x) => x.url);
    return (all.find((x) => x.w >= 600 && x.w <= 1600) ?? all.sort((a, b) => b.w - a.w)[0])?.url ?? "";
  }
  return String(i.url ?? i.contentUrl ?? "");
}
function stepsOf(ins: any): string[] {
  const out: string[] = [];
  const walk = (x: any) => {
    if (!x) return;
    if (typeof x === "string") { for (const part of plain(x).split(/(?<=\.)\s+(?=\d+\.\s)|\n+/)) if (part.trim()) out.push(part.trim()); return; }
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (typeIs(x, "HowToSection") || x.itemListElement) { walk(x.itemListElement); return; }
    const t = plain(x.text ?? x.name ?? "");
    if (t) out.push(t);
  };
  walk(ins);
  return out.map((s) => s.replace(/^(step\s*)?\d+[.):]\s*/i, "")).filter((s) => s.length > 2).slice(0, 60);
}
function servesOf(y: any): number {
  const all = Array.isArray(y) ? y : [y];
  for (const v of all) { const n = typeof v === "number" ? v : Number(/(\d+)/.exec(String(v ?? ""))?.[1]); if (n >= 1 && n <= 60) return n; }
  return 4;
}
function nameOf(a: any): string {
  if (!a) return "";
  if (Array.isArray(a)) return nameOf(a[0]);
  return plain(typeof a === "string" ? a : a.name ?? "");
}

/** The recipe on one page, or null when the page has none (or cannot be read). */
export async function readPage(url: string, refused?: (host: string) => void): Promise<Recipe | null> {
  let r: Response;
  try { r = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" }, redirect: "follow", signal: AbortSignal.timeout(9000) }); }
  catch { return null; }
  if (r.status === 403 || r.status === 429) { try { refused?.(new URL(r.url || url).hostname.replace(/^www\./, "")); } catch { /* no host */ } }
  if (!r.ok || !/html/i.test(r.headers.get("content-type") ?? "html")) return null;
  const html = (await r.text().catch(() => "")).slice(0, 4_000_000), page = r.url || url;
  let recipe: any;
  for (const m of html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    let j: any;
    try { j = JSON.parse(m[1].trim()); } catch { try { j = JSON.parse(m[1].replace(/[\u0000-\u001f]+/g, " ")); } catch { continue; } }
    recipe = findRecipe(j);
    if (recipe) break;
  }
  if (!recipe) return null;
  // Footnote marks ("(Note 1)") mean nothing away from the page.
  const tidy = (x: string) => { let t = x.replace(/\(\s*(?:see\s+)?notes?\s*\d*\s*\)/gi, "").replace(/\(\s*[,;]\s*/g, "(").replace(/\s+\)/g, ")"); for (let k = 0; k < 3; k++) t = t.replace(/\(\(([^()]*)\)\)/g, "($1)").replace(/\(([^()]*)\)\)/g, "($1)"); return t.replace(/\(\s*\)/g, "").replace(/\s+([,.])/g, "$1").replace(/\s+/g, " ").trim(); };
  const ingredients = (Array.isArray(recipe.recipeIngredient) ? recipe.recipeIngredient : Array.isArray(recipe.ingredients) ? recipe.ingredients : []).map((x: unknown) => tidy(plain(x))).filter(Boolean).slice(0, 80);
  const steps = stepsOf(recipe.recipeInstructions);
  const title = plain(recipe.name);
  if (!title || ingredients.length < 2 || !steps.length) return null;
  const meta = (p: string) => plain(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]+content=["']([^"']+)["']`, "i").exec(html)?.[1] ?? new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${p}["']`, "i").exec(html)?.[1] ?? "");
  const host = new URL(page).hostname.replace(/^www\./, "");
  const site = meta("og:site_name") || nameOf(recipe.publisher) || host;
  let image = imageOf(recipe.image) || meta("og:image");
  try { if (image) image = new URL(image, page).toString(); } catch { image = ""; }
  const prep = minutesOf(recipe.prepTime), cook = minutesOf(recipe.cookTime);
  const author = nameOf(recipe.author);
  return {
    id: idOf(page), title, image: image.startsWith("https://") ? image : undefined, site: site.slice(0, 60), ...(author && author !== site ? { author: author.slice(0, 60) } : {}), url: page,
    serves: servesOf(recipe.recipeYield), minutes: minutesOf(recipe.totalTime) ?? (prep || cook ? (prep ?? 0) + (cook ?? 0) : undefined), ...(prep ? { prep } : {}), ...(cook ? { cook } : {}),
    ingredients, steps,
  };
}

const cardOf = (r: Recipe, kept: boolean, warns: string[] = [], mild: string[] = []): RecipeCard => ({ id: r.id, title: r.title, image: r.image, site: r.site, url: r.url, minutes: r.minutes, serves: r.serves, ...(kept ? { kept: true } : {}), ...(warns.length ? { warns } : {}), ...(mild.length ? { mild } : {}) });

export class Recipes {
  /** Sites that would not let the hub read their pages (they answer "forbidden"): not asked for again until the hub restarts. */
  private refused = new Set<string>(["foodnetwork.com", "budgetbytes.com"]);
  private saved: Recipe[] = [];
  private food: FoodProfile = { ...FOOD_DEFAULT };
  /** When anything kept changed, so the app knows to read it again. */
  at = 0;
  /** Recipes found lately, by id, so one shown in the chat can be kept with a tap. */
  private found = new Map<string, { r: Recipe; at: number }>();
  /** Pages already shown to each device lately, so "something else" brings something else. */
  private shown = new Map<string, { urls: string[]; at: number }>();
  /** Recipes found lately that contain one of the household's allergies, by device: not shown, but there if the person says "show me anyway". */
  private aside = new Map<string, { recipes: Recipe[]; at: number }>();

  constructor() {
    try { if (existsSync(FILE)) { const j = JSON.parse(readFileSync(FILE, "utf8")); this.saved = Array.isArray(j.recipes) ? j.recipes : []; this.food = { ...FOOD_DEFAULT, ...(j.food ?? {}) }; this.at = Number(j.at) || 0; } }
    catch { /* start empty */ }
  }
  private write() { this.at = Date.now(); writeFileSync(FILE, JSON.stringify({ recipes: this.saved, food: this.food, at: this.at })); }

  all(): Recipe[] { return this.saved; }
  profile(): FoodProfile { return this.food; }
  /** What the hub tells every app in the home's feed. */
  summary(): { count: number; at: number; food: FoodProfile; newest?: { at: number; title: string } } {
    const n = this.saved.reduce<Recipe | undefined>((a, r) => (!a || Date.parse(r.added ?? "") > Date.parse(a.added ?? "") ? r : a), undefined);
    return { count: this.saved.length, at: this.at, food: this.food, ...(n?.added ? { newest: { at: Date.parse(n.added), title: n.title } } : {}) };
  }

  setProfile(p: Partial<FoodProfile>): FoodProfile {
    const words = (x: unknown) => (Array.isArray(x) ? x : typeof x === "string" ? x.split(",") : []).map((w) => String(w).trim().toLowerCase().slice(0, 40)).filter((w) => w && !/^(none|nothing|no)$/.test(w));
    const f = { ...this.food, asked: true };
    if (p.people !== undefined) { const n = Math.round(Number(p.people)); if (n >= 1 && n <= 40) f.people = n; }
    if (p.allergies !== undefined) f.allergies = [...new Set(words(p.allergies))].slice(0, 20);
    if (p.avoid !== undefined) f.avoid = [...new Set(words(p.avoid))].slice(0, 30);
    if (p.units === "us" || p.units === "metric") f.units = p.units;
    this.food = f; this.write();
    return f;
  }

  /** Real recipes for what was asked for, read from their own pages. `device` keeps "something else" from repeating itself. */
  async find(request: string, o: { serves?: number; device?: string; anyway?: boolean }): Promise<{ cards: RecipeCard[]; recipes: Recipe[]; aside: { title: string; contains: string[] }[] }> {
    const ask = request.trim().slice(0, 200);
    if (!ask) throw new RecipeRefusal("Say what kind of dish to look for.");
    for (const [k, v] of this.found) if (Date.now() - v.at > 6 * 3600_000) this.found.delete(k);
    const kept = (x: Recipe) => this.saved.some((s) => s.id === x.id);
    // "Show me anyway": the ones just set aside for an allergy, shown with a warning, without searching again.
    const held = o.device ? this.aside.get(o.device) : undefined;
    if (o.anyway && held && Date.now() - held.at < 30 * 60_000) {
      this.aside.delete(o.device!);
      const pick = held.recipes.slice(0, 5);
      for (const x of pick) this.found.set(x.id, { r: x, at: Date.now() });
      return { cards: pick.map((x) => cardOf(x, kept(x), recipeWarnings(x, this.food.allergies), recipeWarnings(x, this.food.avoid))), recipes: pick, aside: [] };
    }
    const f = this.food, before = (o.device && this.shown.get(o.device)?.at && Date.now() - this.shown.get(o.device)!.at < 2 * 3600_000 ? this.shown.get(o.device)!.urls : []);
    const needs = [f.allergies.length && !o.anyway ? `Nobody may eat: ${f.allergies.join(", ")} (allergies: the recipe must not contain them).` : "", f.avoid.length ? `They would rather not have ${f.avoid.join(", ")}: include several recipes without them, but others are fine too.` : ""].filter(Boolean).join(" ");
    // Up to two searches: a second one when the first found fewer than three pages that really hold a recipe.
    const read: Recipe[] = [], tried: string[] = [];
    for (let round = 0; round < 2 && read.length < 3; round++) {
      const skip = [...before.slice(-12), ...tried.slice(-16)];
      const prompt = `Find 10 different real recipes on the web for: ${ask}.${o.serves ? ` For about ${o.serves} people.` : ""} ${needs}
Each must be a single recipe on its own page (not a collection, list or round-up, not a video only), from a well-known recipe site such as Allrecipes, BBC Good Food, Serious Eats, NYT Cooking, Bon Appétit, Simply Recipes, RecipeTin Eats, Food52, Love and Lemons, Epicurious, Taste of Home, King Arthur Baking, Delish, The Kitchn, Cookie and Kate, Minimalist Baker, Sally's Baking Addiction, Once Upon a Chef. Use several different sites.${this.refused.size ? ` Never these sites: ${[...this.refused].join(", ")}.` : ""}${skip.length ? ` Not these pages: ${skip.join(" ")}` : ""}
Reply with only the full address of each page, one per line, nothing else.`;
      let r: Response;
      try { r = await google(`v1beta/models/${MODEL}:generateContent`, { contents: [{ role: "user", parts: [{ text: prompt }] }], tools: [{ googleSearch: {} }], generationConfig: { temperature: 0.4 + round * 0.3, maxOutputTokens: 2000 } }, { kind: "talk", device: o.device, timeout: 25_000, what: "recipes" }); }
      catch (e) { if (e instanceof CloudLimit) throw e; if (read.length) break; throw new RecipeRefusal("The recipe search could not reach the internet just now."); }
      const j: any = await r.json().catch(() => ({}));
      if (!r.ok) { console.log(`[recipes] search said ${r.status}: ${String(j?.error?.message ?? "").slice(0, 160)}`); if (read.length) break; throw new RecipeRefusal("The recipe search did not answer. Try again in a moment."); }
      const cand = j.candidates?.[0];
      const text = ((cand?.content?.parts ?? []) as any[]).map((p) => p.text ?? "").join("\n");
      const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
      const urls = [...new Set([
        ...[...text.matchAll(/https?:\/\/[^\s<>"')\]]+/g)].map((m) => m[0].replace(/[.,;]+$/, "")),
        ...((cand?.groundingMetadata?.groundingChunks ?? []) as any[]).map((c) => c?.web?.uri).filter(Boolean),
      ])].filter((u) => !before.includes(u) && !tried.includes(u) && !this.refused.has(hostOf(u))).slice(0, 14);
      tried.push(...urls);
      // Read the pages, a few at a time; keep the ones that really hold a recipe, once each.
      for (let i = 0; i < urls.length && read.length < 7; i += 7) {
        const got = await Promise.all(urls.slice(i, i + 7).map((u) => readPage(u, (host) => this.refused.add(host))));
        for (const x of got) if (x && !read.some((y) => y.id === x.id || y.title.toLowerCase() === x.title.toLowerCase())) read.push(x);
      }
      console.log(`[recipes] "${ask}" search ${round + 1}: ${urls.length} pages, ${read.length} recipes so far`);
    }
    const urls = tried;
    // An allergy is a rule: a recipe that contains one is not offered at all.
    // Shown anyway when asked; otherwise held back, and the host is told what was held back and why.
    const fresh = read.filter((x) => !before.includes(x.url));
    // Foods they would rather not have do not hold a recipe back: the ones without them simply come first.
    const softly = (x: Recipe) => recipeWarnings(x, f.avoid).length;
    const safe = (o.anyway ? fresh : fresh.filter((x) => !recipeWarnings(x, f.allergies).length)).sort((a, b) => softly(a) - softly(b));
    const unsafe = o.anyway ? [] : fresh.filter((x) => recipeWarnings(x, f.allergies).length);
    if (o.device) { if (unsafe.length) this.aside.set(o.device, { recipes: unsafe, at: Date.now() }); else this.aside.delete(o.device); }
    // Five at most, and no more than two from one site while others are on offer.
    const pick: Recipe[] = [], per = new Map<string, number>();
    for (const x of safe) if (pick.length < 5 && (per.get(x.site) ?? 0) < 2) { pick.push(x); per.set(x.site, (per.get(x.site) ?? 0) + 1); }
    for (const x of safe) if (pick.length < 5 && !pick.includes(x)) pick.push(x);
    for (const x of pick) this.found.set(x.id, { r: x, at: Date.now() });
    if (o.device) this.shown.set(o.device, { urls: [...before, ...pick.map((x) => x.url), ...urls].slice(-60), at: Date.now() });
    console.log(`[recipes] "${ask}": ${urls.length} pages, ${read.length} recipes, ${unsafe.length} set aside for allergies, ${pick.length} offered`);
    return { cards: pick.map((x) => cardOf(x, kept(x), recipeWarnings(x, f.allergies), recipeWarnings(x, f.avoid))), recipes: pick, aside: unsafe.slice(0, 6).map((x) => ({ title: x.title, contains: recipeWarnings(x, f.allergies) })) };
  }

  /** A recipe found lately, kept for good. Its picture is copied onto the hub. */
  async keep(id: string, by: string): Promise<Recipe> {
    const have = this.saved.find((x) => x.id === id);
    if (have) return have;
    const f = this.found.get(id)?.r;
    if (!f) throw new RecipeRefusal("That recipe is no longer to hand. Ask for it again.");
    const r: Recipe = { ...f, added: new Date().toISOString(), by };
    if (f.image) {
      try {
        const p = await fetch(f.image, { headers: { "User-Agent": UA, Accept: "image/*" }, signal: AbortSignal.timeout(12_000) });
        const type = p.headers.get("content-type") ?? "";
        const bytes = p.ok && /^image\//.test(type) ? Buffer.from(await p.arrayBuffer()) : null;
        if (bytes && bytes.length < 8_000_000) { mkdirSync(PICTURES, { recursive: true }); writeFileSync(join(PICTURES, id), bytes); writeFileSync(join(PICTURES, `${id}.type`), type); r.image = `/api/recipes/${id}/image`; }
      } catch { /* the page's own picture is used */ }
    }
    this.saved.unshift(r); this.write();
    return r;
  }
  /** A recipe kept, or one found lately and not kept (yet). */
  get(id: string): { r: Recipe; kept: boolean } | undefined {
    const k = this.saved.find((x) => x.id === id);
    if (k) return { r: k, kept: true };
    const f = this.found.get(id)?.r;
    return f ? { r: f, kept: false } : undefined;
  }
  remove(id: string): string | undefined {
    const r = this.saved.find((x) => x.id === id);
    if (!r) return undefined;
    this.saved = this.saved.filter((x) => x.id !== id);
    rmSync(join(PICTURES, id), { force: true }); rmSync(join(PICTURES, `${id}.type`), { force: true });
    this.write();
    return r.title;
  }
  picture(id: string): { bytes: Buffer; type: string } | null {
    if (!/^[a-f0-9]{12}$/.test(id) || !existsSync(join(PICTURES, id))) return null;
    let type = "image/jpeg"; try { type = readFileSync(join(PICTURES, `${id}.type`), "utf8") || type; } catch { /* jpeg */ }
    return { bytes: readFileSync(join(PICTURES, id)), type };
  }
}

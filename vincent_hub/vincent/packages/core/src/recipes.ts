/**
 * Recipes: what the household keeps, what it eats, and the kitchen arithmetic both the hub and the app need.
 *
 * A recipe is only ever one read off a real page on the web (its credit and link travel with it); nothing here
 * makes one up. Amounts are scaled the way a cook would write them ("⅓ cup", never 0.333 cups; "2 eggs", never 1.7),
 * and turned into the household's own measures.
 */

export interface Recipe {
  id: string;
  title: string;
  /** The hub's own copy of the picture once kept ("/api/recipes/<id>/image"), or the page's own until then. */
  image?: string;
  /** Where it came from, for the credit line: the site's name, its author when given, and the page itself. */
  site: string;
  author?: string;
  url: string;
  /** How many it serves as written. */
  serves: number;
  /** Minutes, when the page says. */
  minutes?: number;
  prep?: number;
  cook?: number;
  ingredients: string[];
  steps: string[];
  /** When it was kept, and by whom. */
  added?: string;
  by?: string;
}

/** A recipe as shown in the chat: enough for a card. */
export interface RecipeCard {
  id: string;
  title: string;
  image?: string;
  site: string;
  url: string;
  minutes?: number;
  serves: number;
  /** Already among the household's recipes. */
  kept?: boolean;
  /** The household's allergies it contains, when it was shown anyway. */
  warns?: string[];
  /** Foods the household would rather not have, that it contains: still offered, marked. */
  mild?: string[];
}

/** What the household eats. Allergies are rules; "avoid" is taste. */
export interface FoodProfile {
  /** How many the household usually cooks for. */
  people?: number;
  allergies: string[];
  avoid: string[];
  units: "us" | "metric";
  /** The host has asked about this at least once, so it does not ask again. */
  asked?: boolean;
}
export const FOOD_DEFAULT: FoodProfile = { allergies: [], avoid: [], units: "us" };

/** The allergies offered as one tap, and the words in an ingredient that give each away. */
export const ALLERGENS: { id: string; name: string; words: string[] }[] = [
  { id: "peanuts", name: "Peanuts", words: ["peanut", "groundnut", "satay"] },
  { id: "tree nuts", name: "Tree nuts", words: ["almond", "walnut", "pecan", "cashew", "pistachio", "hazelnut", "macadamia", "brazil nut", "pine nut", "praline", "marzipan", "nutella", "frangipane"] },
  { id: "shellfish", name: "Shellfish", words: ["shrimp", "prawn", "crab", "lobster", "scallop", "clam", "mussel", "oyster", "crayfish", "langoustine", "shellfish"] },
  { id: "fish", name: "Fish", words: ["fish", "salmon", "tuna", "cod", "anchov", "sardine", "halibut", "trout", "haddock", "mackerel", "tilapia", "bass", "worcestershire"] },
  { id: "dairy", name: "Dairy", words: ["milk", "butter", "cheese", "cream", "yogurt", "yoghurt", "parmesan", "mozzarella", "cheddar", "ricotta", "feta", "ghee", "buttermilk", "creme fraiche", "crème fraîche", "mascarpone", "whey"] },
  { id: "eggs", name: "Eggs", words: ["egg", "mayonnaise", "mayo", "meringue", "aioli"] },
  { id: "gluten", name: "Gluten", words: ["flour", "wheat", "bread", "pasta", "spaghetti", "noodle", "couscous", "barley", "rye", "semolina", "breadcrumb", "panko", "soy sauce", "tortilla", "pastry", "cracker", "bulgur", "farro", "beer", "orzo", "macaroni", "lasagna", "lasagne", "pita", "bun", "biscuit"] },
  { id: "soy", name: "Soy", words: ["soy", "tofu", "edamame", "miso", "tempeh", "tamari"] },
  { id: "sesame", name: "Sesame", words: ["sesame", "tahini"] },
];

const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The words that give an allergy away: the known ones for a common allergy, else the allergy's own words. */
function wordsFor(allergy: string): string[] {
  const a = allergy.trim().toLowerCase();
  const known = ALLERGENS.find((x) => x.id === a || x.name.toLowerCase() === a || (a.length > 3 && x.id.startsWith(a.replace(/s$/, ""))));
  if (known) return known.words;
  return a ? [a.replace(/s$/, "")] : [];
}
/** "Gluten-free" and "dairy-free" read as gluten and dairy. Nothing is matched inside "free" words. */
const FREE = /\b(gluten|dairy|egg|nut|soy|sesame|lactose)[- ]free\b/gi;

/** What a "free" word clears: "gluten-free flour" holds no gluten, "dairy-free butter" no dairy. */
const CLEARS: Record<string, string[]> = { gluten: ["gluten"], dairy: ["dairy"], lactose: ["dairy"], egg: ["eggs"], nut: ["peanuts", "tree nuts"], soy: ["soy"], sesame: ["sesame"] };
const idOf = (allergy: string) => { const a = allergy.trim().toLowerCase(); return ALLERGENS.find((x) => x.id === a || x.name.toLowerCase() === a || (a.length > 3 && x.id.startsWith(a.replace(/s$/, ""))))?.id ?? a; };

/** Which of the household's allergies this line seems to hold. A word alone is matched, so "eggplant" is not egg.
 *  A line that says it is free of something ("Gluten-Free Measure for Measure Flour") is never marked for it. */
export function allergensIn(line: string, allergies: string[]): string[] {
  const lower = line.toLowerCase();
  const cleared = new Set([...lower.matchAll(FREE)].flatMap((m) => CLEARS[m[1]] ?? []));
  const text = ` ${lower.replace(FREE, " ")} `;
  return allergies.filter((a) => !cleared.has(idOf(a)) && wordsFor(a).some((w) => new RegExp(`(?<![a-z])${esc(w)}(?:s|es)?(?![a-z])`).test(text)));
}
/** Every allergy a whole recipe touches. */
export function recipeWarnings(r: { title: string; ingredients: string[] }, allergies: string[]): string[] {
  return allergies.filter((a) => [r.title, ...r.ingredients].some((l) => allergensIn(l, [a]).length));
}

// ── Amounts ──
const UNICODE: Record<string, number> = { "½": 1 / 2, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 1 / 4, "¾": 3 / 4, "⅛": 1 / 8, "⅜": 3 / 8, "⅝": 5 / 8, "⅞": 7 / 8, "⅕": 1 / 5, "⅖": 2 / 5, "⅗": 3 / 5, "⅘": 4 / 5, "⅙": 1 / 6, "⅚": 5 / 6 };
const FRAC = "½⅓⅔¼¾⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚";
const NUM = `(?:\\d+\\s+\\d+\\s*/\\s*\\d+|\\d+\\s*[${FRAC}]|\\d+\\s*/\\s*\\d+|\\d+(?:[.,]\\d+)?|[${FRAC}])`;
const AMOUNT = new RegExp(`^\\s*(${NUM})(?:\\s*(?:-|–|to)\\s*(${NUM}))?`);

function numberOf(s: string): number {
  s = s.trim().replace(",", ".");
  let m = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  m = new RegExp(`^(\\d+)\\s*([${FRAC}])$`).exec(s);
  if (m) return Number(m[1]) + UNICODE[m[2]];
  m = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (m) return Number(m[1]) / Number(m[2]);
  if (UNICODE[s] !== undefined) return UNICODE[s];
  return Number(s);
}

/** Units, by every way a page writes them. `kind` says how a scaled amount is rounded. */
interface Unit { id: string; one: string; many: string; kind: "volume" | "weight" | "count" | "metric" }
const UNITS: { re: RegExp; u: Unit }[] = [
  { re: /^(cups?|c\.)(?![a-z])/i, u: { id: "cup", one: "cup", many: "cups", kind: "volume" } },
  { re: /^(tablespoons?|tbsps?\.?|tbs\.?|T)(?![a-z])/, u: { id: "tbsp", one: "tablespoon", many: "tablespoons", kind: "volume" } },
  { re: /^(teaspoons?|tsps?\.?|t)(?![a-z])/, u: { id: "tsp", one: "teaspoon", many: "teaspoons", kind: "volume" } },
  { re: /^(fluid ounces?|fl\.? ?oz\.?)(?![a-z])/i, u: { id: "floz", one: "fl oz", many: "fl oz", kind: "volume" } },
  { re: /^(ounces?|oz\.?)(?![a-z])/i, u: { id: "oz", one: "ounce", many: "ounces", kind: "weight" } },
  { re: /^(pounds?|lbs?\.?)(?![a-z])/i, u: { id: "lb", one: "pound", many: "pounds", kind: "weight" } },
  { re: /^(pints?|pt\.?)(?![a-z])/i, u: { id: "pint", one: "pint", many: "pints", kind: "volume" } },
  { re: /^(quarts?|qt\.?)(?![a-z])/i, u: { id: "quart", one: "quart", many: "quarts", kind: "volume" } },
  { re: /^(grams?|grammes?|g)(?![a-z])/i, u: { id: "g", one: "g", many: "g", kind: "metric" } },
  { re: /^(kilograms?|kilos?|kg)(?![a-z])/i, u: { id: "kg", one: "kg", many: "kg", kind: "metric" } },
  { re: /^(millilit(?:er|re)s?|ml)(?![a-z])/i, u: { id: "ml", one: "ml", many: "ml", kind: "metric" } },
  { re: /^(lit(?:er|re)s?|l)(?![a-z])/i, u: { id: "l", one: "liter", many: "liters", kind: "metric" } },
  { re: /^(cloves?|cans?|tins?|slices?|sticks?|pinch(?:es)?|dash(?:es)?|bunch(?:es)?|sprigs?|heads?|stalks?|packages?|packets?|jars?|bags?|handfuls?|pieces?|fillets?|breasts?|thighs?|eggs?|leaves|leaf|sheets?|strips?|knobs?|bottles?|boxes?|envelopes?|links?|ears?|bulbs?|loaf|loaves|rashers?|wedges?)(?![a-z])/i, u: { id: "count", one: "", many: "", kind: "count" } },
];

/** A line of a recipe taken apart: its amount (two for a range), its unit and the rest. */
export interface Parsed { amount?: number; to?: number; unit?: Unit; unitText: string; rest: string }
export function parseLine(line: string): Parsed {
  const m = AMOUNT.exec(line);
  if (!m) return { unitText: "", rest: line.trim() };
  const amount = numberOf(m[1]), to = m[2] ? numberOf(m[2]) : undefined;
  let after = line.slice(m[0].length);
  const space = /^\s*/.exec(after)![0];
  after = after.slice(space.length);
  for (const { re, u } of UNITS) {
    const um = re.exec(after);
    if (um) return { amount, to, unit: u, unitText: um[0], rest: after.slice(um[0].length).replace(/^\.?\s*/, "") };
  }
  return { amount, to, unitText: "", rest: after };
}

const NICE: [number, string][] = [[0, ""], [1 / 8, "⅛"], [1 / 4, "¼"], [1 / 3, "⅓"], [1 / 2, "½"], [2 / 3, "⅔"], [3 / 4, "¾"], [1, ""]];
/** An amount as a cook writes it: whole numbers and the fractions on a measuring cup. */
export function kitchenNumber(n: number, kind: Unit["kind"] | "none" = "volume"): string {
  if (!(n > 0)) return "0";
  if (kind === "metric") return String(n >= 100 ? Math.round(n / 5) * 5 : n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);
  if (kind === "count" || kind === "none") {
    // Things that come whole: halves while small, whole ones after.
    const half = n < 2 ? Math.max(0.5, Math.round(n * 2) / 2) : Math.round(n);
    n = half;
  }
  if (n >= 10 && kind !== "weight") return String(Math.round(n));
  let whole = Math.floor(n), frac = n - whole, best = NICE[0];
  for (const x of NICE) if (Math.abs(frac - x[0]) < Math.abs(frac - best[0])) best = x;
  if (best[0] === 1) { whole += 1; best = NICE[0]; }
  if (!whole && !best[1]) return kind === "count" || kind === "none" ? "½" : "⅛";
  return `${whole || ""}${best[1]}` || "0";
}

/** The unit's word, one or many, keeping how the page wrote it when the count does not change that. */
function unitWord(p: Parsed, n: number): string {
  if (!p.unit || p.unit.kind === "count") {
    if (!p.unitText) return "";
    const t = p.unitText;
    if (n <= 1 && /[^s]s$/i.test(t) && !/(leaves|loaves|es)$/i.test(t)) return t.slice(0, -1);
    if (n > 1 && !/s$/i.test(t) && !/(leaf|loaf|ch|sh)$/i.test(t)) return `${t}s`;
    if (n > 1 && /(ch|sh)$/i.test(t)) return `${t}es`;
    return t;
  }
  // Abbreviations the page used stay abbreviations.
  if (p.unitText.length <= 5 && !/^cups?$/i.test(p.unitText)) return p.unitText.replace(/s$/, "") + (p.unitText.endsWith("s") && n > 1 ? "s" : "");
  return n > 1 ? p.unit.many : p.unit.one;
}

/** Measures turned into the other system, for weights and volumes that cooks there would weigh or measure differently. */
function convert(amount: number, u: Unit, to: "us" | "metric"): { amount: number; unit: Unit } | null {
  const ML: Record<string, number> = { cup: 240, floz: 30, pint: 473, quart: 946 };
  const G: Record<string, number> = { oz: 28.35, lb: 453.6 };
  const metric = (id: string) => UNITS.find((x) => x.u.id === id)!.u;
  if (to === "metric") {
    if (ML[u.id]) { const ml = amount * ML[u.id]; return ml >= 1000 ? { amount: ml / 1000, unit: metric("l") } : { amount: ml, unit: metric("ml") }; }
    if (G[u.id]) { const g = amount * G[u.id]; return g >= 1000 ? { amount: g / 1000, unit: metric("kg") } : { amount: g, unit: metric("g") }; }
    return null;
  }
  if (u.id === "g" || u.id === "kg") { const g = amount * (u.id === "kg" ? 1000 : 1); return g >= 450 ? { amount: g / 453.6, unit: metric("lb") } : { amount: g / 28.35, unit: metric("oz") }; }
  if (u.id === "ml" || u.id === "l") {
    const ml = amount * (u.id === "l" ? 1000 : 1);
    if (ml >= 55) return { amount: ml / 240, unit: metric("cup") };
    if (ml >= 14) return { amount: ml / 15, unit: metric("tbsp") };
    return { amount: ml / 5, unit: metric("tsp") };
  }
  return null;
}

/** The number as it will be shown, for choosing "cup" or "cups". */
const shown = (n: number, kind: Unit["kind"] | "none") => numberOf(kitchenNumber(n, kind)) || 0;
/** "large egg" or "large eggs", "onion" or "onions": the thing itself, one or many, when no unit carries the count. */
function noun(rest: string, n: number): string {
  return rest.replace(/^([^,(;]*?[a-z])(\s*[,(;]|$)/i, (all, head: string, tail: string) => {
    const words = head.split(" "), last = words[words.length - 1];
    if (/^(salt|pepper|garlic|water|oil|flour|sugar|rice|butter|cheese|milk|cream|juice)$/i.test(last)) return all;
    let w = last;
    if (n > 1 && !/s$/i.test(w)) w = /(ch|sh|x)$/i.test(w) ? `${w}es` : /[^aeiou]y$/i.test(w) ? `${w.slice(0, -1)}ies` : /[^aeiou]o$/i.test(w) && /tomato|potato/i.test(w) ? `${w}es` : `${w}s`;
    else if (n <= 1 && /[^s]s$/i.test(w)) w = /ies$/i.test(w) ? `${w.slice(0, -3)}y` : /(toes|ches|shes|xes)$/i.test(w) ? w.slice(0, -2) : w.slice(0, -1);
    return [...words.slice(0, -1), w].join(" ") + tail;
  });
}

/** One line, scaled by `factor` and written in the household's measures. Lines with no amount are left as they are. */
export function scaleLine(line: string, factor: number, units: "us" | "metric" = "us"): string {
  const p = parseLine(line);
  if (p.amount === undefined) return line.trim();
  let a = p.amount * factor, b = p.to !== undefined ? p.to * factor : undefined, unit = p.unit, word: string;
  // A line that already gives both measures ("400g / 14oz", "250 ml (1 cup)") is left in the page's own words: only scaled.
  const both = /^\s*\/\s*\d/.test(p.rest) || /\(\s*~?\s*\d[\d.,/ ]*\s*(g|kg|ml|l|oz|ounces?|lbs?|pounds?|cups?|tbsp|tsp)\b/i.test(p.rest);
  const conv = unit && unit.kind !== "count" && !both ? convert(a, unit, units) : null;
  if (conv) {
    const ratio = conv.amount / a;
    a = conv.amount; if (b !== undefined) b *= ratio; unit = conv.unit;
    word = shown(b ?? a, unit.kind) > 1 ? unit.many : unit.one;
  } else word = unitWord(p, shown(b ?? a, unit ? unit.kind : "none"));
  const kind = !unit ? "none" : unit.kind;
  const amount = `${kitchenNumber(a, kind)}${b !== undefined ? `–${kitchenNumber(b, kind)}` : ""}`;
  // The other measure after a slash ("400g / 14oz") is scaled with the first.
  const alt = factor === 1 ? p.rest : p.rest.replace(new RegExp(`^(\\s*\\/\\s*)(${NUM})(\\s*)`), (all, sl, n, sp) => { const q = parseLine(`${n}${sp}${p.rest.slice(all.length)}`); return `${sl}${kitchenNumber(numberOf(n) * factor, q.unit?.kind ?? "none")}${sp}`; });
  // So is an equivalent in brackets after a measure ("250 ml (1 cup) milk"); one after a count is the size of each ("2 (14 ounce) cans") and is not.
  const alt2 = factor === 1 || !p.unit || p.unit.kind === "count" ? alt : alt.replace(new RegExp(`^\\(\\s*(~?\\s*)(${NUM})(\\s*)([^)]*)\\)`), (all, til, n, sp, u) => { const q = parseLine(`${n} ${u}`); if (!q.unit || q.unit.kind === "count" || /each/i.test(u)) return all; const v = kitchenNumber(numberOf(n) * factor, q.unit.kind); return `(${til}${v}${sp}${numberOf(v) > 1 ? u.replace(/^(cup|pound|ounce|tablespoon|teaspoon|pint|quart|litre|liter)\b/i, "$1s") : u.replace(/^(cups|pounds|ounces|tablespoons|teaspoons|pints|quarts|litres|liters)\b/i, (w: string) => w.slice(0, -1))})`; });
  const rest = !unit ? noun(alt2, shown(b ?? a, "none")) : alt2;
  return `${amount}${word ? ` ${word}` : ""}${rest ? ` ${rest}` : ""}`.replace(/\s+/g, " ").trim();
}

/** Oven temperatures in a step, given in the household's own scale too. */
export function stepInUnits(step: string, units: "us" | "metric"): string {
  // "180°C", "180 C", "180C", "180 degrees C", "180C fan": an oven (or air fryer) temperature. Only 2-3 digit numbers in an
  // oven's range, so "4 C" (cups) is never read as one.
  if (units === "metric") return usWords(step, false).replace(/\b(\d{3})\s*(?:°|º|degrees?\s*)?\s*F(?:ahrenheit)?\b/g, (all, f) => (Number(f) >= 200 && Number(f) <= 550 ? `${Math.round(((Number(f) - 32) * 5) / 9 / 5) * 5}°C` : all));
  return usWords(step, true).replace(/\b(\d{2,3})\s*(?:°|º|degrees?\s*)?\s*C(?:elsius)?\b/g, (all, c) => (Number(c) >= 90 && Number(c) <= 290 ? `${Math.round(((Number(c) * 9) / 5 + 32) / 25) * 25}°F` : all));
}

/** British cooking words, in the American a US home uses ("mangetout" is snow peas there). */
const US_WORDS: [RegExp, string][] = [
  [/\bmangetout\b/gi, "snow peas"], [/\bcoriander leaves\b/gi, "cilantro"], [/(?<!ground )\bcoriander\b(?!\s*(seeds?|powder))/gi, "cilantro"],
  [/\bcourgettes?\b/gi, "zucchini"], [/\baubergines?\b/gi, "eggplant"], [/\bspring onions?\b/gi, "green onions"], [/\brocket\b/gi, "arugula"],
  [/\bdouble cream\b/gi, "heavy cream"], [/\bsingle cream\b/gi, "light cream"], [/\bcaster sugar\b/gi, "superfine sugar"], [/\bicing sugar\b/gi, "powdered sugar"],
  [/\bplain flour\b/gi, "all-purpose flour"], [/\bself-raising flour\b/gi, "self-rising flour"], [/\bstrong white bread flour\b/gi, "bread flour"], [/\bbicarbonate of soda\b/gi, "baking soda"], [/\bcornflour\b/gi, "cornstarch"],
  [/\bking prawns\b/gi, "jumbo shrimp"], [/\bprawns?\b/gi, "shrimp"], [/\bminced (beef|pork|lamb|chicken|turkey)\b/gi, "ground $1"], [/\b(beef|pork|lamb|chicken|turkey) mince\b/gi, "ground $1"],
  [/\btomato pur[eé]e\b/gi, "tomato paste"], [/\bbeetroots?\b/gi, "beets"], [/\bswede\b/gi, "rutabaga"], [/\bbroad beans\b/gi, "fava beans"],
  [/\bstock cubes?\b/gi, "bouillon cubes"], [/\bkitchen paper\b/gi, "paper towels"], [/\bcling ?film\b/gi, "plastic wrap"], [/\bbaking paper\b/gi, "parchment paper"], [/\btin foil\b/gi, "aluminum foil"],
  [/\b(a|the|large|small|roasting|baking) tin\b/gi, "$1 pan"], [/\bchilli\b/gi, "chili"], [/\bflavour(ed|ful|ing|s)?\b/gi, "flavor$1"], [/\bcolour(ed|ful|ing|s)?\b/gi, "color$1"], [/\bfavourite(s)?\b/gi, "favorite$1"], [/\bsavoury\b/gi, "savory"], [/\bcentre(s|d)?\b/gi, "center$1"], [/\blitres?\b/gi, "liter"], [/\bgrey\b/gi, "gray"], [/\baluminium\b/gi, "aluminum"], [/\bcarameli[sz]ed?\b/gi, "caramelized"], [/\bcosy\b/gi, "cozy"], [/\bmoulds?\b/gi, "mold"], [/\bcheques?\b/gi, "check"], [/\bchillies\b/gi, "chilies"], [/\byoghurt\b/gi, "yogurt"], [/\bstreaky bacon\b/gi, "bacon"], [/\bgammon\b/gi, "ham"],
];
/** A line in American kitchen words (when `us`), and with fractions a page lost put back ("41/2oz" was "4½oz"). */
export function usWords(text: string, us: boolean): string {
  let t = text.replace(/(\d)(1\/2|1\/4|3\/4)(?=\s*(oz|in|lb|cups?|tsp|tbsp|g\b))/g, (all, d, f) => `${d}${f === "1/2" ? "½" : f === "1/4" ? "¼" : "¾"}`);
  if (!us) return t;
  for (const [re, to] of US_WORDS) t = t.replace(re, (m, ...g) => { const out = to.replace(/\$(\d)/g, (x, n) => g[Number(n) - 1] ?? ""); return m[0] === m[0].toUpperCase() && m[0] !== m[0].toLowerCase() ? out[0].toUpperCase() + out.slice(1) : out; });
  // "Plain flour (all-purpose flour)" becomes "all-purpose flour (all-purpose flour)": once is enough.
  return t.replace(/\b([a-z][a-z-]*(?: [a-z-]+){0,3}) \(\1\)/gi, "$1");
}

// ── Shopping ──
const PREP = /\b(chopped|diced|minced|sliced|grated|shredded|crushed|peeled|finely|roughly|thinly|freshly|fresh|large|small|medium|extra[- ]virgin|ripe|boneless|skinless|softened|melted|room temperature|cold|warm|packed|heaping|level|about|approximately|plus more|to taste|for serving|optional|divided)\b/gi;
/** What a line is for the shopping list ("2 cups chopped onions, divided" → "onion"), to tell when two lines are the same thing. */
export function ingredientName(line: string): string {
  const p = parseLine(line);
  let s = (p.rest || (p.unit?.kind === "count" ? p.unitText : "")).toLowerCase();
  s = s.replace(/\([^)]*\)/g, " ").split(/[,;]| for | to /)[0];
  s = s.replace(/^of\s+/, "").replace(PREP, " ").replace(/[^a-z\s-]/g, " ").replace(/\s+/g, " ").trim();
  return s.replace(/(oes|ies|s)$/, (m) => (m === "ies" ? "y" : m === "oes" ? "o" : "")).trim();
}

/** Two lines for the same thing, joined when they can be ("1 onion" + "2 onions" → "3 onions"); null when they cannot. */
export function combineLines(a: string, b: string): string | null {
  const pa = parseLine(a), pb = parseLine(b);
  if (ingredientName(a) !== ingredientName(b) || !ingredientName(a)) return null;
  if (pa.amount === undefined && pb.amount === undefined) return a.trim();
  if (pa.amount === undefined || pb.amount === undefined || pa.to !== undefined || pb.to !== undefined) return null;
  if ((pa.unit?.id ?? "") !== (pb.unit?.id ?? "")) return null;
  if (pa.unit?.kind === "count" && pa.unitText.toLowerCase().replace(/s$/, "") !== pb.unitText.toLowerCase().replace(/s$/, "")) return null;
  const n = pa.amount + pb.amount, kind = !pa.unit ? "none" : pa.unit.kind;
  const word = unitWord(pa, n);
  const rest = pa.amount >= pb.amount ? pa.rest : pb.rest;
  const plural = !word ? noun(rest, n) : rest;
  return `${kitchenNumber(n, kind)}${word ? ` ${word}` : ""} ${plural}`.replace(/\s+/g, " ").trim();
}

/**
 * Lines added to the shopping list, combined with what is already there ("1 onion" + "2 onions" = "3 onions").
 * `open` is what the list holds now. Answers what to rename and what to add.
 */
export function shoppingPlan(open: { uid: string; text: string }[], lines: string[]): { rename: { uid: string; text: string }[]; add: string[] } {
  const now = open.map((x) => ({ ...x })), rename = new Map<string, string>(), add: string[] = [];
  for (const raw of lines.map((l) => l.trim()).filter(Boolean)) {
    const name = ingredientName(raw);
    const same = name ? now.find((x) => ingredientName(x.text) === name) : undefined;
    const joined = same ? combineLines(same.text, raw) : null;
    if (same && joined) { same.text = joined; if (same.uid.startsWith("new:")) add[Number(same.uid.slice(4))] = joined; else rename.set(same.uid, joined); continue; }
    // Already on the list with no amount ("Milk"), or with one the new line cannot be added to: once is enough.
    if (same && (!/\d/.test(same.text) || !/\d/.test(raw))) continue;
    now.push({ uid: `new:${add.length}`, text: raw }); add.push(raw);
  }
  return { rename: [...rename].map(([uid, text]) => ({ uid, text })), add };
}

/** "45 min", "1 hr 20 min". */
export function minutesWords(m?: number): string {
  if (!m || m <= 0) return "";
  const h = Math.floor(m / 60), r = Math.round(m % 60);
  return h ? `${h} hr${r ? ` ${r} min` : ""}` : `${r} min`;
}

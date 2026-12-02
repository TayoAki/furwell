/**
 * Bakery math shared by the API and the apps: units, recipe costing, price suggestions, menu options with blocked
 * combinations, bake-day scaling, label text and cottage food presets. Money in cents (fractions allowed while
 * costing, rounded at the end).
 */

/* ------------------------------------ units ------------------------------------ */

export type Dim = "mass" | "volume" | "count";
/** Base units: grams, millilitres, pieces. */
export const UNITS: Record<string, { dim: Dim; base: number; label: string }> = {
  g: { dim: "mass", base: 1, label: "g" },
  kg: { dim: "mass", base: 1000, label: "kg" },
  oz: { dim: "mass", base: 28.3495, label: "oz" },
  lb: { dim: "mass", base: 453.592, label: "lb" },
  ml: { dim: "volume", base: 1, label: "ml" },
  l: { dim: "volume", base: 1000, label: "L" },
  tsp: { dim: "volume", base: 4.92892, label: "tsp" },
  tbsp: { dim: "volume", base: 14.7868, label: "tbsp" },
  cup: { dim: "volume", base: 236.588, label: "cup" },
  fl_oz: { dim: "volume", base: 29.5735, label: "fl oz" },
  each: { dim: "count", base: 1, label: "each" },
  dozen: { dim: "count", base: 12, label: "dozen" },
};
export const UNIT_KEYS = Object.keys(UNITS);
const CUP_ML = 236.588;

/** Converts between units. Mass ↔ volume needs the ingredient's grams per cup. Returns null when it can't. */
export function convert(qty: number, from: string, to: string, gramsPerCup?: number | null): number | null {
  const a = UNITS[from], b = UNITS[to];
  if (!a || !b) return null;
  const base = qty * a.base;
  if (a.dim === b.dim) return base / b.base;
  if (!gramsPerCup) return null;
  if (a.dim === "volume" && b.dim === "mass") return (base / CUP_ML) * gramsPerCup / b.base;
  if (a.dim === "mass" && b.dim === "volume") return (base / gramsPerCup) * CUP_ML / b.base;
  return null;
}

/* ---------------------------------- costing ---------------------------------- */

export interface Ingredient { id: string; name: string; purchaseQty: number; purchaseUnit: string; purchasePrice: number; gramsPerCup?: number | null; allergens: string[] }
export interface RecipeLine { ingredientId?: string | null; recipeId?: string | null; qty: number; unit: string }
export interface Recipe { id: string; name: string; yieldQty: number; yieldUnit: string; laborMin: number; lines: RecipeLine[] }

export interface RecipeCost {
  /** Cents for one batch. */
  cost: number;
  laborMin: number;
  /** Grams in one batch, for ingredient order on labels (volumes without a density count as their ml). */
  grams: number;
  /** Per ingredient, for one batch: quantity in the ingredient's purchase unit, grams and cost. */
  parts: { ingredientId: string; qty: number; grams: number; cost: number }[];
  allergens: string[];
  /** Lines that couldn't be costed (unit mismatch with no density, missing ingredient, or a loop). */
  problems: string[];
}

/** Costs one batch of a recipe, following sub-recipes (a frosting used in several cakes). */
export function costRecipe(id: string, ings: Map<string, Ingredient>, recipes: Map<string, Recipe>, seen: string[] = []): RecipeCost {
  const r = recipes.get(id);
  const out: RecipeCost = { cost: 0, laborMin: 0, grams: 0, parts: [], allergens: [], problems: [] };
  if (!r) { out.problems.push("Missing recipe"); return out; }
  if (seen.includes(id)) { out.problems.push(`${r.name} uses itself`); return out; }
  out.laborMin = r.laborMin;
  const allergens = new Set<string>();
  for (const l of r.lines) {
    if (l.ingredientId) {
      const ing = ings.get(l.ingredientId);
      if (!ing) { out.problems.push("Missing ingredient"); continue; }
      const inPurchase = convert(l.qty, l.unit, ing.purchaseUnit, ing.gramsPerCup);
      if (inPurchase == null) { out.problems.push(`${ing.name}: can't turn ${l.unit} into ${ing.purchaseUnit}${UNITS[l.unit]?.dim !== UNITS[ing.purchaseUnit]?.dim ? " (add grams per cup)" : ""}`); continue; }
      const cost = ing.purchaseQty > 0 ? (inPurchase / ing.purchaseQty) * ing.purchasePrice : 0;
      const grams = convert(l.qty, l.unit, "g", ing.gramsPerCup) ?? (UNITS[l.unit]?.dim === "volume" ? l.qty * UNITS[l.unit]!.base : 0);
      out.cost += cost;
      out.grams += grams;
      const prev = out.parts.find((p) => p.ingredientId === ing.id);
      if (prev) { prev.qty += inPurchase; prev.grams += grams; prev.cost += cost; } else out.parts.push({ ingredientId: ing.id, qty: inPurchase, grams, cost });
      ing.allergens.forEach((a) => allergens.add(a));
    } else if (l.recipeId) {
      const sub = recipes.get(l.recipeId);
      if (!sub) { out.problems.push("Missing sub-recipe"); continue; }
      const inner = costRecipe(sub.id, ings, recipes, [...seen, id]);
      // How many batches of the sub-recipe this line uses.
      const batches = l.unit === "batch" ? l.qty : (convert(l.qty, l.unit, sub.yieldUnit) ?? (l.unit === sub.yieldUnit ? l.qty : null));
      if (batches == null || sub.yieldQty <= 0) { out.problems.push(`${sub.name}: use "batch" or ${sub.yieldUnit}`); continue; }
      const k = l.unit === "batch" ? batches : batches / sub.yieldQty;
      out.cost += inner.cost * k;
      out.grams += inner.grams * k;
      out.laborMin += inner.laborMin * k;
      for (const p of inner.parts) {
        const prev = out.parts.find((x) => x.ingredientId === p.ingredientId);
        if (prev) { prev.qty += p.qty * k; prev.grams += p.grams * k; prev.cost += p.cost * k; } else out.parts.push({ ingredientId: p.ingredientId, qty: p.qty * k, grams: p.grams * k, cost: p.cost * k });
      }
      inner.allergens.forEach((a) => allergens.add(a));
      out.problems.push(...inner.problems);
    }
  }
  out.allergens = [...allergens].sort();
  return out;
}

export interface CostSettings { laborRate: number; overheadPct: number; targetMarginPct: number }
export const DEFAULT_COST_SETTINGS: CostSettings = { laborRate: 2000, overheadPct: 10, targetMarginPct: 40 };

/**
 * What one product costs and what to charge. `recipeQty` = how many of the recipe's yield units one product uses
 * (a dozen cookies from a 36-cookie recipe = 12). Price = cost ÷ (1 − margin): a margin, not a markup.
 */
export function productCost(p: { recipeQty: number; laborMin: number; packagingCost: number; price: number }, recipe: Recipe | null, rc: RecipeCost | null, s: CostSettings) {
  const share = recipe && rc && recipe.yieldQty > 0 ? p.recipeQty / recipe.yieldQty : 0;
  const ingredients = rc ? rc.cost * share : 0;
  const laborMin = (rc ? rc.laborMin * share : 0) + p.laborMin;
  const labor = (laborMin / 60) * s.laborRate;
  const overhead = ((ingredients + labor) * s.overheadPct) / 100;
  const total = ingredients + labor + overhead + p.packagingCost;
  const m = Math.min(95, Math.max(0, s.targetMarginPct)) / 100;
  const suggested = Math.ceil(total / (1 - m) / 25) * 25; // round up to the next 25¢
  return {
    ingredients: Math.round(ingredients), labor: Math.round(labor), laborMin: Math.round(laborMin), overhead: Math.round(overhead), packaging: p.packagingCost,
    total: Math.round(total), suggested, margin: p.price > 0 ? Math.round(((p.price - total) / p.price) * 100) : null, profit: Math.round(p.price - total),
  };
}

/* ------------------------------ menu options ------------------------------ */

export interface OptionChoice { key: string; label: string; price: number; servings?: number | null }
export interface OptionGroup { key: string; name: string; required: boolean; multi: boolean; choices: OptionChoice[] }
/** "With this choice, that one isn't offered" (lemon cake + ganache filling). */
export interface OptionRule { if: { group: string; choice: string }; block: { group: string; choice: string } }
export type Chosen = Record<string, string | string[]>;

/** Validates a set of choices and returns the extra price and readable labels, or the first problem. */
export function priceOptions(groups: OptionGroup[], rules: OptionRule[], chosen: Chosen): { ok: true; extra: number; labels: string[]; servings: number | null } | { ok: false; error: string } {
  let extra = 0, servings: number | null = null;
  const labels: string[] = [];
  const picked = (g: string) => { const v = chosen[g]; return Array.isArray(v) ? v : v ? [v] : []; };
  for (const g of groups) {
    const keys = picked(g.key);
    if (g.required && !keys.length) return { ok: false, error: `Choose a ${g.name.toLowerCase()}.` };
    if (!g.multi && keys.length > 1) return { ok: false, error: `Pick one ${g.name.toLowerCase()}.` };
    for (const k of keys) {
      const c = g.choices.find((x) => x.key === k);
      if (!c) return { ok: false, error: `That ${g.name.toLowerCase()} isn't offered.` };
      extra += c.price;
      if (c.servings) servings = c.servings;
      labels.push(`${g.name}: ${c.label}`);
    }
  }
  for (const r of rules) {
    if (picked(r.if.group).includes(r.if.choice) && picked(r.block.group).includes(r.block.choice)) {
      const a = groups.find((g) => g.key === r.if.group)?.choices.find((c) => c.key === r.if.choice)?.label ?? r.if.choice;
      const b = groups.find((g) => g.key === r.block.group)?.choices.find((c) => c.key === r.block.choice)?.label ?? r.block.choice;
      return { ok: false, error: `We don't make ${a.toLowerCase()} with ${b.toLowerCase()}. Please pick another.` };
    }
  }
  return { ok: true, extra, labels, servings };
}

/* -------------------------------- bake day -------------------------------- */

/** Adds up what to measure out for a day: each product's recipe share × quantity, by ingredient. */
export function bakeNeeds(lines: { recipeId: string | null; recipeQty: number; quantity: number }[], ings: Map<string, Ingredient>, recipes: Map<string, Recipe>) {
  const need = new Map<string, { qty: number; grams: number; cost: number }>();
  for (const l of lines) {
    if (!l.recipeId) continue;
    const r = recipes.get(l.recipeId);
    if (!r || r.yieldQty <= 0) continue;
    const rc = costRecipe(r.id, ings, recipes);
    const k = (l.recipeQty * l.quantity) / r.yieldQty;
    for (const p of rc.parts) {
      const cur = need.get(p.ingredientId) ?? { qty: 0, grams: 0, cost: 0 };
      need.set(p.ingredientId, { qty: cur.qty + p.qty * k, grams: cur.grams + p.grams * k, cost: cur.cost + p.cost * k });
    }
  }
  return [...need].map(([ingredientId, v]) => {
    const ing = ings.get(ingredientId)!;
    return { ingredientId, name: ing.name, unit: ing.purchaseUnit, qty: Math.round(v.qty * 100) / 100, grams: Math.round(v.grams), cost: Math.round(v.cost) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/* ---------------------------------- labels ---------------------------------- */

export const MAJOR_ALLERGENS = ["milk", "eggs", "fish", "shellfish", "tree nuts", "peanuts", "wheat", "soybeans", "sesame"] as const;

/** Ingredients in descending order of weight, with allergens called out ("Contains: …"). */
export function labelIngredients(rc: RecipeCost, ings: Map<string, Ingredient>) {
  const names = [...rc.parts].sort((a, b) => b.grams - a.grams).map((p) => ings.get(p.ingredientId)?.name ?? "").filter(Boolean);
  const contains = rc.allergens.filter((a) => (MAJOR_ALLERGENS as readonly string[]).includes(a));
  return { ingredients: names.join(", "), contains: contains.length ? `Contains: ${contains.map((a) => a[0]!.toUpperCase() + a.slice(1)).join(", ")}.` : "" };
}

/* ---------------------------- cottage food rules ---------------------------- */

export interface CottagePreset {
  code: string;
  name: string;
  /** The statement the label must carry, when we've confirmed the wording. null = the baker enters it. */
  statement: string | null;
  /** Annual gross sales cap in cents. null = no cap or not confirmed. */
  salesCap: number | null;
  inStateOnly: boolean | null;
  wholesale: boolean | null;
  dateRequired: boolean | null;
  source: string;
}

/**
 * Starting points only, from each state's own guidance (checked Dec 2026). Rules change and vary by product: the
 * baker confirms their state's current rules, and every field can be overridden in settings.
 */
export const COTTAGE_PRESETS: CottagePreset[] = [
  { code: "FL", name: "Florida", statement: "Made in a cottage food operation that is not subject to Florida's food safety regulations.", salesCap: 25_000_000, inStateOnly: true, wholesale: false, dateRequired: null, source: "https://ask.ifas.ufl.edu/publication/FS425" },
  { code: "MD", name: "Maryland", statement: "Made by a cottage food business that is not subject to Maryland's food safety regulations.", salesCap: 2_500_000, inStateOnly: true, wholesale: null, dateRequired: null, source: "https://www.extension.umd.edu/resource/cottage-food-business-law" },
  { code: "MN", name: "Minnesota", statement: null, salesCap: 7_800_000, inStateOnly: null, wholesale: false, dateRequired: true, source: "https://www.mda.state.mn.us/food-feed/cottage-food-law-guidance" },
  { code: "OR", name: "Oregon", statement: null, salesCap: 5_120_000, inStateOnly: null, wholesale: null, dateRequired: null, source: "https://extension.oregonstate.edu/catalog/em-9192-oregons-cottage-food-exemption" },
  { code: "AL", name: "Alabama", statement: null, salesCap: null, inStateOnly: null, wholesale: null, dateRequired: null, source: "https://www.alabamapublichealth.gov/foodsafety/cottage-food.html" },
];
export const presetFor = (code?: string | null) => COTTAGE_PRESETS.find((p) => p.code === code) ?? null;

export interface BakerySettings extends CostSettings {
  /** Two-letter state for the cottage food preset; "" = not set or licensed kitchen. */
  state: string;
  cottage: boolean;
  labelStatement: string;
  /** Cents; 0 = no cap tracked. */
  salesCap: number;
  labelDate: boolean;
  /** Menu orders are paid in full when placed; custom cakes use the deposit %. */
  payInFull: boolean;
  tipsEnabled: boolean;
  /** Added to the customer's order to cover card fees, %. 0 = off. */
  serviceFeePct: number;
  deliveryEnabled: boolean;
  /** Sales tax: a default rate and ZIP-prefix overrides ("787" → 8.25). */
  taxPct: number;
  taxRates: { zip: string; pct: number }[];
  /** Secret for the iCal feed of orders. */
  icalToken: string;
}

export const DEFAULT_BAKERY_SETTINGS: BakerySettings = {
  ...DEFAULT_COST_SETTINGS, state: "", cottage: true, labelStatement: "", salesCap: 0, labelDate: true,
  payInFull: true, tipsEnabled: true, serviceFeePct: 0, deliveryEnabled: false, taxPct: 0, taxRates: [], icalToken: "",
};

/** Tax rate for a ZIP: the longest matching prefix wins, else the default. */
export function taxFor(s: Pick<BakerySettings, "taxPct" | "taxRates">, zip?: string | null) {
  if (!zip) return s.taxPct;
  const hit = [...s.taxRates].filter((r) => r.zip && zip.startsWith(r.zip)).sort((a, b) => b.zip.length - a.zip.length)[0];
  return hit ? hit.pct : s.taxPct;
}

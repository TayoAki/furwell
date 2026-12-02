import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { appointments as A, businesses } from "../src/db/schema.ts";
import { freshApp } from "./helpers.ts";

let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, cust: string, biz: any, B: string, menu: Record<string, any>, sat: any;
const SAT = "2026-12-05", SAT2 = "2026-12-12";
const item = (name: string) => menu[name];

beforeAll(async () => {
  t = await freshApp(new Date("2026-12-02T15:00:00Z"));
  owner = await t.signIn("owner@crumb.test");
  cust = await t.signIn("ava@home.test");
});
afterAll(async () => { await t.db.pool.end(); });

describe("setup and the Bakers plan", () => {
  it("starts a home bakery with a menu, a Saturday pickup and cottage food settings", async () => {
    biz = (await t.call("POST", "/businesses", { name: "Crumb & Co", industry: "baking", kind: "home_bakery", timezone: "America/Chicago", city: "Austin", address: "100 Congress Ave, Austin", lat: 30.265, lng: -97.744, postalCode: "78701" }, owner)).json.business;
    B = `/businesses/${biz.id}`;
    expect(biz).toMatchObject({ industry: "baking", kind: "home_bakery", careTypes: ["event"] });
    expect(biz.settings.baking.cottage).toBe(true);
    const m = (await t.call("GET", `/public/businesses/${biz.slug}/menu`)).json;
    menu = Object.fromEntries(m.items.map((i: any) => [i.name, i]));
    expect(item("Celebration cake").options.map((o: any) => o.key)).toEqual(["size", "flavor", "filling", "frosting"]);
    expect(item("Custom design cake").customQuote).toBe(true);
    expect(m.windows).toEqual([expect.objectContaining({ name: "Saturday pickup", label: "9am–12pm, Porch pickup", weekdays: [6] })]);
    sat = m.windows[0];
  });

  it("offers Bakers at $29 with small limits, only to bakeries", async () => {
    const plan = (await t.call("GET", `${B}/billing/plan`, undefined, owner)).json;
    expect(plan.plans.map((p: any) => p.key)).toEqual(["baker", "growth", "pro"]);
    expect(plan.plans[0]).toMatchObject({ price: 2900, limits: { sms: 150, ai: 75 } });
    expect((await t.call("POST", `${B}/billing/subscribe`, { tier: "baker" }, owner)).status).toBe(200);
    expect((await t.call("GET", `${B}/billing/plan`, undefined, owner)).json.plan).toMatchObject({ key: "baker", name: "Bakers" });
    const pet = (await t.call("POST", "/businesses", { name: "Wag", kind: "salon", timezone: "America/Chicago" }, await t.signIn("x@wag.test"))).json.business;
    const r = await t.call("POST", `/businesses/${pet.id}/billing/subscribe`, { tier: "baker" }, await t.signIn("x@wag.test"));
    expect(r.json.code).toBe("bad_tier");
  });
});

describe("menu, pickup times and the cart", () => {
  const cart = (items: any[], extra: any = {}) => ({ date: SAT, windowId: sat.id, items, ...extra });
  const cake = (chosen: any) => ({ serviceId: item("Celebration cake").id, quantity: 1, chosen });

  it("prices options and refuses combinations the baker doesn't make", async () => {
    const ok = (await t.call("POST", `/public/businesses/${biz.slug}/cart`, cart([cake({ size: "8in", flavor: "chocolate", filling: "ganache", frosting: "cream_cheese" })]))).json.quote;
    expect(ok).toMatchObject({ subtotal: 6500 + 2500 + 500 + 300, total: 9800, deposit: 9800 });
    expect(ok.lines[0].options.labels).toContain('Size: 8" round (serves 24)');
    const no = (await t.call("POST", `/public/businesses/${biz.slug}/cart`, cart([cake({ size: "6in", flavor: "lemon", filling: "ganache", frosting: "buttercream" })]))).json;
    expect(no.message).toContain("We don't make lemon with chocolate ganache");
    const missing = (await t.call("POST", `/public/businesses/${biz.slug}/cart`, cart([cake({ size: "6in" })]))).json;
    expect(missing.message).toContain("Choose a flavor");
    expect((await t.call("POST", `/public/businesses/${biz.slug}/cart`, cart([{ serviceId: item("Custom design cake").id, quantity: 1 }]))).json.code).toBe("needs_quote");
  });

  it("shows pickup times that close ahead of time", async () => {
    const times = (await t.call("GET", `/public/businesses/${biz.slug}/pickup-times?from=2026-12-02&days=14`)).json.times;
    expect(times.map((x: any) => x.date)).toEqual([SAT, SAT2]);
    t.setNow(new Date("2026-12-04T16:00:00Z")); // Friday 10am: Saturday's 9am window closed at Friday 9am
    const later = (await t.call("GET", `/public/businesses/${biz.slug}/pickup-times?from=2026-12-04&days=2`)).json.times;
    expect(later[0]).toMatchObject({ date: SAT, open: false, reason: "closed" });
    expect((await t.call("POST", `/public/businesses/${biz.slug}/cart`, cart([cake({ size: "6in", flavor: "vanilla", filling: "buttercream", frosting: "buttercream" })]))).json.code).toBe("window_closed");
    t.setNow(new Date("2026-12-02T15:00:00Z"));
  });

  let order: any;
  it("takes an order, paid in full, and keeps to each item's daily limit", async () => {
    const cookies = (n: number, who = cust) => t.call("POST", `/public/me/businesses/${biz.slug}/orders`, { ...cart([{ serviceId: item("Cookies (dozen)").id, quantity: n, chosen: { flavor: "choc_chip" } }]), phone: "+15125550190" }, who);
    const r = await cookies(18);
    expect(r.status).toBe(201);
    order = r.json.appointment;
    expect(order).toMatchObject({ careType: "event", checkIn: SAT, fulfillment: "pickup", windowId: sat.id, subtotal: 18 * 2400, depositDue: 18 * 2400 });
    expect(r.json.window).toBe("9am–12pm, Porch pickup");
    const more = await cookies(3, await t.signIn("bo@home.test"));
    expect(more.json).toMatchObject({ code: "sold_out", message: "Only 2 more cookies (dozen) can be made that day." });
  });

  it("caps a window, and staff can take a phone order past it", async () => {
    await t.call("PATCH", `${B}/bakery/windows/${sat.id}`, { capacity: 1 }, owner);
    const loaf = { serviceId: item("Sourdough loaf").id, quantity: 1 };
    expect((await t.call("POST", `/public/me/businesses/${biz.slug}/orders`, cart([loaf]), await t.signIn("cy@home.test"))).json.code).toBe("window_full");
    const cl = (await t.call("POST", `${B}/clients`, { firstName: "Phone", lastName: "Order", phone: "+15125550191" }, owner)).json.client;
    expect((await t.call("POST", `${B}/bakery/orders`, { ...cart([loaf]), clientId: cl.id }, owner)).json.code).toBe("window_full");
    const forced = await t.call("POST", `${B}/bakery/orders`, { ...cart([loaf]), clientId: cl.id, force: true, notes: "Called in" }, owner);
    expect(forced.status).toBe(201);
    expect(forced.json.appointment.source).toBe("staff");
    await t.call("PATCH", `${B}/bakery/windows/${sat.id}`, { capacity: 0 }, owner);
  });

  it("adds delivery by distance, a service fee, tax by ZIP and a tip", async () => {
    await t.call("PUT", `${B}/bakery/settings`, { deliveryEnabled: true, serviceFeePct: 3, taxPct: 6.25, taxRates: [{ zip: "787", pct: 8.25 }] }, owner);
    await t.call("PUT", `${B}/rentals/settings`, { deliveryBase: 500, deliveryFreeMiles: 3, deliveryPerMile: 200 }, owner).catch(() => null);
    const dw = (await t.call("POST", `${B}/bakery/windows`, { name: "Saturday delivery", weekdays: [6], startMin: 780, endMin: 960, delivery: true }, owner)).json.window;
    const q = (await t.call("POST", `/public/businesses/${biz.slug}/cart`, { date: SAT, windowId: dw.id, fulfillment: "delivery", address: "9 North Rd, Austin", tip: 300, items: [{ serviceId: item("Cookie box").id, quantity: 2 }] })).json.quote;
    expect(q.subtotal).toBe(7000);
    expect(q.serviceFee).toBe(210);
    expect(q.taxPct).toBe(8.25); // delivered to 78758, which matches the 787 rate
    expect(q.tip).toBe(300);
    expect(q.total).toBe(q.subtotal + q.delivery + q.serviceFee + q.tax + q.tip);
    expect(q.delivery).toBeGreaterThan(0);
    const pickup = (await t.call("POST", `/public/businesses/${biz.slug}/cart`, cart([{ serviceId: item("Cookie box").id, quantity: 1 }]))).json.quote;
    expect(pickup.taxPct).toBe(8.25); // the bakery's own ZIP 78701 matches 787
  });

  it("texts when the order is ready and records a Venmo payment", async () => {
    const n = t.sent.length;
    await t.call("POST", `${B}/bakery/orders/${order.id}/step`, { step: "ready" }, owner);
    expect(t.sent.slice(n).find((m) => m.startsWith("+15125550190"))).toContain("is ready! Pickup 9am–12pm, Porch pickup.");
    const paid = (await t.call("POST", `${B}/bakery/orders/${order.id}/paid`, { method: "venmo" }, owner)).json.appointment;
    expect(paid).toMatchObject({ amountPaid: 18 * 2400, paymentStatus: "paid" });
  });
});

describe("costing, bake list, labels, money", () => {
  let ids: Record<string, string> = {};
  it("costs a recipe from ingredient prices and suggests a price", async () => {
    const add = async (x: any) => (ids[x.name] = (await t.call("POST", `${B}/bakery/ingredients`, x, owner)).json.ingredient.id);
    await add({ name: "Flour", purchaseQty: 25, purchaseUnit: "lb", purchasePrice: 1899, gramsPerCup: 120, allergens: ["wheat"], stockQty: 10 });
    await add({ name: "Butter", purchaseQty: 1, purchaseUnit: "lb", purchasePrice: 450, allergens: ["milk"], stockQty: 0 });
    await add({ name: "Sugar", purchaseQty: 4, purchaseUnit: "lb", purchasePrice: 399, gramsPerCup: 200 });
    await add({ name: "Eggs", purchaseQty: 12, purchaseUnit: "each", purchasePrice: 420, allergens: ["eggs"] });
    await add({ name: "Chocolate chips", purchaseQty: 12, purchaseUnit: "oz", purchasePrice: 350, allergens: ["milk", "soybeans"] });
    const rec = (await t.call("POST", `${B}/bakery/recipes`, { name: "Chocolate chip cookies", yieldQty: 36, yieldUnit: "pieces", laborMin: 45, lines: [
      { ingredientId: ids.Flour, qty: 2.25, unit: "cup" }, { ingredientId: ids.Butter, qty: 227, unit: "g" }, { ingredientId: ids.Sugar, qty: 1.5, unit: "cup" },
      { ingredientId: ids.Eggs, qty: 2, unit: "each" }, { ingredientId: ids["Chocolate chips"], qty: 12, unit: "oz" },
    ] }, owner)).json.recipe;
    const bad = await t.call("POST", `${B}/bakery/recipes`, { name: "Bad", yieldQty: 1, yieldUnit: "pieces", lines: [{ ingredientId: ids.Eggs, qty: 1, unit: "cup" }] }, owner);
    expect(bad.status).toBe(201);
    await t.call("PATCH", `${B}/services/${item("Cookies (dozen)").id}`, { recipeId: rec.id, recipeQty: 12, packagingCost: 75, netWeight: "16 oz (454 g)" }, owner);
    await t.call("PUT", `${B}/bakery/settings`, { laborRate: 2000, overheadPct: 10, targetMarginPct: 50 }, owner);
    const c = (await t.call("GET", `${B}/bakery/costing`, undefined, owner)).json;
    const r = c.recipes.find((x: any) => x.name === "Chocolate chip cookies");
    // flour 270 g of 11,340 g → $0.45; butter 227 g of 454 g → $2.25; sugar 300 g of 1,814 g → $0.66; eggs 2/12 → $0.70; chips $3.50
    expect(r.cost).toBeGreaterThan(745);
    expect(r.cost).toBeLessThan(760);
    expect(r.allergens).toEqual(["eggs", "milk", "soybeans", "wheat"]);
    expect(c.recipes.find((x: any) => x.name === "Bad").problems[0]).toContain("can't turn cup into each");
    const p = c.products.find((x: any) => x.name === "Cookies (dozen)").cost;
    expect(p.ingredients).toBe(Math.round(r.cost / 3));
    expect(p.laborMin).toBe(15);
    expect(p.suggested % 25).toBe(0);
    expect(p.suggested).toBeGreaterThanOrEqual(Math.ceil((p.total / 0.5)));
    expect(p.margin).toBe(Math.round(((2400 - p.total) / 2400) * 100));
  });

  it("builds the bake list, what to measure and what to buy", async () => {
    const d = (await t.call("GET", `${B}/bakery/day?date=${SAT}`, undefined, owner)).json;
    expect(d.bake).toEqual(expect.arrayContaining([{ name: "Cookies (dozen)", options: ["Flavor: Chocolate chip"], quantity: 18 }]));
    const eggs = d.needs.find((n: any) => n.name === "Eggs");
    expect(eggs.qty).toBe(12); // 18 dozen = 216 cookies = 6 batches × 2 eggs
    const shop = (await t.call("GET", `${B}/bakery/shopping?from=${SAT}&to=${SAT}`, undefined, owner)).json.items;
    expect(shop.find((x: any) => x.name === "Butter")).toMatchObject({ onHand: 0, toBuy: 3, packs: 3 });
    expect(shop.find((x: any) => x.name === "Flour").toBuy).toBe(0);
  });

  it("prints a label with ingredients by weight, allergens and the state statement", async () => {
    await t.call("PUT", `${B}/bakery/settings`, { state: "FL" }, owner);
    const l = (await t.call("GET", `${B}/bakery/labels/${item("Cookies (dozen)").id}?date=${SAT}`, undefined, owner)).json.label;
    expect(l.ingredients).toBe("Chocolate chips, Sugar, Flour, Butter, Eggs");
    expect(l.contains).toBe("Contains: Eggs, Milk, Soybeans, Wheat.");
    expect(l.statement).toBe("Made in a cottage food operation that is not subject to Florida's food safety regulations.");
    expect(l).toMatchObject({ netWeight: "16 oz (454 g)", madeOn: SAT, missing: [] });
    const s = (await t.call("GET", `${B}/bakery/settings`, undefined, owner)).json;
    expect(s.settings.salesCap).toBe(25_000_000);
    expect(s.sales.cap).toBe(25_000_000);
    const menu2 = (await t.call("GET", `/public/businesses/${biz.slug}/menu`)).json.items.find((i: any) => i.name === "Cookies (dozen)");
    expect(menu2.contains).toBe("Contains: Eggs, Milk, Soybeans, Wheat.");
  });

  it("logs a purchase (new price, more stock) and reports profit", async () => {
    await t.call("POST", `${B}/bakery/expenses`, { date: "2026-12-03", amount: 1350, category: "Ingredients", ingredientId: ids.Butter, qty: 3 }, owner);
    await t.call("POST", `${B}/bakery/expenses`, { date: "2026-12-03", amount: 2500, category: "Packaging", note: "Boxes" }, owner);
    const c = (await t.call("GET", `${B}/bakery/costing`, undefined, owner)).json;
    expect(c.ingredients.find((i: any) => i.name === "Butter")).toMatchObject({ purchasePrice: 450, stockQty: 3 });
    const m = (await t.call("GET", `${B}/bakery/money?from=2026-12-01&to=2026-12-31`, undefined, owner)).json;
    expect(m.otherExpenses).toBe(2500);
    expect(m.ingredientPurchases).toBe(1350);
    expect(m.cogs).toBeGreaterThan(0);
    expect(m.profit).toBe(m.revenue - m.passThrough - m.cogs - m.otherExpenses);
  });

  it("serves the orders as an iCal feed", async () => {
    const s = (await t.call("GET", `${B}/bakery/settings`, undefined, owner)).json;
    const token = s.icalUrl.split("/calendars/")[1];
    const res = await t.app.request(`/public/calendars/${token}`);
    const text = await res.text();
    expect(res.headers.get("content-type")).toContain("text/calendar");
    expect(text).toContain("BEGIN:VEVENT");
    expect(text).toContain("Pickup: Ava");
  });
});

describe("drops, alerts and the waitlist", () => {
  let drop: any;
  it("opens a drop, texts the list once, sells out, caps per customer and offers freed items to the waitlist", async () => {
    const dw = (await t.call("POST", `${B}/bakery/windows`, { name: "Drop pickup", location: "Farmers market", weekdays: [0], startMin: 600, endMin: 720, dropsOnly: true }, owner)).json.window;
    const loaf = item("Sourdough loaf");
    drop = (await t.call("POST", `${B}/bakery/drops`, { name: "Holiday loaves", opensAt: "2026-12-07T18:00:00Z", closesAt: "2026-12-11T18:00:00Z", pickupDate: "2026-12-13", windowIds: [dw.id], perCustomer: 2, items: [{ serviceId: loaf.id, quantity: 3 }] }, owner)).json.drop;
    expect(drop).toMatchObject({ state: "upcoming", items: [expect.objectContaining({ name: "Sourdough loaf", left: 3 })] });
    const cartD = (n: number) => ({ date: "2026-12-13", windowId: dw.id, dropId: drop.id, items: [{ serviceId: loaf.id, quantity: n }] });
    expect((await t.call("POST", `/public/businesses/${biz.slug}/cart`, cartD(1))).json.code).toBe("drop_not_open");
    expect((await t.call("POST", `/public/businesses/${biz.slug}/alerts`, { name: "Fan One", phone: "(512) 555-0177" })).status).toBe(201);
    t.setNow(new Date("2026-12-07T19:00:00Z"));
    const n = t.sent.length;
    await t.call("POST", `${B}/automations/run`, {}, owner);
    await t.call("POST", `${B}/automations/run`, {}, owner);
    expect(t.sent.slice(n).filter((m) => m.startsWith("+15125550177") && m.includes("orders for Holiday loaves are open"))).toHaveLength(1);
    expect((await t.call("POST", `/public/me/businesses/${biz.slug}/orders`, cartD(3), cust)).json.code).toBe("per_customer");
    const first = (await t.call("POST", `/public/me/businesses/${biz.slug}/orders`, cartD(2), cust)).json.appointment;
    const dee = await t.signIn("dee@home.test");
    expect((await t.call("POST", `/public/me/businesses/${biz.slug}/orders`, cartD(1), dee)).status).toBe(201);
    const eli = await t.signIn("eli@home.test");
    expect((await t.call("POST", `/public/me/businesses/${biz.slug}/orders`, cartD(1), eli)).json.code).toBe("sold_out");
    await t.call("POST", `/public/me/businesses/${biz.slug}/drops/${drop.id}/waitlist`, { serviceId: loaf.id }, eli);
    await t.call("PATCH", `/me`, { phone: "+15125550178" }, eli);
    const { clients } = await import("../src/db/schema.ts");
    await t.db.update(clients).set({ phone: "+15125550178" }).where(eq(clients.email, "eli@home.test"));
    await t.call("POST", `${B}/appointments/${first.id}/cancel`, { reason: "changed plans" }, owner);
    const m = t.sent.length;
    await t.call("POST", `${B}/automations/run`, {}, owner);
    expect(t.sent.slice(m).some((x) => x.startsWith("+15125550178") && x.includes("just opened up in Holiday loaves"))).toBe(true);
  });
});

describe("weekly pickup plans", () => {
  it("creates the next pickup as an order, and pausing cancels unpaid future ones", async () => {
    t.setNow(new Date("2026-12-14T15:00:00Z")); // Monday
    const loaf = item("Sourdough loaf");
    const p = await t.call("POST", `/public/me/businesses/${biz.slug}/pickup-plans`, { serviceId: loaf.id, windowId: sat.id, frequency: "weekly", startDate: "2026-12-19", quantity: 2 }, cust);
    expect(p.status).toBe(201);
    expect(p.json.plan.pricePerPickup).toBe(2400);
    const day = (await t.call("GET", `${B}/bakery/day?date=2026-12-19`, undefined, owner)).json.orders.filter((o: any) => o.pickupPlanId);
    expect(day).toHaveLength(1);
    await t.call("POST", `${B}/automations/run`, {}, owner);
    expect((await t.call("GET", `${B}/bakery/day?date=2026-12-19`, undefined, owner)).json.orders.filter((o: any) => o.pickupPlanId)).toHaveLength(1);
    const notSub = await t.call("POST", `/public/me/businesses/${biz.slug}/pickup-plans`, { serviceId: item("Cookie box").id, windowId: sat.id, frequency: "weekly", startDate: "2026-12-19" }, cust);
    expect(notSub.json.code).toBe("not_subscribable");
    await t.call("PATCH", `${B}/bakery/plans/${p.json.plan.id}`, { status: "paused" }, owner);
    expect((await t.call("GET", `${B}/bakery/day?date=2026-12-19`, undefined, owner)).json.orders.filter((o: any) => o.pickupPlanId)).toHaveLength(0);
  });
});

describe("edits only change what's sent", () => {
  it("keeps allergens, notes and labor when a recipe or ingredient is renamed", async () => {
    const ing = (await t.call("POST", `${B}/bakery/ingredients`, { name: "Almond flour", purchaseQty: 1, purchaseUnit: "lb", purchasePrice: 999, allergens: ["tree nuts"] }, owner)).json.ingredient;
    expect((await t.call("PATCH", `${B}/bakery/ingredients/${ing.id}`, { name: "Blanched almond flour" }, owner)).json.ingredient.allergens).toEqual(["tree nuts"]);
    const rec = (await t.call("POST", `${B}/bakery/recipes`, { name: "Macarons", yieldQty: 24, yieldUnit: "pieces", laborMin: 90, notes: "Rest 30 min", lines: [{ ingredientId: ing.id, qty: 100, unit: "g" }] }, owner)).json.recipe;
    expect((await t.call("PATCH", `${B}/bakery/recipes/${rec.id}`, { name: "French macarons" }, owner)).json.recipe).toMatchObject({ laborMin: 90, notes: "Rest 30 min" });
  });
});

describe("older edit endpoints keep unsent fields", () => {
  it("renaming a service area keeps its days and ZIPs", async () => {
    const o = await t.signIn("zone@scoop.test");
    const s = (await t.call("POST", "/businesses", { name: "Scoopy", kind: "scooper", timezone: "America/Chicago", address: "100 Congress Ave, Austin" }, o)).json.business;
    const z = (await t.call("POST", `/businesses/${s.id}/zones`, { name: "East", weekdays: [2, 4], zips: ["78702"] }, o)).json.zone;
    const after = (await t.call("PATCH", `/businesses/${s.id}/zones/${z.id}`, { name: "East side" }, o)).json.zone;
    expect(after).toMatchObject({ name: "East side", weekdays: [2, 4], zips: ["78702"] });
  });
});

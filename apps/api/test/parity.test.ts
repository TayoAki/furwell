import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PushMessage } from "../src/lib/push.ts";
import { daySummary } from "../src/services/qbo.ts";
import { freshApp } from "./helpers.ts";

const NOW = new Date("2026-11-30T15:00:00Z"); // Mon 10:00 New York
const pushed: PushMessage[] = [];
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, cust: string, cust2: string, B: string, biz: any, svc: Record<string, any>, groomer: string, second: string;

beforeAll(async () => {
  t = await freshApp(NOW, { push: { async send(m) { pushed.push(...m); return { invalid: [] }; } } });
  owner = await t.signIn("owner@parity.test");
  cust = await t.signIn("kim@home.test");
  cust2 = await t.signIn("lee@home.test");
  biz = (await t.call("POST", "/businesses", { name: "Shampooch", kind: "salon", careTypes: ["grooming", "boarding"], timezone: "America/New_York", lat: 40.7, lng: -74, lodgingUnits: 2 }, owner)).json.business;
  B = `/businesses/${biz.id}`;
  await t.call("PATCH", B, { listed: true }, owner);
  svc = Object.fromEntries((await t.call("GET", `${B}/services`, undefined, owner)).json.services.map((s: any) => [s.name, s]));
  groomer = (await t.call("GET", `${B}/team`, undefined, owner)).json.staff[0].id;
  second = (await t.call("POST", `${B}/staff`, { name: "Sam", hours: [2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: 540, end: 1020 })), hourlyRate: 2000 }, owner)).json.staff.id;
  await t.call("POST", `/public/me/push-tokens`, { token: "ExponentPushToken[owner]", audience: "staff" }, owner);
});
afterAll(async () => { await t.db.pool.end(); });

const slots = async (date: string, serviceIds = [svc["Full groom"].id], staffId?: string) =>
  (await t.call("GET", `/public/businesses/${biz.slug}/availability?careType=grooming&date=${date}&serviceIds=${serviceIds.join(",")}&sizes=small${staffId ? `&staffId=${staffId}` : ""}`)).json.slots;
const book = (tok: string, start: string, extra: Record<string, unknown> = {}) =>
  t.call("POST", `/public/me/businesses/${biz.slug}/bookings`, { careType: "grooming", serviceIds: [svc["Full groom"].id], newPets: [{ name: "Pip", weightLb: 12 }], start, ...extra }, tok);

describe("promo codes & gift cards", () => {
  it("applies a promo at online booking, enforces limits and first-visit rules", async () => {
    await t.call("POST", `${B}/promo-codes`, { code: "welcome 20", kind: "percent", value: 20, firstVisitOnly: true, maxUses: 1 }, owner);
    const s = await slots("2026-12-01");
    expect((await t.call("GET", `/public/businesses/${biz.slug}/promo?code=welcome20&subtotal=6500`)).json.discount).toBe(1300);
    const a = await book(cust, s[0].start, { promoCode: "Welcome20" });
    expect(a.json.appointment).toMatchObject({ subtotal: 5200, promoCode: "WELCOME20", promoDiscount: 1300 });
    expect((await book(cust2, s[1].start, { promoCode: "WELCOME20" })).json.code).toBe("bad_promo"); // used up
    await t.call("POST", `${B}/promo-codes`, { code: "NEWBIE", kind: "amount", value: 1000, firstVisitOnly: true }, owner);
    expect((await book(cust, s[2].start, { promoCode: "NEWBIE" })).json.message).toBe("That code is for first visits only.");
  });

  it("sells a gift card at the desk and spends it across visits; online gift cards activate after payment", async () => {
    const sold = (await t.call("POST", `${B}/gift-cards`, { amount: 5000, recipientName: "Kim", recipientEmail: "kim@home.test" }, owner)).json;
    expect(sold.giftCard).toMatchObject({ balance: 5000, status: "active" });
    expect(t.sent.at(-1)).toContain(sold.giftCard.code);
    const client = (await t.call("POST", `${B}/clients`, { firstName: "Gia" }, owner)).json.client;
    const pet = (await t.call("POST", `${B}/clients/${client.id}/pets`, { name: "Moose", weightLb: 12 }, owner)).json.pet;
    const a = (await t.call("POST", `${B}/appointments`, { careType: "grooming", clientId: client.id, petIds: [pet.id], serviceIds: [svc["Full groom"].id], start: "2026-12-02T15:00:00Z", staffId: groomer }, owner)).json.appointment;
    await t.call("POST", `${B}/appointments/${a.id}/status`, { status: "checked_in" }, owner);
    const part = await t.call("POST", `${B}/appointments/${a.id}/checkout`, { method: "gift_card", giftCode: sold.giftCard.code.replace(/-/g, "").toLowerCase() }, owner);
    expect(part.json).toMatchObject({ status: "partial", giftCardBalance: 0, remaining: 1500 });
    expect((await t.call("POST", `${B}/invoices/${part.json.invoice.id}/pay`, { method: "cash" }, owner)).json.status).toBe("paid");

    await t.call("POST", `${B}/billing/connect`, {}, owner);
    const buy = await t.call("POST", `/public/businesses/${biz.slug}/gift-cards`, { amount: 2500, purchaserEmail: "lee@home.test", recipientEmail: "mom@home.test", message: "Happy birthday" });
    expect((await t.call("GET", `/public/gift-cards/${buy.json.giftCardId}`)).status).toBe(404); // pending until paid
    [...t.payments.intents.values()].at(-1)!.status = "succeeded";
    const ok = (await t.call("POST", `/public/gift-cards/${buy.json.giftCardId}/confirm`, {})).json;
    expect(ok.status).toBe("active");
    expect(t.sent.some((m) => m.startsWith("mom@home.test|") && m.includes(ok.code))).toBe(true);
    expect((await t.call("GET", `/public/businesses/${biz.slug}/gift-cards/balance?code=${ok.code}`)).json.balance).toBe(2500);
  });
});

describe("waitlist with automatic offers", () => {
  it("offers a cancelled opening to the waitlist; YES by text books it; silence passes it on", async () => {
    const kimPets = (await t.call("GET", `/public/me/businesses/${biz.slug}/pets`, undefined, cust)).json.pets;
    await t.call("PATCH", "/me", { phone: "+12125550161" }, cust);
    const kim = (await t.call("GET", `${B}/clients?q=kim`, undefined, owner)).json.clients[0];
    await t.call("PATCH", `${B}/clients/${kim.id}`, { phone: "+12125550161" }, owner);
    const w = await t.call("POST", `/public/me/businesses/${biz.slug}/waitlist`, { petIds: [kimPets[0].id], serviceIds: [svc["Full groom"].id], dateFrom: "2026-12-03", dateTo: "2026-12-03", partOfDay: "morning" }, cust);
    expect(w.status).toBe(201);
    // Fill Thursday morning for both groomers, then cancel one.
    const other = (await t.call("POST", `${B}/clients`, { firstName: "Busy" }, owner)).json.client;
    const op = (await t.call("POST", `${B}/clients/${other.id}/pets`, { name: "Rex", weightLb: 12 }, owner)).json.pet;
    const made = [];
    for (const [start, sid] of [["2026-12-03T14:00:00Z", groomer], ["2026-12-03T15:30:00Z", groomer], ["2026-12-03T14:00:00Z", second], ["2026-12-03T15:30:00Z", second]] as const)
      made.push((await t.call("POST", `${B}/appointments`, { careType: "grooming", clientId: other.id, petIds: [op.id], serviceIds: [svc["Full groom"].id], start, staffId: sid }, owner)).json.appointment);
    expect((await slots("2026-12-03")).filter((s: any) => s.minutes < 720)).toHaveLength(0);
    await t.call("POST", `${B}/appointments/${made[0].id}/cancel`, { reason: "sick" }, owner);
    const offered = (await t.call("GET", "/public/me/waitlist", undefined, cust)).json.waitlist[0];
    expect(offered).toMatchObject({ status: "offered" });
    expect(t.sent.some((m) => m.includes("Reply YES within 15 minutes"))).toBe(true);
    await t.app.request("/webhooks/twilio", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "From=%2B12125550161&Body=Yes!" });
    expect((await t.call("GET", "/public/me/waitlist", undefined, cust)).json.waitlist).toHaveLength(0);
    expect(t.sent.at(-1)).toContain("You're booked for");
    expect(pushed.some((p) => p.title === "Waitlist booking")).toBe(true);
  });
});

describe("boarding care", () => {
  it("schedules meds and feeding, flags an overdue dose once, logs it, and sends a daily photo update", async () => {
    const cl = (await t.call("POST", `${B}/clients`, { firstName: "Oli", phone: "2125550171" }, owner)).json.client;
    const pet = (await t.call("POST", `${B}/clients/${cl.id}/pets`, { name: "Nala", weightLb: 30 }, owner)).json.pet;
    const med = (await t.call("POST", `${B}/pets/${pet.id}/care`, { kind: "medication", name: "Apoquel", amount: "16mg", times: [480] }, owner)).json.item;
    await t.call("POST", `${B}/pets/${pet.id}/care`, { kind: "feeding", name: "Own kibble", amount: "1 cup", times: [480, 1020] }, owner);
    const boardSvc = (await t.call("GET", `${B}/services`, undefined, owner)).json.services.find((s: any) => s.careType === "boarding" && !s.isAddon);
    const stay = (await t.call("POST", `${B}/appointments`, { careType: "boarding", clientId: cl.id, petIds: [pet.id], serviceIds: [boardSvc.id], checkIn: "2026-11-30", checkOut: "2026-12-02" }, owner)).json.appointment;
    const board = (await t.call("GET", `${B}/care/board?date=2026-11-30`, undefined, owner)).json;
    const nala = board.pets.find((p: any) => p.pet === "Nala");
    expect(nala.tasks.map((x: any) => [x.name, x.slot, x.overdue])).toEqual([["Apoquel", 480, true], ["Own kibble", 480, true], ["Own kibble", 1020, false]]);
    expect((await t.call("POST", `${B}/automations/run`, {}, owner)).json.sent.meds).toBe(1);
    expect((await t.call("POST", `${B}/automations/run`, {}, owner)).json.sent.meds).toBe(0);
    expect(pushed.at(-1)!.title).toBe("Medication overdue");
    await t.call("POST", `${B}/care/log`, { careItemId: med.id, appointmentId: stay.id, day: "2026-11-30", slot: 480, outcome: "given" }, owner);
    expect((await t.call("GET", `${B}/care/board?date=2026-11-30`, undefined, owner)).json.pets.find((p: any) => p.pet === "Nala").tasks[0].log.outcome).toBe("given");
    const up = await t.call("POST", `${B}/appointments/${stay.id}/daily-update`, { petId: pet.id, photos: ["https://api.test/files/n.jpg"], note: "Played all day" }, owner);
    expect(up.json.delivered).toBe("sms");
    expect(t.sent.at(-1)).toContain("Nala's day at Shampooch");
  });
});

describe("push notifications", () => {
  it("pushes client messages to the customer app and inbound texts to staff", async () => {
    await t.call("POST", "/public/me/push-tokens", { token: "ExponentPushToken[kim]" }, cust);
    const kim = (await t.call("GET", `${B}/clients?q=kim`, undefined, owner)).json.clients[0];
    await t.call("POST", `${B}/clients/${kim.id}/messages`, { body: "See you Thursday!" }, owner);
    expect(pushed.find((p) => p.to === "ExponentPushToken[kim]" && p.body === "See you Thursday!")).toBeTruthy();
    await t.app.request("/webhooks/twilio", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "From=%2B12125550161&Body=Running+5+late" });
    expect(pushed.at(-1)).toMatchObject({ to: "ExponentPushToken[owner]", body: "Running 5 late" });
  });
});

describe("staff scheduling & time clock", () => {
  it("publishes shifts, approves time off (blocking bookings), clocks hours with overtime, and exports payroll", async () => {
    await t.call("POST", `${B}/shifts`, { staffId: second, startsAt: "2026-12-08T14:00:00Z", endsAt: "2026-12-08T22:00:00Z", role: "Groomer" }, owner);
    expect((await t.call("POST", `${B}/shifts/publish`, { from: "2026-12-07", to: "2026-12-13" }, owner)).json.published).toBe(1);
    const req = (await t.call("POST", `${B}/time-off-requests`, { staffId: second, startsAt: "2026-12-09T05:00:00Z", endsAt: "2026-12-10T05:00:00Z", reason: "Dentist" }, owner)).json.request;
    await t.call("POST", `${B}/time-off-requests/${req.id}/decide`, { approve: true }, owner);
    expect(await slots("2026-12-09", [svc["Full groom"].id], second)).toHaveLength(0);

    // 5 days × (9.5h on the clock − 30 min break) = 45h → 40h regular + 5h overtime.
    for (const day of ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]) {
      const start = new Date(`${day}T13:00:00Z`);
      t.setNow(start); await t.call("POST", `${B}/clock/in`, { staffId: second }, owner);
      t.setNow(new Date(start.getTime() + 4 * 3_600_000)); await t.call("POST", `${B}/clock/break`, { staffId: second }, owner);
      t.setNow(new Date(start.getTime() + 4.5 * 3_600_000)); await t.call("POST", `${B}/clock/break`, { staffId: second }, owner);
      t.setNow(new Date(start.getTime() + 9.5 * 3_600_000)); await t.call("POST", `${B}/clock/out`, { staffId: second }, owner);
    }
    t.setNow(NOW);
    const ts = (await t.call("GET", `${B}/time-entries?from=2026-11-29&to=2026-12-05`, undefined, owner)).json.timesheet.find((x: any) => x.staffId === second);
    expect(ts).toMatchObject({ regularMin: 2400, overtimeMin: 300, hourlyPay: 40 * 2000 + 5 * 3000 });
    const res = await t.app.request(`${B}/exports/payroll.csv?from=2026-11-29&to=2026-12-05`, { headers: { authorization: `Bearer ${owner}` } });
    const text = await res.text();
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(text.split("\n").find((l) => l.startsWith("Sam,"))).toContain(",40.00,5.00,20.00,950.00,");
    const gusto = await (await t.app.request(`${B}/exports/payroll.csv?from=2026-11-29&to=2026-12-05&format=gusto`, { headers: { authorization: `Bearer ${owner}` } })).text();
    expect(gusto.split("\n")[0]).toBe("last_name,first_name,regular_hours,overtime_hours,double_overtime_hours,bonus,commission,paycheck_tips,cash_tips,reimbursement");
    expect(gusto.split("\n").find((l) => l.includes(",Sam,"))).toMatch(/^,Sam,40\.00,5\.00,/);
    const qboCsv = await (await t.app.request(`${B}/exports/payroll.csv?from=2026-11-29&to=2026-12-05&format=qbo`, { headers: { authorization: `Bearer ${owner}` } })).text();
    expect(qboCsv.split("\n").find((l) => l.startsWith("Sam,"))).toContain("2026-11-29,2026-12-05,40.00,5.00,");
    const sales = await (await t.app.request(`${B}/exports/sales.csv?from=2026-11-29&to=2026-12-31`, { headers: { authorization: `Bearer ${owner}` } })).text();
    expect(sales.split("\n")[0]).toBe("Date,Invoice,Client,Item,Type,Qty,Unit price,Line amount,Invoice discount,Invoice tax,Invoice tip,Invoice total,Paid,Status");
  });
});

describe("QuickBooks", () => {
  it("summarizes a day of sales for QuickBooks and refuses to connect without app credentials", async () => {
    const s = daySummary([{ lines: [{ kind: "service", amount: 6500 }, { kind: "product", amount: 1800 }], tip: 1000, tax: 160, discount: 500 }, { lines: [{ kind: "fee", amount: 2000 }], tip: 0, tax: 0, discount: 0 }] as any);
    expect(s).toEqual({ services: 8500, retail: 1800, tips: 1000, tax: 160, discount: 500, invoices: 2 });
    expect((await t.call("POST", `${B}/integrations/qbo/connect`, {}, owner)).json.code).toBe("qbo_unavailable");
    expect((await t.call("GET", `${B}/integrations/qbo`, undefined, owner)).json).toMatchObject({ available: false, connected: false });
  });
});

describe("auto-dispatch", () => {
  it("gives an 'any groomer' booking to the client's usual groomer and says why", async () => {
    const lee = (await t.call("GET", `${B}/clients?q=lee`, undefined, owner)).json.clients[0];
    const pet = (await t.call("POST", `${B}/clients/${lee.id}/pets`, { name: "Toby", weightLb: 12 }, owner)).json.pet;
    const past = (await t.call("POST", `${B}/appointments`, { careType: "grooming", clientId: lee.id, petIds: [pet.id], serviceIds: [svc["Full groom"].id], start: "2026-12-01T19:00:00Z", staffId: second }, owner)).json.appointment;
    for (const st of ["checked_in", "in_progress", "ready", "completed"]) await t.call("POST", `${B}/appointments/${past.id}/status`, { status: st }, owner);
    const open = (await slots("2026-12-10")).find((s: any) => s.minutes === 600);
    const r = await t.call("POST", `/public/me/businesses/${biz.slug}/bookings`, { careType: "grooming", serviceIds: [svc["Full groom"].id], petIds: [pet.id], start: open.start }, cust2);
    const a = (await t.call("GET", `${B}/appointments/${r.json.appointment.id}`, undefined, owner)).json.appointment;
    expect(a.staffId).toBe(second);
    expect(a.assignReason).toMatch(/^Auto-assigned: their usual groomer/);
  });
});

describe("Reserve with Google", () => {
  it("serves feeds and books, idempotently, through the booking server", async () => {
    const auth = { authorization: `Basic ${Buffer.from("google:secret").toString("base64")}` };
    const g = (path: string, body?: unknown) => Promise.resolve(t.app.request(`/google${path}`, { method: body ? "POST" : "GET", headers: { ...auth, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).then(async (r: Response) => ({ status: r.status, json: (await r.json()) as any }));
    expect((await t.app.request("/google/v3/HealthCheck", { method: "POST" })).status).toBe(401);
    expect((await g("/v3/HealthCheck", {})).status).toBe(200);
    await t.call("PATCH", B, { settings: { googleBooking: true } }, owner);
    const feeds = (await g("/feeds/services.json")).json;
    expect(feeds.service.find((s: any) => s.name === "Full groom")).toMatchObject({ merchant_id: biz.id, price: { price_micros: svc["Full groom"].price.medium * 10_000, currency_code: "USD" } });
    const avail = (await g("/feeds/availability.json")).json.availability.find((a: any) => a.service_id === svc["Full groom"].id);
    const slot = { merchant_id: biz.id, service_id: svc["Full groom"].id, start_sec: avail.start_sec, duration_sec: avail.duration_sec };
    expect((await g("/v3/CheckAvailability", { slot })).json.count_available).toBe(1);
    const req = { slot, user_information: { user_id: "g-123", given_name: "Pat", family_name: "Lane", email: "pat@gmail.test", telephone: "+12125550199" }, idempotency_token: "tok-1" };
    const made = (await g("/v3/CreateBooking", req)).json;
    expect(made.booking).toMatchObject({ booking_id: "g_tok-1", status: "CONFIRMED" });
    expect((await g("/v3/CreateBooking", req)).json.booking.booking_id).toBe("g_tok-1");
    expect((await g("/v3/CheckAvailability", { slot })).json.count_available).toBe(0);
    expect((await g("/v3/GetBookingStatus", { booking_id: "g_tok-1" })).json.booking_status).toBe("CONFIRMED");
    expect((await g("/v3/UpdateBooking", { booking: { booking_id: "g_tok-1", status: "CANCELED" } })).json.booking.status).toBe("CANCELED");
    expect(pushed.some((p) => p.title === "New booking from Google")).toBe(true);
  });
});

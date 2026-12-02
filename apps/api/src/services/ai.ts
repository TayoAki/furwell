import { entitled, requireFeature } from "./usage.ts";
import { aiFor, useAi } from "./byo-ai.ts";
import { addDaysIso, industryOf, sizeForWeight, weekdayOf, zonedParts, type PetSize } from "@furwell/core";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { aiConversations, appointments, clients, leads, pets, services, settingsOf, staff, staffHours } from "../db/schema.ts";
import { runTools, type AiMessage, type AiTool } from "../lib/ai.ts";
import { HttpError } from "../lib/http.ts";
import { boardingUnits, daycareDays, groomingSlots } from "./availability.ts";
import { createBooking } from "./booking.ts";
import { normalizePhone, sendToClient } from "./messaging.ts";
import { coverage, filterSlotsByTravel, locate } from "./routing.ts";

const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hhmm = (m: number) => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")}${m < 720 ? "am" : "pm"}`;
const localTime = (iso: string, tz: string) => new Date(iso).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const TOOLS: AiTool[] = [
  { name: "get_business_info", description: "Services with prices by pet size (small ≤20lb, medium ≤50lb, large ≤90lb, giant >90lb), durations, opening hours, service areas and policies. Call this before quoting anything.", input_schema: { type: "object", properties: {} } },
  { name: "check_availability", description: "Open times for a service on a date. For grooming returns start times; for mobile businesses pass the customer's address. For yard service (scoop) returns which weekdays the address is served.", input_schema: { type: "object", properties: { date: { type: "string", description: "YYYY-MM-DD" }, service_ids: { type: "array", items: { type: "string" } }, pet_weight_lb: { type: "number" }, size: { type: "string", enum: ["small", "medium", "large", "giant"], description: "Size tier when there's no weight (vehicles, homes)" }, address: { type: "string" }, end_date: { type: "string", description: "Rentals: last day, YYYY-MM-DD (defaults to date)" } }, required: ["service_ids"] } },
  { name: "request_booking", description: "Books a grooming time the customer chose from check_availability. It's a request the team confirms. Needs the customer's name, a phone or email, the pet's name and weight.", input_schema: { type: "object", properties: { customer_name: { type: "string" }, phone: { type: "string" }, email: { type: "string" }, pet_name: { type: "string", description: "The pet's name, or for other trades what's being serviced (\"Blue Civic\")" }, pet_weight_lb: { type: "number" }, size: { type: "string", enum: ["small", "medium", "large", "giant"] }, breed: { type: "string", description: "Breed, or make and model" }, service_ids: { type: "array", items: { type: "string" } }, start: { type: "string", description: "ISO start time exactly as returned by check_availability" }, address: { type: "string" }, notes: { type: "string" } }, required: ["customer_name", "pet_name", "service_ids", "start"] } },
  { name: "take_message", description: "Passes a message or callback request to the team (anything you can't book or answer).", input_schema: { type: "object", properties: { name: { type: "string" }, phone: { type: "string" }, email: { type: "string" }, message: { type: "string" } }, required: ["name", "message"] } },
];

async function businessInfo(deps: Deps, b: Business) {
  const s = settingsOf(b);
  const ind = industryOf(b.industry);
  const [svc, hours, cov] = await Promise.all([
    deps.db.select().from(services).where(and(eq(services.businessId, b.id), eq(services.active, true), eq(services.bookableOnline, true))).orderBy(asc(services.careType), asc(services.sort)),
    deps.db.select({ weekday: staffHours.weekday, start: sql<number>`min(${staffHours.startMin})::int`, end: sql<number>`max(${staffHours.endMin})::int` }).from(staffHours).innerJoin(staff, eq(staff.id, staffHours.staffId)).where(and(eq(staff.businessId, b.id), eq(staff.active, true))).groupBy(staffHours.weekday),
    deps.db.execute<{ name: string; weekdays: number[]; zips: string[] }>(sql`select name, weekdays, zips from service_zones where business_id = ${b.id} and active`),
  ]);
  return {
    name: b.name, kind: b.kind, address: b.address, city: b.city, phone: b.phone, careTypes: b.careTypes, timezone: b.timezone,
    services: svc.map((x) => ({ id: x.id, name: x.name, careType: x.careType, addOn: x.isAddon, description: x.description, frequency: x.frequency, price: x.careType === "rental" || x.careType === "event" ? x.price.medium : ind.key !== "pets" ? Object.fromEntries((["small", "medium", "large", "giant"] as const).map((k) => [ind.sizes[k], x.price[k]])) : x.careType === "scoop" ? { "1 dog": x.price.small, "2 dogs": x.price.medium, "3 dogs": x.price.large, "4 dogs": x.price.giant } : x.price, stock: x.careType === "rental" ? x.stock : undefined, priceUnit: x.careType === "event" ? "starting price (custom work is quoted)" : x.careType === "rental" ? "per day" : x.careType === "boarding" ? "per night" : x.careType === "daycare" ? "per day" : x.careType === "scoop" ? "per visit" : "per visit", minutes: x.careType === "grooming" ? x.duration : undefined, centsNote: "prices are in cents" })),
    hours: hours.sort((a, c) => a.weekday - c.weekday).map((h) => `${DAY[h.weekday]} ${hhmm(h.start)}–${hhmm(h.end)}`),
    serviceAreas: cov.rows.map((z) => ({ name: z.name, days: z.weekdays.map((d) => DAY[d]), zips: z.zips })),
    policies: { cancelWindowHours: s.cancelWindowHours, lateCancelFeePct: s.cancelFeePct, depositPct: s.depositPct, noShowFeePct: s.noShowFeePct },
  };
}

/** Executes one receptionist tool. Everything is checked by the same engines the booking page uses. */
async function tool(deps: Deps, b: Business, convo: { contact?: string | null; channel: string }, name: string, input: Record<string, any>) {
  const today = zonedParts(deps.now?.() ?? new Date(), b.timezone).date;
  if (name === "get_business_info") return { today, todayIs: DAY[weekdayOf(today)], ...(await businessInfo(deps, b)) };
  if (name === "check_availability") {
    const ids: string[] = input.service_ids ?? [];
    const svc = ids.length ? await deps.db.select().from(services).where(and(eq(services.businessId, b.id), inArray(services.id, ids))) : [];
    if (!svc.length) throw new HttpError(400, "Unknown service ids. Call get_business_info for the list.", "bad_service");
    const care = svc[0]!.careType;
    if (care === "event") {
      const { eventDays } = await import("./events.ts");
      const date = input.date ?? addDaysIso(today, 1);
      const day = (await eventDays(deps, b, date, 1))[0]!;
      return { date, open: day.open, reason: day.reason ?? null, howToBook: `Custom decor is quoted: share ${deps.config.webUrl}/s/${b.slug}/quote so they can send their date, colors and photos. Set items can be booked at ${deps.config.webUrl}/b/${b.slug}.` };
    }
    if (care === "rental") {
      const { rentalStock } = await import("./rentals.ts");
      const date = input.date ?? addDaysIso(today, 1);
      const stock = await rentalStock(deps, b, { from: date, to: input.end_date ?? date, publicOnly: true });
      return { date, items: stock.filter((x) => ids.includes(x.id)).map((x) => ({ id: x.id, name: x.name, available: x.available, pricePerDay: x.price })), howToBook: `Customers book online at ${deps.config.webUrl}/b/${b.slug}?date=${date}: they see the delivery fee for their address there.` };
    }
    if (care === "scoop") {
      if (!input.address) return { needs: "address" };
      const where = await locate(deps, { address: input.address });
      const cov = await coverage(deps, b.id, { zip: where.zip, point: where.lat != null && where.lng != null ? { lat: where.lat, lng: where.lng } : null });
      return { served: cov.served, days: cov.weekdays.map((d) => DAY[d]), howToSignUp: `Customers sign up online at ${deps.config.webUrl}/s/${b.slug}/start` };
    }
    const date = input.date ?? addDaysIso(today, 1);
    const size: PetSize = input.size ?? (input.pet_weight_lb ? sizeForWeight(input.pet_weight_lb) : "medium");
    if (care === "boarding") return { note: "Boarding needs check-in and check-out dates; take_message with the dates.", units: (await boardingUnits(deps, b, { checkIn: date, checkOut: addDaysIso(date, 1), sizes: [size] })).length };
    if (care === "daycare") return { days: (await daycareDays(deps, b, date, 7)) };
    let res = await groomingSlots(deps, b, { date, serviceIds: ids, sizes: [size], publicOnly: true });
    let slots = res.slots;
    if (b.kind === "mobile" || (b.kind === "hybrid" && input.address)) {
      if (!input.address) return { needs: "address", why: "This groomer comes to you; ask for the address first." };
      const where = await locate(deps, { address: input.address });
      const point = where.lat != null && where.lng != null ? { lat: where.lat, lng: where.lng } : null;
      const cov = await coverage(deps, b.id, { zip: where.zip, point });
      if (!cov.served) return { served: false };
      if (!cov.weekdays.includes(weekdayOf(date))) return { served: true, notThatDay: true, daysInYourArea: cov.weekdays.map((d) => DAY[d]) };
      if (point) slots = await filterSlotsByTravel(deps, b, date, slots, point);
    }
    return { date, minutes: res.durationMin, priceCents: res.subtotal, times: slots.slice(0, 10).map((s) => ({ start: s.start, label: localTime(s.start, b.timezone) })), more: Math.max(0, slots.length - 10) };
  }
  if (name === "request_booking") {
    if (!Array.isArray(input.service_ids) || !input.service_ids.length) throw new HttpError(400, "service_ids is required (from get_business_info).", "validation");
    if (!input.start) throw new HttpError(400, "start is required: use a time from check_availability.", "validation");
    const phone = normalizePhone(input.phone);
    const email = input.email ? String(input.email).toLowerCase() : null;
    if (!phone && !email && !convo.contact) throw new HttpError(400, "Ask for a phone number or email first.", "no_contact");
    let cl: typeof clients.$inferSelect | null | undefined = (email && (await deps.db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), eq(clients.email, email)) }))) || (phone && (await deps.db.query.clients.findFirst({ where: and(eq(clients.businessId, b.id), sql`regexp_replace(coalesce(${clients.phone}, ''), '[^0-9]', '', 'g') = ${phone.replace(/\D/g, "").replace(/^1/, "")} or regexp_replace(coalesce(${clients.phone}, ''), '[^0-9]', '', 'g') = ${phone.replace(/\D/g, "")}`) }))) || null;
    if (!cl && convo.channel === "sms" && convo.contact) cl = (await deps.db.query.clients.findFirst({ where: eq(clients.id, convo.contact) })) ?? null;
    if (!cl) {
      const [first, ...rest] = String(input.customer_name).split(" ");
      [cl] = await deps.db.insert(clients).values({ businessId: b.id, firstName: first ?? "Customer", lastName: rest.join(" "), email, phone, source: "booking_link", notes: "Booked through the AI receptionist" }).returning();
    }
    if (input.address && !cl!.address) {
      const where = await locate(deps, { address: input.address });
      [cl] = await deps.db.update(clients).set({ address: input.address, zip: where.zip, lat: where.lat, lng: where.lng }).where(eq(clients.id, cl!.id)).returning();
    }
    let pet = await deps.db.query.pets.findFirst({ where: and(eq(pets.clientId, cl!.id), sql`lower(${pets.name}) = ${String(input.pet_name).toLowerCase()}`) });
    if (!pet) [pet] = await deps.db.insert(pets).values({ businessId: b.id, clientId: cl!.id, name: input.pet_name, breed: input.breed ?? "", weightLb: input.pet_weight_lb, size: input.size ?? (input.pet_weight_lb ? sizeForWeight(input.pet_weight_lb) : "medium"), ...(industryOf(b.industry).appointment ? { species: industryOf(b.industry).appointment!.subject.species[0]!.value } : {}) }).returning();
    const res = await createBooking(deps, b, { careType: "grooming", clientId: cl!.id, petIds: [pet!.id], serviceIds: input.service_ids, start: input.start, notes: `${input.notes ?? ""} (via AI receptionist)`.trim(), source: "booking_link" });
    // The team confirms anything the assistant books.
    if (res.appointment.status === "confirmed") await deps.db.update(appointments).set({ status: "requested" }).where(eq(appointments.id, res.appointment.id));
    return { booked: true, ref: res.appointment.ref, when: localTime(res.appointment.startsAt!.toISOString(), b.timezone), status: "requested — the team will confirm by text", total: res.appointment.subtotal };
  }
  if (name === "take_message") {
    const [l] = await deps.db.insert(leads).values({ businessId: b.id, name: input.name, phone: normalizePhone(input.phone), email: input.email ?? null, interest: input.message, source: "ai" }).returning();
    if (b.email) await deps.notify.email(b.email, `Message for ${b.name} from ${input.name}`, `${input.message}\n${[input.phone, input.email].filter(Boolean).join(" · ")}`);
    return { saved: true, leadId: l!.id };
  }
  throw new HttpError(400, `Unknown tool ${name}`, "bad_tool");
}

function systemPrompt(deps: Deps, b: Business, channel: string) {
  const s = settingsOf(b);
  const ind = industryOf(b.industry);
  const via = channel === "sms" ? "text message — keep replies under 320 characters" : "web chat — keep replies short";
  const intro = ind.key === "pets"
    ? `You are the friendly front desk for ${b.name}, a ${b.kind === "scooper" ? "pooper scooper (dog waste removal)" : b.kind === "mobile" ? "mobile pet grooming" : b.kind === "facility" ? "boarding and daycare" : "pet grooming"} business, answering customers by ${via}.`
    : ind.event ? `You are the friendly front desk for ${b.name}, ${ind.aiBusiness}, answering customers by ${via}.${ind.bakery ? " Prices in tools are starting prices in cents; options (size, flavor) can add to them." : ""}`
    : ind.rental ? `You are the friendly front desk for ${b.name}, ${ind.aiBusiness}, answering customers by ${via}. Prices are per item per day; delivery is extra by distance.`
    : `You are the friendly front desk for ${b.name}, ${ind.aiBusiness}${b.kind === "mobile" ? " that comes to the customer" : ""}, answering customers by ${via}. Prices are by ${ind.sizes.label.toLowerCase()}: small = ${ind.sizes.small}, medium = ${ind.sizes.medium}, large = ${ind.sizes.large}, giant = ${ind.sizes.giant}.`;
  const route = `${deps.config.webUrl}/s/${b.slug}/start`;
  return [
    intro,
    "Use the tools for every fact: never guess prices, hours, availability or policies. Prices from tools are in cents; say them in dollars.",
    ind.bakery
      ? `Menu orders happen online at ${deps.config.webUrl}/b/${b.slug}: customers pick items, a pickup time and pay there. Custom cakes are quoted: share ${deps.config.webUrl}/s/${b.slug}/quote. You can't take orders yourself. Never promise allergen-free or gluten-free; say each item lists its ingredients and allergens. For anything else use take_message.`
      : ind.event
      ? `Custom work is quoted. Get the event date and call check_availability with an item id to see if the day is open, then share the quote request link from the result so they can send colors and inspiration photos. Never quote a final price yourself; catalog prices are starting points. For anything else use take_message.`
      : ind.rental
      ? `For rentals: get the party date and what they want, call check_availability with the date and the item ids, then send the booking link from the result. Delivery fees depend on the address and show on the booking page. You can't book rentals yourself; for anything else use take_message.`
      : ind.appointment
      ? `To book: get the service, the ${ind.terms.subject} (${ind.appointment.subject.breedLabel.toLowerCase()}, as pet_name and breed) and its size, a date, check_availability with size, offer 2–3 times, then request_booking with the exact start the customer picks. Bookings are requests the team confirms; say so.`
      : "To book grooming: get the service, pet's name and weight, a date, check_availability, offer 2–3 times, then request_booking with the exact start the customer picks. Bookings are requests the team confirms; say so.",
    ind.rental ? "" : ind.route ? `Recurring ${ind.careTypes.scoop?.toLowerCase()} sign-ups happen online at ${route}: share that link. For anything else you can't do, use take_message and tell them the team will follow up.`
      : "For yard service sign-ups, boarding, medical questions, complaints or anything else you can't do, use take_message and tell them the team will follow up.",
    "Never ask for card numbers. Don't make promises about discounts.",
    s.aiInstructions ? `Owner's notes: ${s.aiInstructions}` : "",
  ].filter(Boolean).join("\n");
}

/** One customer message in, one reply out. Keeps the thread in ai_conversations. */
export async function receptionist(deps: Deps, b: Business, input: { conversationId?: string | null; message: string; channel: "web" | "sms"; contact?: string | null }) {
  requireFeature(deps, b, "aiReceptionist");
  const { ai } = await useAi(deps, b, "This business's assistant is busy right now. Please call or text and the team will reply.");
  let convo = input.conversationId ? await deps.db.query.aiConversations.findFirst({ where: and(eq(aiConversations.id, input.conversationId), eq(aiConversations.businessId, b.id)) }) : null;
  if (!convo) [convo] = await deps.db.insert(aiConversations).values({ businessId: b.id, channel: input.channel, contact: input.contact ?? null }).returning();
  const history = [...(convo!.turns as AiMessage[]), { role: "user" as const, content: input.message.slice(0, 2000) }].slice(-30);
  let outcome = convo!.outcome;
  const { reply, messages } = await runTools(ai, systemPrompt(deps, b, input.channel), history, TOOLS, async (name, args) => {
    const r = await tool(deps, b, { contact: convo!.contact, channel: input.channel }, name, args);
    if (name === "request_booking") outcome = "booked";
    else if (name === "take_message" && outcome !== "booked") outcome = "lead";
    return r;
  }, 6, "fast");
  await deps.db.update(aiConversations).set({ turns: messages, outcome, updatedAt: new Date() }).where(eq(aiConversations.id, convo!.id));
  return { conversationId: convo!.id, reply, outcome };
}

/** Inbound text → AI reply, when the owner switched the receptionist on. */
export function aiSmsHandler(deps: Deps): NonNullable<Deps["onInboundSms"]> {
  return async ({ message, client, business }) => {
    if (!aiFor(deps, business).ai || !settingsOf(business).aiReceptionist || !entitled(deps, business, "aiReceptionist")) return;
    if (/^(stop|start|unstop|unsubscribe|cancel|end|quit|yes)$/i.test(message.body.trim())) return;
    const recent = await deps.db.query.aiConversations.findFirst({ where: and(eq(aiConversations.businessId, business.id), eq(aiConversations.channel, "sms"), eq(aiConversations.contact, client.id), gte(aiConversations.updatedAt, new Date(Date.now() - 24 * 3_600_000))), orderBy: desc(aiConversations.updatedAt) });
    // Over the monthly AI limit: no auto-reply; the text waits in the inbox for the team (owners were told at the limit).
    const r = await receptionist(deps, business, { conversationId: recent?.id, message: message.body, channel: "sms", contact: client.id }).catch((e) => { if (e instanceof HttpError && (e.code === "ai_limit" || e.code === "byo_ai_error")) return null; throw e; });
    if (!r) return;
    const cl = await deps.db.query.clients.findFirst({ where: eq(clients.id, client.id) });
    if (cl && r.reply) await sendToClient(deps, business, cl, r.reply, { source: "ai" });
  };
}

/* ----------------------------------- AI scheduling ----------------------------------- */

export type PartOfDay = "morning" | "afternoon" | "evening" | "any";

/** Reads "next Tuesday morning", "afternoons next week" etc. without a model. */
export function parseWhen(text: string, today: string): { from: string; days: number; partOfDay: PartOfDay; weekdays: number[] } {
  const t = text.toLowerCase();
  const partOfDay: PartOfDay = /morning|\bam\b|early/.test(t) ? "morning" : /afternoon|\bpm\b|after lunch/.test(t) ? "afternoon" : /evening|after work|late/.test(t) ? "evening" : "any";
  const weekdays = DAY.map((d, i) => (t.includes(d.toLowerCase()) || t.includes(d.slice(0, 3).toLowerCase() + " ") ? i : -1)).filter((i) => i >= 0);
  if (/weekend/.test(t)) weekdays.push(0, 6);
  let from = addDaysIso(today, 1), days = 14;
  if (/today/.test(t)) { from = today; days = 1; }
  else if (/tomorrow/.test(t)) { from = addDaysIso(today, 1); days = 1; }
  else if (/next week/.test(t)) { const wd = weekdayOf(today); from = addDaysIso(today, 8 - (wd === 0 ? 7 : wd)); days = 7; }
  else if (/this week/.test(t)) { days = Math.max(1, 6 - weekdayOf(today)); }
  return { from, days, partOfDay, weekdays };
}

/**
 * Best times for a client's next visit: tries every open slot over the window and ranks them by
 * route fit (mobile), the client's usual groomer, the part of day they like, and how soon.
 */
export async function suggestTimes(deps: Deps, b: Business, p: { clientId: string; serviceIds: string[]; petIds?: string[]; text?: string; from?: string; days?: number; partOfDay?: PartOfDay }) {
  const today = zonedParts(deps.now?.() ?? new Date(), b.timezone).date;
  const cl = await deps.db.query.clients.findFirst({ where: and(eq(clients.id, p.clientId), eq(clients.businessId, b.id)) });
  if (!cl) throw new HttpError(404, "Client not found.", "not_found");
  const parsed = parseWhen(p.text ?? "", today);
  const from = p.from ?? parsed.from, days = Math.min(28, p.days ?? parsed.days), part = p.partOfDay ?? parsed.partOfDay;
  const petRows = await deps.db.select().from(pets).where(p.petIds?.length ? inArray(pets.id, p.petIds) : and(eq(pets.clientId, cl.id), eq(pets.active, true)));
  const sizes = (petRows.length ? petRows.map((x) => x.size) : ["medium"]) as PetSize[];
  const [last] = await deps.db.select({ staffId: appointments.staffId }).from(appointments).where(and(eq(appointments.clientId, cl.id), eq(appointments.careType, "grooming"), eq(appointments.status, "completed"))).orderBy(desc(appointments.startsAt)).limit(1);
  const dest = cl.lat != null && cl.lng != null && b.kind !== "salon" && b.kind !== "facility" ? { lat: cl.lat, lng: cl.lng } : null;
  const cands: { start: string; staffId: string; score: number; reasons: string[]; date: string }[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDaysIso(from, i);
    if (parsed.weekdays.length && !parsed.weekdays.includes(weekdayOf(date))) continue;
    const res = await groomingSlots(deps, b, { date, serviceIds: p.serviceIds, sizes, publicOnly: false });
    const slots = dest ? await filterSlotsByTravel(deps, b, date, res.slots, dest) : res.slots.map((s) => ({ ...s, addedDriveMin: 0, efficient: false }));
    for (const s of slots) {
      const reasons: string[] = [];
      let score = 10 - i * 0.25;
      const staffId = last?.staffId && s.staffIds.includes(last.staffId) ? last.staffId : s.suggestedStaffId;
      if (last?.staffId && staffId === last.staffId) { score += 2; reasons.push("their usual groomer"); }
      const inPart = part === "any" || (part === "morning" ? s.minutes < 720 : part === "afternoon" ? s.minutes >= 720 && s.minutes < 1020 : s.minutes >= 1020);
      if (part !== "any") { score += inPart ? 2 : -4; if (inPart) reasons.push(`a ${part} slot`); }
      if (dest) { score -= s.addedDriveMin / 8; if (s.efficient) { score += 2; reasons.push(`only ~${s.addedDriveMin} min extra driving`); } }
      if (i === 0) reasons.push("soonest");
      cands.push({ start: s.start, staffId, score, reasons, date });
    }
  }
  cands.sort((a, c) => c.score - a.score);
  const picked: typeof cands = [];
  for (const c of cands) { if (picked.filter((x) => x.date === c.date).length < 2) picked.push(c); if (picked.length === 5) break; }
  const names = await deps.db.select({ id: staff.id, name: staff.name }).from(staff).where(eq(staff.businessId, b.id));
  return { understood: { from, days, partOfDay: part, weekdays: parsed.weekdays.map((d) => DAY[d]) }, suggestions: picked.map((c) => ({ start: c.start, label: localTime(c.start, b.timezone), staffId: c.staffId, staff: names.find((n) => n.id === c.staffId)?.name ?? null, why: c.reasons.join(", ") || "open time" })) };
}

/** Open gaps in a day's grooming schedule and the clients most worth offering them to. */
export async function fillGaps(deps: Deps, b: Business, date: string) {
  const s = settingsOf(b);
  const wd = weekdayOf(date);
  const team = await deps.db.select().from(staff).where(and(eq(staff.businessId, b.id), eq(staff.active, true)));
  const hours = await deps.db.select().from(staffHours).where(and(inArray(staffHours.staffId, team.length ? team.map((t) => t.id) : ["00000000-0000-0000-0000-000000000000"]), eq(staffHours.weekday, wd)));
  const day = await deps.db.execute<{ staff_id: string; s: number; e: number }>(sql`
    select staff_id, extract(hour from starts_at at time zone ${b.timezone}) * 60 + extract(minute from starts_at at time zone ${b.timezone}) s,
      extract(hour from held_until at time zone ${b.timezone}) * 60 + extract(minute from held_until at time zone ${b.timezone}) e
    from appointments where business_id = ${b.id} and care_type = 'grooming' and status not in ('cancelled','no_show') and (starts_at at time zone ${b.timezone})::date = ${date}::date`);
  const gaps: { staffId: string; staff: string; start: number; end: number; label: string }[] = [];
  for (const t of team) {
    for (const h of hours.filter((x) => x.staffId === t.id)) {
      const busy = day.rows.filter((r) => r.staff_id === t.id).map((r) => [Number(r.s), Number(r.e)] as const).sort((a, c) => a[0] - c[0]);
      let cur = h.startMin;
      for (const [bs, be] of [...busy, [h.endMin, h.endMin] as const]) {
        if (bs - cur >= 60 && bs <= h.endMin) gaps.push({ staffId: t.id, staff: t.name, start: cur, end: Math.min(bs, h.endMin), label: `${hhmm(cur)}–${hhmm(Math.min(bs, h.endMin))}` });
        cur = Math.max(cur, be);
      }
    }
  }
  const dueDays = Math.max(7, (s.rebookWeeks || 6) * 7 - 7);
  const due = await deps.db.execute<{ id: string; first_name: string; last_name: string; phone: string | null; last: string; overdue: number }>(sql`
    select c.id, c.first_name, c.last_name, c.phone, max(a.starts_at)::text last, (${date}::date - max(a.starts_at)::date)::int overdue
    from clients c join appointments a on a.client_id = c.id and a.care_type = 'grooming' and a.status = 'completed'
    where c.business_id = ${b.id}
      and not exists (select 1 from appointments u where u.client_id = c.id and u.status in ('requested','confirmed') and u.starts_at > now())
    group by c.id having max(a.starts_at) < ${date}::date - ${dueDays}::int
    order by max(a.starts_at) asc limit 20`);
  return {
    date, gaps,
    candidates: due.rows.map((r) => ({ clientId: r.id, name: `${r.first_name} ${r.last_name}`.trim(), phone: r.phone, lastGroom: r.last.slice(0, 10), suggestedText: `Hi ${r.first_name}! We have an opening on ${DAY[wd]} with ${gaps[0]?.staff ?? "us"}${gaps[0] ? ` around ${hhmm(gaps[0].start)}` : ""}. Want it? Reply YES and we'll book you in.` })),
  };
}

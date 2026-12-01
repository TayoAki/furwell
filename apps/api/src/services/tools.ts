/**
 * Furwell's own tool layer: every business action the AI assistant (and MCP clients like Claude or ChatGPT) can take.
 * Each tool is a thin wrapper around an existing API route and runs as the signed-in person, so role permissions,
 * validation and side effects (texts, refunds, audit) are exactly the ones the dashboard uses.
 *
 * risk: read = runs freely · write = routine change · sensitive = money, cancellations, client-facing or mass messages,
 * public posts, staff pay/time. The business's autonomy setting decides which of these wait for approval.
 */
import { z } from "zod";
import type { Risk } from "../lib/composio.ts";
import { segmentSchema } from "./segments.ts";

const id = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD, in the business's time zone");
const when = z.string().datetime({ offset: true }).describe("ISO time with offset, e.g. from find_openings");
const care = z.enum(["grooming", "boarding", "daycare"]);
const size = z.enum(["small", "medium", "large", "giant"]);

type Req = { method: "GET" | "POST" | "PATCH" | "DELETE"; path: string; body?: unknown };
export interface FurwellTool<S extends z.ZodType = z.ZodType> {
  name: string;
  title: string;
  description: string;
  risk: Risk;
  input: S;
  req: (a: z.infer<S>) => Req;
  /** One line for the activity log / approval card. */
  summary?: (a: z.infer<S>) => string;
}

const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, Array.isArray(v) ? v.join(",") : String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
const t = <S extends z.ZodType>(x: FurwellTool<S>) => x as unknown as FurwellTool;
const none = z.object({});

export const FURWELL_TOOLS: FurwellTool[] = [
  /* ---------------------------------- reading ---------------------------------- */
  t({ name: "get_business", title: "Business profile", risk: "read", input: none, description: "The business's name, kind (salon/mobile/hybrid/facility), services offered, time zone, address, settings and policies. Call first if you need context.", req: () => ({ method: "GET", path: "" }) }),
  t({ name: "list_services", title: "Services and prices", risk: "read", input: none, description: "All services with ids, care type, prices in cents by pet size (small ≤20lb, medium ≤50, large ≤90, giant >90) and durations.", req: () => ({ method: "GET", path: "/services" }) }),
  t({ name: "list_team", title: "Team", risk: "read", input: none, description: "Staff with ids, roles, working hours and hourly rates.", req: () => ({ method: "GET", path: "/team" }) }),
  t({ name: "get_schedule", title: "Schedule", risk: "read", input: z.object({ date, days: z.number().int().min(1).max(14).default(1) }), description: "Every appointment, stay and yard visit from `date` for `days` days, with client, pets, staff, status and price.", req: (a) => ({ method: "GET", path: `/calendar${qs(a)}` }) }),
  t({ name: "get_appointment", title: "Appointment details", risk: "read", input: z.object({ appointmentId: id }), description: "One appointment in full: items, pets, payments, notes, history.", req: (a) => ({ method: "GET", path: `/appointments/${a.appointmentId}` }) }),
  t({ name: "find_openings", title: "Find open times", risk: "read", input: z.object({ careType: care.default("grooming"), date: date.optional(), checkIn: date.optional(), checkOut: date.optional(), serviceIds: z.array(id).min(1), sizes: z.array(size).default(["medium"]).describe("one per pet"), staffId: id.optional(), clientId: id.optional().describe("mobile businesses: accounts for driving to this client") }), description: "Open grooming start times on a date (or boarding units / daycare spots for dates). Use the returned start values when booking.", req: (a) => ({ method: "GET", path: `/availability${qs(a)}` }) }),
  t({ name: "suggest_times", title: "Suggest best times", risk: "read", input: z.object({ clientId: id, serviceIds: z.array(id).min(1), petIds: z.array(id).optional(), text: z.string().max(300).optional().describe("client's wishes, e.g. 'Friday morning'"), from: date.optional(), days: z.number().int().min(1).max(28).optional(), partOfDay: z.enum(["morning", "afternoon", "evening", "any"]).optional() }), description: "Ranks the best upcoming times for this client (their usual groomer, route, preferences).", req: (a) => ({ method: "POST", path: "/ai/suggest", body: a }) }),
  t({ name: "find_gaps", title: "Gaps to fill", risk: "read", input: z.object({ date }), description: "Empty stretches in the day's schedule and clients due for a visit who could fill them.", req: (a) => ({ method: "GET", path: `/ai/gaps${qs(a)}` }) }),
  t({ name: "search_clients", title: "Search clients", risk: "read", input: z.object({ q: z.string().max(80).optional().describe("name, email, phone or pet name"), limit: z.number().int().min(1).max(100).default(20) }), description: "Find clients by name, phone, email or pet.", req: (a) => ({ method: "GET", path: `/clients${qs(a)}` }) }),
  t({ name: "get_client", title: "Client file", risk: "read", input: z.object({ clientId: id }), description: "A client with pets (weights, notes, vaccines), visit history, balance and preferences.", req: (a) => ({ method: "GET", path: `/clients/${a.clientId}` }) }),
  t({ name: "get_inbox", title: "Text inbox", risk: "read", input: none, description: "Latest text/email thread per client with unread counts.", req: () => ({ method: "GET", path: "/inbox" }) }),
  t({ name: "read_messages", title: "Read a conversation", risk: "read", input: z.object({ clientId: id }), description: "The full message thread with one client (marks it read).", req: (a) => ({ method: "GET", path: `/clients/${a.clientId}/messages` }) }),
  t({ name: "list_leads", title: "Leads", risk: "read", input: none, description: "People who asked about services but haven't booked.", req: () => ({ method: "GET", path: "/leads" }) }),
  t({ name: "vaccines_expiring", title: "Expiring vaccines", risk: "read", input: z.object({ days: z.number().int().min(0).max(365).default(30) }), description: "Pets whose vaccines expire within `days`, with their next visit.", req: (a) => ({ method: "GET", path: `/vaccines${qs(a)}` }) }),
  t({ name: "list_waitlist", title: "Waitlist", risk: "read", input: none, description: "Clients waiting for an opening, with dates and status.", req: () => ({ method: "GET", path: "/waitlist" }) }),
  t({ name: "care_board", title: "Boarding care board", risk: "read", input: z.object({ date: date.optional() }), description: "Boarding/daycare pets today with feeding and medication tasks, done or overdue.", req: (a) => ({ method: "GET", path: `/care/board${qs(a)}` }) }),
  t({ name: "get_routes", title: "Driving routes", risk: "read", input: z.object({ date, staffId: id.optional() }), description: "Each van's stops in order with drive times (mobile groomers and yard service).", req: (a) => ({ method: "GET", path: `/routes${qs(a)}` }) }),
  t({ name: "list_shifts", title: "Shifts and time off", risk: "read", input: z.object({ from: date, to: date }), description: "Staff shifts in a date range and time-off requests.", req: (a) => ({ method: "GET", path: `/shifts${qs(a)}` }) }),
  t({ name: "sales_report", title: "Sales report", risk: "read", input: z.object({ from: date, to: date }), description: "Bookings, revenue, tips, cancellations and no-shows for a date range.", req: (a) => ({ method: "GET", path: `/reports/summary${qs(a)}` }) }),
  t({ name: "kpis", title: "Business KPIs", risk: "read", input: z.object({ from: date, to: date }), description: "Rebooking rate, new vs returning clients, average ticket, utilization.", req: (a) => ({ method: "GET", path: `/reports/kpis${qs(a)}` }) }),
  t({ name: "list_reviews", title: "Reviews", risk: "read", input: none, description: "Client reviews with ratings and whether they've been answered.", req: () => ({ method: "GET", path: "/reviews" }) }),
  t({ name: "list_invoices", title: "Invoices", risk: "read", input: z.object({ status: z.enum(["open", "paid", "void", "draft"]).optional() }), description: "Invoices, e.g. open ones that are unpaid.", req: (a) => ({ method: "GET", path: `/invoices${qs(a)}` }) }),
  t({ name: "list_promo_codes", title: "Promo codes", risk: "read", input: none, description: "Promo codes with usage.", req: () => ({ method: "GET", path: "/promo-codes" }) }),

  /* ---------------------------------- routine changes ---------------------------------- */
  t({ name: "create_client", title: "Add a client", risk: "write", input: z.object({ firstName: z.string().min(1).max(60), lastName: z.string().max(60).optional(), email: z.string().email().optional(), phone: z.string().max(30).optional(), address: z.string().max(200).optional(), notes: z.string().max(2000).optional() }), description: "Creates a client record.", req: (a) => ({ method: "POST", path: "/clients", body: a }), summary: (a) => `Add client ${a.firstName} ${a.lastName ?? ""}`.trim() }),
  t({ name: "add_pet", title: "Add a pet", risk: "write", input: z.object({ clientId: id, name: z.string().min(1).max(60), species: z.enum(["dog", "cat", "other"]).default("dog"), breed: z.string().max(80).optional(), weightLb: z.number().positive().max(300).optional(), groomingNotes: z.string().max(2000).optional() }), description: "Adds a pet to a client.", req: ({ clientId, ...b }) => ({ method: "POST", path: `/clients/${clientId}/pets`, body: b }), summary: (a) => `Add pet ${a.name}` }),
  t({ name: "book_appointment", title: "Book an appointment", risk: "write", input: z.object({ careType: care.default("grooming"), clientId: id, petIds: z.array(id).min(1), serviceIds: z.array(id).min(1), start: when.optional().describe("grooming: a start from find_openings"), staffId: id.optional(), checkIn: date.optional(), checkOut: date.optional() }), description: "Books grooming (needs start), boarding (checkIn/checkOut) or daycare (checkIn). The client gets the usual confirmation.", req: (a) => ({ method: "POST", path: "/appointments", body: a }), summary: (a) => `Book ${a.careType} ${a.start ?? a.checkIn ?? ""}` }),
  t({ name: "reschedule_appointment", title: "Reschedule", risk: "write", input: z.object({ appointmentId: id, start: when, staffId: id.optional() }), description: "Moves a grooming appointment to a new time (and optionally groomer). The client is notified.", req: ({ appointmentId, ...b }) => ({ method: "POST", path: `/appointments/${appointmentId}/reschedule`, body: b }), summary: (a) => `Move appointment to ${a.start}` }),
  t({ name: "set_appointment_status", title: "Update status", risk: "write", input: z.object({ appointmentId: id, status: z.enum(["confirmed", "checked_in", "in_progress", "ready", "completed"]) }), description: "Confirms, checks in, starts, marks ready or completes an appointment.", req: ({ appointmentId, ...b }) => ({ method: "POST", path: `/appointments/${appointmentId}/status`, body: b }), summary: (a) => `Mark appointment ${a.status.replace("_", " ")}` }),
  t({ name: "optimize_route", title: "Optimize a route", risk: "write", input: z.object({ date, staffId: id }), description: "Reorders one van's stops for the shortest drive and updates arrival times.", req: (a) => ({ method: "POST", path: "/routes/optimize", body: a }), summary: (a) => `Optimize route for ${a.date}` }),
  t({ name: "auto_assign_yard", title: "Auto-assign yard visits", risk: "write", input: z.object({ date }), description: "Assigns unassigned pooper-scooper visits on a date to the best technician.", req: (a) => ({ method: "POST", path: "/dispatch/yard", body: a }), summary: (a) => `Auto-assign yard visits on ${a.date}` }),
  t({ name: "create_shift", title: "Add a shift", risk: "write", input: z.object({ staffId: id, startsAt: when, endsAt: when, role: z.string().max(40).optional(), note: z.string().max(300).optional() }), description: "Adds a draft shift (staff don't see it until published).", req: (a) => ({ method: "POST", path: "/shifts", body: a }), summary: (a) => `Draft shift ${a.startsAt}` }),
  t({ name: "publish_shifts", title: "Publish shifts", risk: "write", input: z.object({ from: date, to: date }), description: "Publishes draft shifts in the range and notifies staff.", req: (a) => ({ method: "POST", path: "/shifts/publish", body: a }), summary: (a) => `Publish shifts ${a.from}–${a.to}` }),
  t({ name: "create_lead", title: "Add a lead", risk: "write", input: z.object({ name: z.string().min(1).max(80), email: z.string().email().optional(), phone: z.string().max(30).optional(), interest: z.string().max(500).optional() }), description: "Saves someone who asked about services.", req: (a) => ({ method: "POST", path: "/leads", body: { ...a, source: "ai" } }), summary: (a) => `Add lead ${a.name}` }),
  t({ name: "log_care", title: "Log feeding/medication", risk: "write", input: z.object({ careItemId: id, appointmentId: id, day: date, slot: z.number().int().min(0).max(1439).describe("minutes after midnight"), outcome: z.enum(["given", "refused", "skipped"]), note: z.string().max(500).optional() }), description: "Records a feeding or medication from the care board.", req: (a) => ({ method: "POST", path: "/care/log", body: a }), summary: (a) => `Log care: ${a.outcome}` }),

  /* ---------------------------------- sensitive ---------------------------------- */
  t({ name: "cancel_appointment", title: "Cancel an appointment", risk: "sensitive", input: z.object({ appointmentId: id, reason: z.string().max(300).optional() }), description: "Cancels as the business (no late fee; deposits are refunded per policy). The client is notified and the waitlist is offered the opening.", req: ({ appointmentId, ...b }) => ({ method: "POST", path: `/appointments/${appointmentId}/cancel`, body: b }), summary: (a) => `Cancel appointment${a.reason ? `: ${a.reason}` : ""}` }),
  t({ name: "send_client_message", title: "Text/email a client", risk: "sensitive", input: z.object({ clientId: id, body: z.string().min(1).max(1600), prefer: z.enum(["sms", "email"]).optional() }), description: "Sends a message to one client by text (or email if they have no phone). Respects opt-outs.", req: ({ clientId, ...b }) => ({ method: "POST", path: `/clients/${clientId}/messages`, body: b }), summary: (a) => `Message client: “${a.body.slice(0, 80)}${a.body.length > 80 ? "…" : ""}”` }),
  t({ name: "send_campaign", title: "Send a campaign", risk: "sensitive", input: z.object({ name: z.string().min(1).max(80), body: z.string().min(1).max(640), segment: segmentSchema }), description: "Texts/emails every client in a segment (e.g. lapsedDays: 60) who allows marketing.", req: (a) => ({ method: "POST", path: "/campaigns", body: a }), summary: (a) => `Campaign “${a.name}”: ${a.body.slice(0, 80)}` }),
  t({ name: "create_promo_code", title: "Create a promo code", risk: "sensitive", input: z.object({ code: z.string().min(2).max(30), kind: z.enum(["percent", "amount"]), value: z.number().int().min(1).describe("percent, or cents for amount"), serviceIds: z.array(id).default([]), firstVisitOnly: z.boolean().default(false), startsOn: date.optional(), endsOn: date.optional(), maxUses: z.number().int().min(1).optional() }), description: "Creates a discount code customers enter when booking.", req: (a) => ({ method: "POST", path: "/promo-codes", body: a }), summary: (a) => `Promo ${a.code}: ${a.kind === "percent" ? `${a.value}%` : `$${(a.value / 100).toFixed(2)}`} off` }),
  t({ name: "issue_gift_card", title: "Issue a gift card", risk: "sensitive", input: z.object({ amount: z.number().int().min(500).describe("cents"), method: z.enum(["cash", "check", "other"]).default("other"), recipientName: z.string().max(80).optional(), recipientEmail: z.string().email().optional(), message: z.string().max(500).optional() }), description: "Issues a gift card (recorded as sold for the given method) and emails it if an address is given.", req: (a) => ({ method: "POST", path: "/gift-cards", body: a }), summary: (a) => `Gift card $${(a.amount / 100).toFixed(2)}${a.recipientName ? ` for ${a.recipientName}` : ""}` }),
  t({ name: "decide_time_off", title: "Approve/deny time off", risk: "sensitive", input: z.object({ requestId: id, approve: z.boolean() }), description: "Approves or denies a staff time-off request.", req: ({ requestId, ...b }) => ({ method: "POST", path: `/time-off-requests/${requestId}/decide`, body: b }), summary: (a) => `${a.approve ? "Approve" : "Deny"} time off` }),
  t({ name: "reply_to_review", title: "Reply to a review", risk: "sensitive", input: z.object({ reviewId: id, reply: z.string().min(1).max(2000) }), description: "Posts a public reply to a client's review.", req: ({ reviewId, ...b }) => ({ method: "POST", path: `/reviews/${reviewId}/reply`, body: b }), summary: (a) => `Reply to review: “${a.reply.slice(0, 80)}”` }),
];

export const furwellTool = (name: string) => FURWELL_TOOLS.find((x) => x.name === name);

/** JSON Schema for Claude's tool list and MCP's tools/list. */
export function jsonSchema(tool: FurwellTool): Record<string, unknown> {
  const s = z.toJSONSchema(tool.input, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete s.$schema;
  return s;
}

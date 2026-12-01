import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { notifyStaff, pushToUsers } from "./push.ts";
import { businesses, clients, messages, sentNotifications } from "../db/schema.ts";

type Client = typeof clients.$inferSelect;

/** "(512) 555-0100" → "+15125550100". Leaves non-US numbers that already start with + alone. */
export function normalizePhone(raw: string | null | undefined) {
  if (!raw) return null;
  const t = raw.trim();
  const digits = t.replace(/\D/g, "");
  if (t.startsWith("+")) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits ? `+${digits}` : null;
}

/** SMS segments a text bills as: 160 characters in one, 153 each when it's split (GSM). Unicode counts double. */
export const segments = (body: string) => {
  // eslint-disable-next-line no-control-regex
  const unicode = /[^\x00-\x7F]/.test(body);
  const one = unicode ? 70 : 160, part = unicode ? 67 : 153;
  return body.length <= one ? 1 : Math.ceil(body.length / part);
};

export const fill = (tpl: string, c: Pick<Client, "firstName" | "lastName">, b: Pick<Business, "name">) =>
  tpl.replaceAll("{firstName}", c.firstName).replaceAll("{lastName}", c.lastName).replaceAll("{business}", b.name);

/**
 * Sends a message to a client by text (or email when there's no mobile / no SMS provider) and logs it in the inbox.
 * `delivered` is the channel that really went out, or null when nothing could (logged for the record only).
 */
export async function sendToClient(
  deps: Deps,
  b: Pick<Business, "id" | "name"> & { twilioNumber?: string | null },
  c: Client,
  body: string,
  opts: { source: string; subject?: string; userId?: string; prefer?: "sms" | "email" } = { source: "manual" },
) {
  const base = deps.notify.live ?? { sms: true, email: true };
  // Texts go from the business's own number when it has one (replies land in its inbox).
  const from = b.twilioNumber ?? undefined;
  const live = { ...base, sms: base.sms || (!!from && !!base.smsAccount) };
  const phone = c.smsOptOut ? null : normalizePhone(c.phone);
  let channel: "sms" | "email" | null = null;
  if (opts.prefer !== "email" && phone && live.sms) channel = "sms";
  else if (c.email && live.email) channel = "email";
  else if (phone && live.sms) channel = "sms";
  // Monthly text limit: past it, the message goes by email instead (or is only logged when there's no email).
  if (channel === "sms") {
    const { consume } = await import("./usage.ts");
    const biz = "plan" in b && "subscriptionStatus" in b ? (b as Business) : await deps.db.query.businesses.findFirst({ where: eq(businesses.id, b.id) });
    if (biz && !(await consume(deps, biz, "sms", segments(body)))) channel = c.email && live.email ? "email" : null;
  }
  let status = "logged";
  try {
    if (channel === "sms") { await deps.notify.sms(phone!, body, from); status = "sent"; }
    if (channel === "email") { await deps.notify.email(c.email!, opts.subject ?? `Message from ${b.name}`, body); status = "sent"; }
  } catch {
    status = "failed";
  }
  // Also to the customer app, if they have it.
  if (c.userId && opts.source !== "campaign" && !opts.source.startsWith("campaign:")) await pushToUsers(deps, [c.userId], "customer", b.name, body, { kind: opts.source }).catch(() => 0);
  const [row] = await deps.db.insert(messages).values({
    businessId: b.id, clientId: c.id, direction: "out", channel: channel ?? (phone ? "sms" : "email"), address: channel === "email" ? c.email : phone ?? c.email,
    body, status, source: opts.source, sentByUserId: opts.userId ?? null, readAt: new Date(),
  }).returning();
  return { message: row!, delivered: status === "sent" ? channel : null };
}

/** Runs `send` once per (business, key). Returns false when it already ran. */
export async function once(deps: Deps, businessId: string, key: string, send: () => Promise<unknown>) {
  const ins = await deps.db.insert(sentNotifications).values({ businessId, key }).onConflictDoNothing().returning({ id: sentNotifications.id });
  if (!ins.length) return false;
  await send();
  return true;
}

/**
 * Inbound text from Twilio. Matches the sender to a client — at the business that texted them most recently
 * when they're a client of several — handles STOP/START, and files it in that business's inbox.
 */
export async function receiveSms(deps: Deps, from: string, body: string) {
  const phone = normalizePhone(from);
  if (!phone) return null;
  const candidates = await deps.db.select().from(clients).where(sql`regexp_replace(coalesce(${clients.phone}, ''), '[^0-9]', '', 'g') in (${phone.replace(/\D/g, "")}, ${phone.replace(/\D/g, "").replace(/^1/, "")})`);
  if (!candidates.length) return null;
  let client = candidates[0]!;
  if (candidates.length > 1) {
    const [last] = await deps.db.select({ clientId: messages.clientId }).from(messages)
      .where(and(inArray(messages.clientId, candidates.map((c) => c.id)), eq(messages.direction, "out"))).orderBy(sql`${messages.createdAt} desc`).limit(1);
    client = candidates.find((c) => c.id === last?.clientId) ?? client;
  }
  const word = body.trim().toUpperCase();
  if (["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"].includes(word)) await deps.db.update(clients).set({ smsOptOut: true, marketingOptIn: false }).where(eq(clients.id, client.id));
  if (["START", "UNSTOP", "YES"].includes(word)) await deps.db.update(clients).set({ smsOptOut: false }).where(eq(clients.id, client.id));
  const [msg] = await deps.db.insert(messages).values({ businessId: client.businessId, clientId: client.id, direction: "in", channel: "sms", address: phone, body, status: "received", source: "inbound" }).returning();
  const b = await deps.db.query.businesses.findFirst({ where: eq(businesses.id, client.businessId) });
  await notifyStaff(deps, client.businessId, `Text from ${client.firstName} ${client.lastName}`.trim(), body.slice(0, 180), { data: { clientId: client.id, kind: "message" } }).catch(() => 0);
  return { message: msg!, client, business: b! };
}

export async function unreadCount(deps: Deps, businessId: string) {
  const [r] = await deps.db.select({ n: sql<number>`count(*)::int` }).from(messages).where(and(eq(messages.businessId, businessId), eq(messages.direction, "in"), isNull(messages.readAt)));
  return r?.n ?? 0;
}

import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Deps } from "../context.ts";
import { businesses, clients, leads, messages, settingsOf } from "../db/schema.ts";
import { startUrl } from "./growth-auto.ts";
import { normalizePhone, once, segments } from "./messaging.ts";
import { consume, entitled } from "./usage.ts";
import { notifyStaff } from "./push.ts";

const esc = (s: string) => s.replace(/[<>&"']/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[ch]!);

/** Twilio signs each webhook: HMAC-SHA1 of the full URL plus the sorted form fields. Skipped when no auth token is set (dev). */
export function twilioSignatureOk(deps: Deps, path: string, form: Record<string, string>, got: string | undefined) {
  const tok = process.env.TWILIO_AUTH_TOKEN;
  if (!tok) return true;
  const url = `${deps.config.apiUrl.replace(/\/$/, "")}${path}`;
  const expected = createHmac("sha1", tok).update(url + Object.keys(form).sort().map((k) => k + form[k]).join("")).digest("base64");
  const sig = got ?? "";
  return sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

const byNumber = async (deps: Deps, to: string | undefined) => {
  const n = normalizePhone(to);
  return n ? (await deps.db.query.businesses.findFirst({ where: eq(businesses.twilioNumber, n) })) ?? null : null;
};

/** An incoming call: ring the business's phone for 20 seconds; if there's no phone to ring, text back straight away. */
export async function handleVoice(deps: Deps, f: Record<string, string>) {
  const b = await byNumber(deps, f.To);
  if (!b) return `<Say>Sorry, this number isn't in service.</Say>`;
  const forward = normalizePhone(b.forwardTo ?? b.phone);
  if (!forward || forward === normalizePhone(b.twilioNumber)) {
    await textBack(deps, b, f.From);
    return `<Say>Thanks for calling ${esc(b.name)}. We'll text you right back.</Say>`;
  }
  const action = `${deps.config.apiUrl.replace(/\/$/, "")}/webhooks/twilio/voice/done`;
  return `<Dial timeout="20" answerOnBridge="true" action="${esc(action)}" callerId="${esc(normalizePhone(f.From) ?? b.twilioNumber!)}"><Number>${esc(forward)}</Number></Dial>`;
}

/** After the forwarded call: answered → done; busy, no answer or failed → text the caller and tell the team. */
export async function handleVoiceDone(deps: Deps, f: Record<string, string>) {
  if (f.DialCallStatus === "completed" || f.DialCallStatus === "answered") return `<Hangup/>`;
  const b = await byNumber(deps, f.To);
  if (!b) return `<Hangup/>`;
  await textBack(deps, b, f.From);
  return `<Say>Sorry we missed you. We just sent you a text, and we'll get back to you soon.</Say>`;
}

/** The missed-call text: once per caller every 6 hours. Known clients are greeted by name; new callers become leads. */
export async function textBack(deps: Deps, b: typeof businesses.$inferSelect, from: string | undefined) {
  const phone = normalizePhone(from);
  if (!phone || !settingsOf(b).missedCallTextBack || !entitled(deps, b, "ownPhoneNumber")) return false;
  const window = Math.floor((deps.now?.() ?? new Date()).getTime() / 21_600_000);
  return once(deps, b.id, `missedcall:${phone}:${window}`, async () => {
    const digits = phone.replace(/\D/g, "");
    const [client] = await deps.db.select().from(clients).where(and(eq(clients.businessId, b.id), sql`regexp_replace(coalesce(${clients.phone}, ''), '[^0-9]', '', 'g') in (${digits}, ${digits.replace(/^1/, "")})`)).limit(1);
    let leadId: string | null = null;
    if (!client) {
      const [existing] = await deps.db.select().from(leads).where(and(eq(leads.businessId, b.id), eq(leads.phone, phone))).limit(1);
      leadId = existing?.id ?? (await deps.db.insert(leads).values({ businessId: b.id, name: "Caller", phone, source: "phone", interest: "Missed call" }).returning())[0]!.id;
    }
    const body = client
      ? `Hi ${client.firstName}, sorry we missed your call at ${b.name}! Text us here and we'll help right away.`
      : `Sorry we missed your call at ${b.name}! Text us here with what you need, or get set up online: ${startUrl(deps, b)}`;
    let status = "logged";
    if (!(client?.smsOptOut) && (await consume(deps, b, "sms", segments(body)))) {
      try { await deps.notify.sms(phone, body, b.twilioNumber ?? undefined); status = "sent"; } catch { status = "failed"; }
    }
    await deps.db.insert(messages).values({ businessId: b.id, clientId: client?.id ?? null, leadId, direction: "out", channel: "sms", address: phone, body, status, source: "missed_call", readAt: new Date() });
    await notifyStaff(deps, b.id, "Missed call", `${client ? `${client.firstName} ${client.lastName}`.trim() : phone} called and nobody answered. We texted them back.`, { data: { clientId: client?.id, leadId, kind: "missed_call" } }).catch(() => 0);
  });
}

import { and, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Deps } from "../context.ts";
import { clients } from "../db/schema.ts";

export const segmentSchema = z.object({
  /** No completed visit in this many days (but at least one ever). */
  lapsedDays: z.number().int().min(1).max(3650).optional(),
  /** Completed a visit within this many days. */
  activeDays: z.number().int().min(1).max(3650).optional(),
  tag: z.string().max(30).optional(),
  careType: z.enum(["grooming", "boarding", "daycare", "scoop", "rental", "event"]).optional(),
  /** true = has a booking coming up; false = has none. */
  hasUpcoming: z.boolean().optional(),
  /** Has a pet with a vaccine expired or expiring in 30 days. */
  vaccineDue: z.boolean().optional(),
  minVisits: z.number().int().min(1).optional(),
  /** Marketing texts go only to clients who opted in. Off for service messages. */
  marketingOnly: z.boolean().default(true),
});
export type Segment = z.infer<typeof segmentSchema>;

const DONE = sql`('completed')`;
const LIVE = sql`('requested','confirmed','checked_in','in_progress','ready')`;

/** Clients matching a segment. Each filter is ANDed. */
export async function segmentClients(deps: Deps, businessId: string, seg: Segment, now = new Date()) {
  const where: SQL[] = [eq(clients.businessId, businessId)];
  if (seg.marketingOnly) where.push(eq(clients.marketingOptIn, true));
  if (seg.tag) where.push(sql`${seg.tag} = any(${clients.tags})`);
  const care = seg.careType ? sql` and a.care_type = ${seg.careType}` : sql``;
  const lastVisit = sql`(select max(coalesce(a.starts_at, a.check_in::timestamptz)) from appointments a where a.client_id = ${clients.id} and a.status in ${DONE}${care})`;
  const visits = sql`(select count(*) from appointments a where a.client_id = ${clients.id} and a.status in ${DONE}${care})`;
  const upcoming = sql`exists (select 1 from appointments a where a.client_id = ${clients.id} and a.status in ${LIVE}${care} and coalesce(a.starts_at, a.check_in::timestamptz) >= ${now.toISOString()}::timestamptz)`;
  if (seg.lapsedDays) where.push(sql`${lastVisit} < ${new Date(now.getTime() - seg.lapsedDays * 86_400_000).toISOString()}::timestamptz`);
  if (seg.activeDays) where.push(sql`${lastVisit} >= ${new Date(now.getTime() - seg.activeDays * 86_400_000).toISOString()}::timestamptz`);
  if (seg.minVisits) where.push(sql`${visits} >= ${seg.minVisits}`);
  if (seg.careType && !seg.lapsedDays && !seg.activeDays && !seg.minVisits && seg.hasUpcoming === undefined) where.push(sql`${visits} > 0 or ${upcoming}`);
  if (seg.hasUpcoming === true) where.push(upcoming);
  if (seg.hasUpcoming === false) where.push(sql`not ${upcoming}`);
  if (seg.vaccineDue) {
    const soon = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
    where.push(sql`exists (select 1 from pets p, jsonb_array_elements(p.vaccines) v where p.client_id = ${clients.id} and p.active and (v->>'expiresOn') <= ${soon})`);
  }
  return deps.db.select().from(clients).where(and(...where)).orderBy(clients.firstName).limit(5000);
}


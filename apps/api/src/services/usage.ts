import { and, eq, sql } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { HttpError } from "../lib/http.ts";
import { FEATURES, has, METERS, planOf, PLANS, tierFor, type Feature, type Meter } from "../lib/plans.ts";
import { usageCounters } from "../db/schema.ts";
import { once } from "./messaging.ts";
import { notifyStaff } from "./push.ts";

type Biz = Pick<Business, "id" | "plan" | "subscriptionStatus" | "trialEndsAt">;
export const monthOf = (d: Date) => d.toISOString().slice(0, 7);
const now = (deps: Deps) => deps.now?.() ?? new Date();

export const plan = (deps: Deps, b: Biz) => planOf(b, now(deps));
export const entitled = (deps: Deps, b: Biz, f: Feature) => has(plan(deps, b), f);

/** Throws 402 with an upgrade message when the business's plan doesn't include `f`. */
export function requireFeature(deps: Deps, b: Biz, f: Feature) {
  if (entitled(deps, b, f)) return;
  const t = tierFor(f);
  throw new HttpError(402, `${FEATURES[f]} is on the ${PLANS[t].name} plan. Upgrade in Settings → Plan.`, "upgrade_required");
}

/**
 * Uses `n` of a monthly meter if it fits under the plan's limit. Atomic: two sends racing for the last text can't
 * both win. Tells the owners once at 80% and once at 100%. Returns false when the limit is reached.
 */
export async function consume(deps: Deps, b: Biz, meter: Meter, n = 1): Promise<boolean> {
  const limit = plan(deps, b).limits[meter];
  const month = monthOf(now(deps));
  const cap = limit ?? 2_000_000_000;
  const rows = await deps.db.execute<{ count: number }>(sql`
    insert into usage_counters (business_id, month, meter, count) select ${b.id}, ${month}, ${meter}, ${n}::int where ${n}::int <= ${cap}::int
    on conflict (business_id, month, meter) do update set count = usage_counters.count + ${n}::int
    where usage_counters.count + ${n}::int <= ${cap}::int
    returning count`);
  const used = rows.rows[0]?.count;
  if (used === undefined) {
    // Past the plan's limit: use bought credits, if any (atomic, so two sends can't spend the same credit).
    const left = await deps.db.execute<{ left: number }>(sql`
      update businesses set credits = jsonb_set(credits, ${`{${meter}}`}::text[], to_jsonb(coalesce((credits->>${meter})::int, 0) - ${n}::int))
      where id = ${b.id} and coalesce((credits->>${meter})::int, 0) >= ${n}::int
      returning (credits->>${meter})::int as left`);
    if (left.rows.length) {
      await deps.db.execute(sql`update usage_counters set count = count + ${n}::int where business_id = ${b.id} and month = ${month} and meter = ${meter}`);
      if (left.rows[0]!.left === 0) await warn(deps, b, meter, month, 101, limit ?? 0);
      return true;
    }
    if (limit !== null) await warn(deps, b, meter, month, 100, limit);
    return false;
  }
  if (limit !== null && used >= limit * 0.8 && used - n < limit * 0.8) await warn(deps, b, meter, month, 80, limit);
  return true;
}

async function warn(deps: Deps, b: Biz, meter: Meter, month: string, pct: number, limit: number) {
  const what = METERS[meter].toLowerCase();
  const after = meter === "sms" ? "Texts switch to email until the 1st." : "The AI pauses until the 1st, and the AI receptionist hands texts to your team.";
  const title = pct === 101 ? `Extra ${what} used up` : pct === 100 ? `Monthly ${what} limit reached` : `${pct}% of this month's ${what} used`;
  const text = pct === 101 ? `You've used all the extra ${what} you bought. ${after} Buy more in Settings → Plan.`
    : pct === 100 ? `You've used all ${limit} ${what} this month. ${after} Buy a pack or upgrade in Settings → Plan.` : `You've used ${Math.round(limit * 0.8)} of ${limit} ${what} this month.`;
  await once(deps, b.id, `usage:${meter}:${month}:${pct}`, () => notifyStaff(deps, b.id, title, text, { data: { kind: "usage" } }).catch(() => 0)).catch(() => false);
}

/** This month's usage against the plan, for the Settings plan page. */
export async function usageOf(deps: Deps, b: Biz) {
  const month = monthOf(now(deps));
  const rows = await deps.db.select().from(usageCounters).where(and(eq(usageCounters.businessId, b.id), eq(usageCounters.month, month)));
  const p = plan(deps, b);
  const credits = ("credits" in b ? (b as { credits?: Record<string, number> }).credits : undefined) ?? {};
  return (Object.keys(METERS) as Meter[]).map((m) => ({ meter: m, label: METERS[m], used: rows.find((r) => r.meter === m)?.count ?? 0, limit: p.limits[m], extra: credits[m] ?? 0 }));
}

/** Adds bought credits to a business (packs). */
export async function addCredits(deps: Deps, businessId: string, meter: Meter, n: number) {
  await deps.db.execute(sql`update businesses set credits = jsonb_set(credits, ${`{${meter}}`}::text[], to_jsonb(coalesce((credits->>${meter})::int, 0) + ${n}::int)) where id = ${businessId}`);
}

/** The plan's extra card fee for an amount (Bakers: 0.5%), added to the platform's application fee. */
export async function planCardFee(deps: Deps, b: Biz, amount: number) {
  const { cardMarkupPct } = await import("../lib/plans.ts");
  return Math.round((amount * cardMarkupPct(plan(deps, b))) / 100);
}

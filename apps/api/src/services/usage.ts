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
    insert into usage_counters (business_id, month, meter, count) select ${b.id}, ${month}, ${meter}, ${n} where ${n} <= ${cap}
    on conflict (business_id, month, meter) do update set count = usage_counters.count + ${n}
    where usage_counters.count + ${n} <= ${cap}
    returning count`);
  const used = rows.rows[0]?.count;
  if (used === undefined) {
    if (limit !== null) await warn(deps, b, meter, month, 100, limit);
    return false;
  }
  if (limit !== null && used >= limit * 0.8 && used - n < limit * 0.8) await warn(deps, b, meter, month, 80, limit);
  return true;
}

async function warn(deps: Deps, b: Biz, meter: Meter, month: string, pct: number, limit: number) {
  const what = METERS[meter].toLowerCase();
  const after = meter === "sms" ? "Texts switch to email until the 1st." : "The AI pauses until the 1st, and the AI receptionist hands texts to your team.";
  await once(deps, b.id, `usage:${meter}:${month}:${pct}`, () => notifyStaff(deps, b.id, pct === 100 ? `Monthly ${what} limit reached` : `${pct}% of this month's ${what} used`,
    pct === 100 ? `You've used all ${limit} ${what} this month. ${after} Upgrade in Settings → Plan for more.` : `You've used ${Math.round(limit * 0.8)} of ${limit} ${what} this month.`, { data: { kind: "usage" } }).catch(() => 0)).catch(() => false);
}

/** This month's usage against the plan, for the Settings plan page. */
export async function usageOf(deps: Deps, b: Biz) {
  const month = monthOf(now(deps));
  const rows = await deps.db.select().from(usageCounters).where(and(eq(usageCounters.businessId, b.id), eq(usageCounters.month, month)));
  const p = plan(deps, b);
  return (Object.keys(METERS) as Meter[]).map((m) => ({ meter: m, label: METERS[m], used: rows.find((r) => r.meter === m)?.count ?? 0, limit: p.limits[m] }));
}

import { and, eq, inArray } from "drizzle-orm";
import type { Deps } from "../context.ts";
import { memberships, pushTokens } from "../db/schema.ts";

/** Push to a set of users (one audience: the customer app or business mode). Drops tokens Expo says are dead. */
export async function pushToUsers(deps: Deps, userIds: string[], audience: "customer" | "staff", title: string, body: string, data: Record<string, unknown> = {}) {
  if (!deps.push || !userIds.length) return 0;
  const tokens = await deps.db.select().from(pushTokens).where(and(inArray(pushTokens.userId, userIds), eq(pushTokens.audience, audience)));
  if (!tokens.length) return 0;
  const { invalid } = await deps.push.send(tokens.map((t) => ({ to: t.token, title, body, data })));
  if (invalid.length) await deps.db.delete(pushTokens).where(inArray(pushTokens.token, invalid));
  return tokens.length - invalid.length;
}

/** Notify the team: front desk and up always; a staff member only about their own visits (pass staffId). */
export async function notifyStaff(deps: Deps, businessId: string, title: string, body: string, opts: { staffId?: string | null; data?: Record<string, unknown> } = {}) {
  const rows = await deps.db.select().from(memberships).where(eq(memberships.businessId, businessId));
  const ids = rows.filter((m) => m.role !== "staff" || (opts.staffId && m.staffId === opts.staffId)).map((m) => m.userId);
  return pushToUsers(deps, ids, "staff", title, body, { businessId, ...opts.data });
}

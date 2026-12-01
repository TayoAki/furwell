import { and, eq, inArray } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { businesses, memberships, siteDomains, users } from "../db/schema.ts";
import { HttpError } from "../lib/http.ts";

/** "https://WWW.Example.com/path" → "www.example.com". Rejects things that can't be a business's own domain. */
export function normalizeDomain(input: string): string {
  const d = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d)) throw new HttpError(400, "Enter a domain like www.yourbusiness.com.", "bad_domain");
  if (/(^|\.)(railway\.app|up\.railway\.app|railway\.com|furwell\.app|localhost)$/.test(d)) throw new HttpError(400, "Use a domain you own.", "bad_domain");
  return d;
}

/** Active domains (for CORS and host routing), cached briefly. */
let cache: { at: number; map: Map<string, string> } | null = null;
export async function activeDomains(deps: Deps, fresh = false) {
  if (!fresh && cache && Date.now() - cache.at < 60_000) return cache.map;
  const rows = await deps.db.select({ domain: siteDomains.domain, slug: businesses.slug }).from(siteDomains).innerJoin(businesses, eq(businesses.id, siteDomains.businessId)).where(eq(siteDomains.status, "active"));
  cache = { at: Date.now(), map: new Map(rows.map((r) => [r.domain, r.slug])) };
  return cache.map;
}
export const forgetDomains = () => { cache = null; };

/** Ask Railway how DNS looks; flip to active once records and certificate are good, and tell the owner. */
export async function checkDomain(deps: Deps, id: string) {
  const row = await deps.db.query.siteDomains.findFirst({ where: eq(siteDomains.id, id) });
  if (!row || !row.providerId || !deps.domains) return row ?? null;
  try {
    const st = await deps.domains.status(row.providerId);
    const live = st.verified;
    const [next] = await deps.db.update(siteDomains).set({ records: st.records, checkedAt: new Date(), error: null, ...(live && row.status !== "active" ? { status: "active", verifiedAt: new Date() } : {}) }).where(eq(siteDomains.id, id)).returning();
    if (live && row.status !== "active") {
      forgetDomains();
      const owners = await deps.db.select({ email: users.email }).from(users).innerJoin(memberships, eq(memberships.userId, users.id)).where(and(eq(memberships.businessId, row.businessId), inArray(memberships.role, ["owner", "manager"])));
      for (const o of owners) await deps.notify.email(o.email, `${row.domain} is live`, `Your website now opens at https://${row.domain}. It can take a few more minutes for the security certificate everywhere.`).catch(() => {});
    }
    return next!;
  } catch (e) {
    const [next] = await deps.db.update(siteDomains).set({ checkedAt: new Date(), error: e instanceof Error ? e.message.slice(0, 300) : "Check failed" }).where(eq(siteDomains.id, id)).returning();
    return next!;
  }
}

export async function primaryDomain(deps: Deps, b: Business) {
  const rows = await deps.db.select().from(siteDomains).where(and(eq(siteDomains.businessId, b.id), eq(siteDomains.status, "active")));
  return rows.sort((a, c) => (a.domain.startsWith("www.") ? -1 : 0) - (c.domain.startsWith("www.") ? -1 : 0))[0]?.domain ?? null;
}

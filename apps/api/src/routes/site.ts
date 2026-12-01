import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Deps, Env } from "../context.ts";
import { businesses, reviews, services, settingsOf, staff, type SiteConfig } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError, notFound } from "../lib/http.ts";
import { loadZones } from "../services/routing.ts";
import { generateSite, siteOf } from "../services/site.ts";

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex color like #2f7d4f.");
const url = z.string().url().max(500).nullable();
const sitePatch = z.object({
  published: z.boolean(),
  headline: z.string().max(120),
  subhead: z.string().max(400),
  about: z.string().max(1200),
  brandColor: hex,
  logoUrl: url,
  heroImageUrl: url,
  showPricing: z.boolean(),
  showReviews: z.boolean(),
  showArea: z.boolean(),
  faq: z.array(z.object({ q: z.string().min(1).max(200), a: z.string().min(1).max(800) })).max(12),
}).partial();

/** Owner side: read, edit, regenerate. */
export function siteAdmin(deps: Deps) {
  const r = new Hono<Env>();
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));
  const link = (slug: string) => `${deps.config.webUrl}/s/${slug}`;
  r.get("/:businessId/site", can("business.manage"), (c) => { const b = c.get("business"); return c.json({ site: siteOf(b), url: link(b.slug), aiAvailable: !!deps.ai }); });
  r.patch("/:businessId/site", can("business.manage"), async (c) => {
    const p = await body(c, sitePatch);
    const b = c.get("business");
    const [row] = await deps.db.update(businesses).set({ site: { ...((b.site ?? {}) as SiteConfig), ...p } }).where(eq(businesses.id, b.id)).returning();
    return c.json({ site: siteOf(row!), url: link(b.slug) });
  });
  r.post("/:businessId/site/reset", can("business.manage"), async (c) => {
    const b = c.get("business");
    const keep = (b.site ?? {}) as SiteConfig;
    const [row] = await deps.db.update(businesses).set({ site: { published: keep.published, brandColor: keep.brandColor, logoUrl: keep.logoUrl, heroImageUrl: keep.heroImageUrl } }).where(eq(businesses.id, b.id)).returning();
    return c.json({ site: siteOf(row!), url: link(b.slug) });
  });
  r.post("/:businessId/site/generate", can("business.manage"), async (c) => {
    if (!deps.ai) throw new HttpError(503, "AI writing isn't switched on yet (ANTHROPIC_API_KEY).", "ai_off");
    const b = c.get("business");
    return c.json({ site: await generateSite(deps, b), url: link(b.slug) });
  });
  return r;
}

/** Public side: everything the site page renders, in one call. */
export function sitePublic(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;
  r.get("/sites/:slug", async (c) => {
    const b = await db.query.businesses.findFirst({ where: eq(businesses.slug, c.req.param("slug")) });
    if (!b) throw notFound("Site");
    const site = siteOf(b);
    if (!site.published && c.req.query("preview") !== "1") throw new HttpError(404, "This site isn't published.", "unpublished");
    const [svc, team, recent, zones, hrs] = await Promise.all([
      db.select({ id: services.id, name: services.name, description: services.description, careType: services.careType, frequency: services.frequency, price: services.price, duration: services.duration, isAddon: services.isAddon })
        .from(services).where(and(eq(services.businessId, b.id), eq(services.active, true), eq(services.bookableOnline, true))).orderBy(asc(services.careType), asc(services.sort), asc(services.name)),
      db.select({ name: staff.name, title: staff.title, bio: staff.bio }).from(staff).where(and(eq(staff.businessId, b.id), eq(staff.active, true), eq(staff.bookableOnline, true))).limit(12),
      db.select({ rating: reviews.rating, body: reviews.body, createdAt: reviews.createdAt }).from(reviews).where(and(eq(reviews.businessId, b.id), gte(reviews.rating, 4))).orderBy(desc(reviews.createdAt)).limit(6),
      loadZones(deps, b.id),
      db.execute<{ weekday: number; open: number; close: number }>(sql`select h.weekday, min(h.start_min)::int open, max(h.end_min)::int close from staff_hours h join staff s on s.id = h.staff_id where s.business_id = ${b.id} and s.active and s.bookable_online group by h.weekday order by h.weekday`),
    ]);
    const st = settingsOf(b);
    return c.json({
      site,
      business: { slug: b.slug, name: b.name, kind: b.kind, careTypes: b.careTypes, phone: b.phone, email: b.email, city: b.city, region: b.region, address: b.kind === "salon" || b.kind === "hybrid" || b.kind === "facility" ? b.address : null, ratingAvg: b.ratingAvg, ratingCount: b.ratingCount, timezone: b.timezone, acceptsOnlinePayment: b.chargesEnabled },
      services: svc,
      staff: team,
      reviews: recent.filter((x) => x.body.trim().length > 10),
      serviceArea: zones.map((z) => ({ name: z.name, weekdays: z.weekdays, zips: z.zips })),
      hours: hrs.rows,
      policy: { cancelWindowHours: st.cancelWindowHours, depositPct: st.depositPct },
    });
  });
  return r;
}

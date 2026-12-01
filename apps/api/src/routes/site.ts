import { consume, entitled, requireFeature } from "../services/usage.ts";
import { and, asc, count, desc, eq, gte, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Deps, Env } from "../context.ts";
import { businesses, reviews, services, settingsOf, siteDomains, siteEvents, staff, type SiteConfig } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError, notFound } from "../lib/http.ts";
import { loadZones } from "../services/routing.ts";
import { activeDomains, checkDomain, forgetDomains, normalizeDomain, primaryDomain } from "../services/domains.ts";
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
  ga4Id: z.string().regex(/^G-[A-Z0-9]{4,12}$/, "Google Analytics IDs look like G-XXXXXXX.").nullable(),
  metaPixelId: z.string().regex(/^\d{8,20}$/, "Meta Pixel IDs are 8 to 20 digits.").nullable(),
  showGallery: z.boolean(),
  gallery: z.array(z.object({ url: z.string().url().max(500), caption: z.string().max(120).optional() })).max(12, "Up to 12 photos."),
  beforeAfter: z.array(z.object({ before: z.string().url().max(500), after: z.string().url().max(500), caption: z.string().max(120).optional() })).max(6, "Up to 6 before-and-after pairs."),
}).partial();

const EVENT_TYPES = ["view", "cta", "zip_served", "zip_unserved", "step", "signup", "lead"] as const;
const eventBody = z.object({
  session: z.string().regex(/^[a-z0-9]{8,40}$/),
  events: z.array(z.object({
    type: z.enum(EVENT_TYPES),
    path: z.string().max(200).default(""),
    step: z.number().int().min(0).max(20).optional(),
    referrer: z.string().max(300).optional(),
    utm: z.object({ source: z.string().max(80).optional(), medium: z.string().max(80).optional(), campaign: z.string().max(120).optional() }).optional(),
    device: z.enum(["mobile", "tablet", "desktop"]).optional(),
  })).min(1).max(20),
});
/** Only the referring site's host is kept ("google.com"), never the full URL. */
const refHost = (r?: string) => { try { return r ? new URL(r).hostname.replace(/^www\./, "").slice(0, 120) : null; } catch { return null; } };

/** Owner side: read, edit, regenerate. */
export function siteAdmin(deps: Deps) {
  const r = new Hono<Env>();
  r.use("*", authed(deps));
  r.use("/:businessId/*", member(deps));
  const fallback = (slug: string) => `${deps.config.webUrl}/s/${slug}`;
  const urlOf = async (b: Parameters<typeof primaryDomain>[1]) => { const d = await primaryDomain(deps, b); return d ? `https://${d}` : fallback(b.slug); };
  r.get("/:businessId/site", can("business.manage"), async (c) => { const b = c.get("business"); return c.json({ site: siteOf(b), url: await urlOf(b), furwellUrl: fallback(b.slug), aiAvailable: !!deps.ai, domainsAvailable: !!deps.domains }); });
  r.patch("/:businessId/site", can("business.manage"), async (c) => {
    const p = await body(c, sitePatch);
    if ((p.ga4Id || p.metaPixelId) && !entitled(deps, c.get("business"), "adTracking")) requireFeature(deps, c.get("business"), "adTracking");
    const b = c.get("business");
    const [row] = await deps.db.update(businesses).set({ site: { ...((b.site ?? {}) as SiteConfig), ...p } }).where(eq(businesses.id, b.id)).returning();
    return c.json({ site: siteOf(row!), url: await urlOf(row!) });
  });
  r.post("/:businessId/site/reset", can("business.manage"), async (c) => {
    const b = c.get("business");
    const keep = (b.site ?? {}) as SiteConfig;
    const [row] = await deps.db.update(businesses).set({ site: { published: keep.published, brandColor: keep.brandColor, logoUrl: keep.logoUrl, heroImageUrl: keep.heroImageUrl, ga4Id: keep.ga4Id, metaPixelId: keep.metaPixelId, gallery: keep.gallery, beforeAfter: keep.beforeAfter, showGallery: keep.showGallery } }).where(eq(businesses.id, b.id)).returning();
    return c.json({ site: siteOf(row!), url: await urlOf(row!) });
  });
  r.post("/:businessId/site/generate", can("business.manage"), async (c) => {
    if (!deps.ai) throw new HttpError(503, "AI writing isn't switched on yet (ANTHROPIC_API_KEY).", "ai_off");
    const b = c.get("business");
    if (!(await consume(deps, b, "ai"))) throw new HttpError(429, "You've used this month's AI messages. They reset on the 1st, or upgrade in Settings → Plan.", "ai_limit");
    return c.json({ site: await generateSite(deps, b), url: await urlOf(b) });
  });

  /* ---------------------------------- own domains ---------------------------------- */
  r.get("/:businessId/site/domains", can("business.manage"), async (c) => {
    const rows = await deps.db.select().from(siteDomains).where(eq(siteDomains.businessId, c.get("business").id)).orderBy(asc(siteDomains.createdAt));
    return c.json({ available: !!deps.domains, domains: rows });
  });
  r.post("/:businessId/site/domains", can("business.manage"), async (c) => {
    requireFeature(deps, c.get("business"), "customDomain");
    if (!deps.domains) throw new HttpError(503, "Custom domains aren't switched on yet (RAILWAY_API_TOKEN on the API).", "domains_off");
    const p = await body(c, z.object({ domain: z.string().min(3).max(260) }));
    const domain = normalizeDomain(p.domain);
    const b = c.get("business");
    const mine = await deps.db.select({ id: siteDomains.id }).from(siteDomains).where(eq(siteDomains.businessId, b.id));
    if (mine.length >= 2) throw new HttpError(400, "You can connect up to two domains (for example yourbusiness.com and www.yourbusiness.com).", "domain_limit");
    if (await deps.db.query.siteDomains.findFirst({ where: eq(siteDomains.domain, domain) })) throw new HttpError(409, "That domain is already connected to a Furwell site.", "domain_taken");
    let added;
    try { added = await deps.domains.add(domain); } catch (e) { throw new HttpError(400, `Couldn't add ${domain}: ${e instanceof Error ? e.message.replace(/^Railway: /, "") : "try again"}`, "domain_rejected"); }
    const [row] = await deps.db.insert(siteDomains).values({ businessId: b.id, domain, providerId: added.id, records: added.records, status: added.verified ? "active" : "pending", ...(added.verified ? { verifiedAt: new Date() } : {}) }).returning();
    forgetDomains();
    return c.json({ domain: row }, 201);
  });
  r.post("/:businessId/site/domains/:id/check", can("business.manage"), async (c) => {
    const row = await deps.db.query.siteDomains.findFirst({ where: and(eq(siteDomains.id, c.req.param("id")), eq(siteDomains.businessId, c.get("business").id)) });
    if (!row) throw notFound("Domain");
    return c.json({ domain: await checkDomain(deps, row.id) });
  });
  r.delete("/:businessId/site/domains/:id", can("business.manage"), async (c) => {
    const row = await deps.db.query.siteDomains.findFirst({ where: and(eq(siteDomains.id, c.req.param("id")), eq(siteDomains.businessId, c.get("business").id)) });
    if (!row) throw notFound("Domain");
    if (row.providerId && deps.domains) await deps.domains.remove(row.providerId).catch((e) => console.error("[domain remove]", e));
    await deps.db.delete(siteDomains).where(eq(siteDomains.id, row.id));
    forgetDomains();
    return c.json({ ok: true });
  });

  /* ---------------------------------- analytics ---------------------------------- */
  r.get("/:businessId/site/analytics", can("business.manage"), async (c) => {
    const days = Math.min(90, Math.max(1, Number(c.req.query("days") ?? 30) || 30));
    const b = c.get("business");
    const since = new Date((deps.now?.() ?? new Date()).getTime() - days * 86_400_000);
    const where = and(eq(siteEvents.businessId, b.id), gte(siteEvents.at, since));
    const q = <T extends Record<string, unknown>>(x: ReturnType<typeof sql>) => deps.db.execute<T>(x).then((r) => r.rows);
    const [totals] = await q<{ visitors: number; views: number; served: number; unserved: number; started: number; signups: number; leads: number }>(sql`
      select count(distinct session)::int visitors,
        count(*) filter (where type = 'view')::int views,
        count(distinct session) filter (where type = 'zip_served')::int served,
        count(distinct session) filter (where type = 'zip_unserved')::int unserved,
        count(distinct session) filter (where type = 'step')::int started,
        count(distinct session) filter (where type = 'signup')::int signups,
        count(distinct session) filter (where type = 'lead')::int leads
      from site_events where business_id = ${b.id} and at >= ${since}`);
    const steps = await q<{ step: number; sessions: number }>(sql`select step, count(distinct session)::int sessions from site_events where business_id = ${b.id} and at >= ${since} and type = 'step' and step is not null group by step order by step`);
    const daily = await q<{ day: string; visitors: number; signups: number }>(sql`
      select to_char(date_trunc('day', at at time zone ${b.timezone}), 'YYYY-MM-DD') as "day", count(distinct session)::int visitors, count(distinct session) filter (where type = 'signup')::int signups
      from site_events where business_id = ${b.id} and at >= ${since} group by 1 order by 1`);
    const sources = await q<{ source: string; visitors: number }>(sql`
      select coalesce(nullif(utm_source, ''), nullif(referrer, ''), 'Direct') source, count(distinct session)::int visitors
      from site_events where business_id = ${b.id} and at >= ${since} and type = 'view' group by 1 order by 2 desc limit 8`);
    const devices = await q<{ device: string; visitors: number }>(sql`select coalesce(device, 'unknown') device, count(distinct session)::int visitors from site_events where business_id = ${b.id} and at >= ${since} and type = 'view' group by 1 order by 2 desc`);
    const n = (await deps.db.select({ n: count() }).from(siteEvents).where(where))[0]?.n ?? 0;
    const t = totals ?? { visitors: 0, views: 0, served: 0, unserved: 0, started: 0, signups: 0, leads: 0 };
    return c.json({ days, events: n, ...t, conversion: t.visitors ? Math.round((t.signups / t.visitors) * 1000) / 10 : 0, steps, daily, sources, devices });
  });
  return r;
}

/** Public side: everything the site page renders, in one call. */
export function sitePublic(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;

  /** The web app asks which site a custom domain belongs to. */
  r.get("/domains/resolve", async (c) => {
    const host = (c.req.query("host") ?? "").toLowerCase().replace(/:\d+$/, "");
    const slug = (await activeDomains(deps)).get(host);
    if (!slug) throw notFound("Domain");
    return c.json({ slug }, 200, { "cache-control": "public, max-age=60" });
  });

  /** Cookieless analytics beacon. Stores event type, page, referring site and UTM tags only. */
  r.post("/sites/:slug/events", async (c) => {
    const p = await body(c, eventBody);
    const b = await db.query.businesses.findFirst({ where: eq(businesses.slug, c.req.param("slug")), columns: { id: true } });
    if (!b) throw notFound("Site");
    await db.insert(siteEvents).values(p.events.map((e) => ({ businessId: b.id, session: p.session, type: e.type, path: e.path, step: e.step ?? null, referrer: refHost(e.referrer), utmSource: e.utm?.source ?? null, utmMedium: e.utm?.medium ?? null, utmCampaign: e.utm?.campaign ?? null, device: e.device ?? null })));
    return c.body(null, 204);
  });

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

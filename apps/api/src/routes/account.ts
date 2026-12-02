import { and, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Deps, Env } from "../context.ts";
import { businesses, DEFAULT_SETTINGS, invites, locations, lodgingUnits, pickupWindows, memberships, orgMembers, services, staff, staffHours, users } from "../db/schema.ts";
import { slugify } from "../lib/crypto.ts";
import { randomBytes } from "node:crypto";
import { authed, signOut, startLogin, verifyLogin } from "../lib/auth.ts";
import { body, HttpError } from "../lib/http.ts";
import { INDUSTRY_KEYS, industryOf, type IndustryKey } from "@furwell/core";
import { locate } from "../services/routing.ts";

const careType = z.enum(["grooming", "boarding", "daycare", "scoop", "rental", "event"]);
const sizes = (s: number, m: number, l: number, g: number) => ({ small: s, medium: m, large: l, giant: g });

/** A sensible starting catalog so a new business can take bookings in minutes. Prices in cents. */
const STARTER = {
  grooming: [
    { name: "Full groom", category: "Grooming", duration: sizes(75, 90, 120, 150), price: sizes(6500, 8500, 11000, 14000), bufferMin: 15, description: "Bath, blow-dry, haircut, nail trim, ear clean and sanitary tidy." },
    { name: "Bath & brush", category: "Grooming", duration: sizes(45, 60, 75, 90), price: sizes(4000, 5500, 7000, 9000), bufferMin: 10, description: "Shampoo, conditioner, blow-dry, brush-out, ears and nails." },
    { name: "Nail trim", category: "Add-ons", duration: sizes(15, 15, 15, 20), price: sizes(1800, 1800, 1800, 2200), bufferMin: 0, isAddon: true, description: "Clip and file." },
  ],
  boarding: [{ name: "Overnight boarding", category: "Boarding", duration: sizes(0, 0, 0, 0), price: sizes(4500, 5000, 5500, 6500), bufferMin: 0, description: "Per night. Includes two walks and feeding." }],
  // Pooper scooper: price tiers are 1 / 2 / 3 / 4 dogs, per visit.
  scoop: [
    { name: "Weekly yard cleanup", category: "Yard service", frequency: "weekly", duration: sizes(15, 15, 20, 25), price: sizes(1800, 2100, 2400, 2700), bufferMin: 0, description: "Every week, same day. We pick up every pile, bag it and haul it away, and leave the gate closed." },
    { name: "Every other week", category: "Yard service", frequency: "biweekly", duration: sizes(20, 20, 25, 30), price: sizes(2500, 2900, 3300, 3700), bufferMin: 0, description: "A full cleanup every two weeks." },
    { name: "Twice a week", category: "Yard service", frequency: "twice_weekly", duration: sizes(15, 15, 20, 20), price: sizes(1500, 1700, 1900, 2100), bufferMin: 0, description: "Two visits a week for busy yards and multi-dog homes." },
    { name: "One-time cleanup", category: "Yard service", frequency: "once", duration: sizes(45, 60, 75, 90), price: sizes(9500, 11000, 12500, 14000), bufferMin: 0, description: "A deep clean to get started or before a party. Big backlogs may cost more." },
  ],
  daycare: [{ name: "Full day daycare", category: "Daycare", duration: sizes(0, 0, 0, 0), price: sizes(3500, 3500, 3800, 4000), bufferMin: 0, description: "Supervised group play, 7am–7pm." }],
} as const;

export function accountRoutes(deps: Deps) {
  const r = new Hono<Env>();
  const db = deps.db;

  r.post("/auth/start", async (c) => {
    const p = await body(c, z.object({ email: z.string().email().max(200) }));
    return c.json({ ok: true, ...(await startLogin(deps, p.email)) });
  });

  r.post("/auth/verify", async (c) => {
    const p = await body(c, z.object({ email: z.string().email(), code: z.string().regex(/^\d{6}$/) }));
    const { token, user } = await verifyLogin(deps, p.email, p.code);
    return c.json({ token, user });
  });

  r.post("/auth/sign-out", async (c) => {
    await signOut(deps, c.req.header("authorization"));
    return c.body(null, 204);
  });

  r.use("/me", authed(deps));
  r.use("/me/*", authed(deps));
  r.use("/businesses", authed(deps));

  /** Profile + every business the caller works at. Accepts pending team invites for this email. */
  r.get("/me", async (c) => {
    const u = c.get("user");
    const pending = await db.select().from(invites).where(and(eq(invites.email, u.email), isNull(invites.acceptedAt)));
    for (const inv of pending) {
      await db.insert(memberships).values({ businessId: inv.businessId, userId: u.id, role: inv.role, staffId: inv.staffId }).onConflictDoNothing();
      await db.update(invites).set({ acceptedAt: new Date() }).where(eq(invites.id, inv.id));
    }
    const rows = await db
      .select({ id: businesses.id, slug: businesses.slug, name: businesses.name, role: memberships.role, staffId: memberships.staffId, subscriptionStatus: businesses.subscriptionStatus })
      .from(memberships)
      .innerJoin(businesses, eq(businesses.id, memberships.businessId))
      .where(eq(memberships.userId, u.id));
    const viaOrg = await db
      .select({ id: businesses.id, slug: businesses.slug, name: businesses.name, subscriptionStatus: businesses.subscriptionStatus })
      .from(orgMembers)
      .innerJoin(businesses, eq(businesses.orgId, orgMembers.orgId))
      .where(and(eq(orgMembers.userId, u.id), eq(orgMembers.role, "admin")));
    const extra = viaOrg.filter((x) => !rows.some((r) => r.id === x.id)).map((x) => ({ ...x, role: "owner" as const, staffId: null, viaOrg: true }));
    return c.json({ user: u, businesses: [...rows, ...extra] });
  });

  r.patch("/me", async (c) => {
    const p = await body(c, z.object({ name: z.string().min(1).max(80).optional(), phone: z.string().max(30).nullable().optional() }));
    const [row] = await db.update(users).set(p).where(eq(users.id, c.get("user").id)).returning();
    return c.json({ user: row });
  });

  /** Sign a business up: business + owner membership + first location + (optionally) the owner as a groomer + starter catalog. */
  r.post("/businesses", async (c) => {
    const p = await body(c, z.object({
      name: z.string().min(2).max(80),
      kind: z.enum(["salon", "mobile", "facility", "hybrid", "scooper", "rental", "events", "home_bakery", "bakery"]),
      industry: z.enum(INDUSTRY_KEYS as [IndustryKey, ...IndustryKey[]]).default("pets"),
      careTypes: z.array(careType).min(1).default(["grooming"]),
      timezone: z.string().refine((tz) => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; } }, "unknown timezone"),
      address: z.string().max(200).optional(),
      city: z.string().max(80).optional(),
      region: z.string().max(80).optional(),
      postalCode: z.string().max(20).optional(),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
      phone: z.string().max(30).optional(),
      ownerIsGroomer: z.boolean().default(true),
      starterCatalog: z.boolean().default(true),
      lodgingUnits: z.number().int().min(0).max(200).default(0),
    }));
    const u = c.get("user");
    const now = deps.now?.() ?? new Date();
    const base = slugify(p.name);
    const ind = industryOf(p.industry);
    const kind = ind.kinds.find((k) => k.kind === p.kind);
    if (ind.comingSoon) throw new HttpError(400, `${ind.name} is coming soon. We'll let you know when it opens.`, "coming_soon");
    if (!kind) throw new HttpError(400, `${ind.name} businesses can be: ${ind.kinds.map((k) => k.label).join(", ")}.`, "bad_kind");
    // Other trades use only the service types their kind runs on (a lawn company is all route visits).
    if (p.industry !== "pets") p.careTypes = [...kind.careTypes];
    if (p.kind === "scooper" && !p.careTypes.includes("scoop")) p.careTypes = ["scoop", ...p.careTypes.filter((x) => x !== "grooming")];
    if (p.address && p.lat === undefined) {
      const g = await locate(deps, { address: [p.address, p.city, p.region].filter(Boolean).join(", ") });
      if (g.lat != null) Object.assign(p, { lat: g.lat, lng: g.lng, postalCode: p.postalCode ?? g.zip ?? undefined });
    }
    const result = await db.transaction(async (tx) => {
      let slug = base;
      for (let i = 2; await tx.query.businesses.findFirst({ where: eq(businesses.slug, slug) }); i++) slug = `${base}-${i}`;
      const [b] = await tx
        .insert(businesses)
        .values({
          slug,
          name: p.name,
          kind: p.kind,
          industry: p.industry,
          careTypes: p.careTypes,
          timezone: p.timezone,
          address: p.address,
          city: p.city,
          region: p.region,
          postalCode: p.postalCode,
          lat: p.lat,
          lng: p.lng,
          phone: p.phone,
          email: u.email,
          // Rentals hold the date with a deposit and book further out than appointments.
          settings: p.kind === "rental" ? { ...DEFAULT_SETTINGS, depositPct: 25, minLeadMin: 24 * 60, maxAdvanceDays: 365 }
            // Event decor: half down holds the date, quotes answered fast.
            : p.kind === "events" ? { ...DEFAULT_SETTINGS, depositPct: 50, minLeadMin: 3 * 24 * 60, maxAdvanceDays: 365, leadAutoReply: true }
            // Bakeries: menu orders are paid in full, custom cakes take half down; no daily cap until they set one.
            : p.kind === "home_bakery" || p.kind === "bakery" ? {
              ...DEFAULT_SETTINGS, depositPct: 50, minLeadMin: 24 * 60, maxAdvanceDays: 90, leadAutoReply: true,
              events: { maxJobsPerDay: 0, leadDays: 1, quoteValidDays: 10 },
              baking: { cottage: p.kind === "home_bakery", icalToken: randomBytes(18).toString("base64url") },
            }
            : DEFAULT_SETTINGS,
          trialEndsAt: new Date(now.getTime() + deps.config.trialDays * 86_400_000),
        })
        .returning();
      const [loc] = await tx.insert(locations).values({ businessId: b!.id, name: p.kind === "mobile" || p.kind === "scooper" ? "Van 1" : p.kind === "rental" ? "Warehouse" : p.kind === "events" ? "Studio" : p.kind === "home_bakery" ? "Home kitchen" : "Main", address: p.address, lat: p.lat, lng: p.lng, isMobileBase: p.kind === "mobile" || p.kind === "scooper" }).returning();
      let staffId: string | null = null;
      if (p.ownerIsGroomer && (p.kind === "scooper" || p.kind === "rental" || p.kind === "events" || p.kind === "home_bakery" || p.kind === "bakery")) {
        // Scoopers run a route Mon–Fri 8:00–16:00 starting from the business address.
        const [s] = await tx.insert(staff).values({ businessId: b!.id, locationId: loc!.id, name: u.name || "Owner", title: p.industry === "pets" ? "Owner & tech" : `Owner & ${ind.terms.tech}`, vehicle: "Truck 1", baseAddress: p.address, baseLat: p.lat, baseLng: p.lng }).returning();
        staffId = s!.id;
        // Rental crews deliver every day (parties are mostly weekends), 7:00–20:00.
        await tx.insert(staffHours).values((p.kind === "rental" || p.kind === "events" || p.kind === "home_bakery" || p.kind === "bakery" ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5]).map((weekday) => ({ staffId: s!.id, weekday, startMin: p.kind === "rental" || p.kind === "events" ? 420 : 480, endMin: p.kind === "rental" || p.kind === "events" ? 1200 : 960 })));
      } else if (p.ownerIsGroomer && p.careTypes.includes("grooming")) {
        const [s] = await tx.insert(staff).values({ businessId: b!.id, locationId: loc!.id, name: u.name || "Owner", title: `Owner & ${ind.terms.tech}`, ...(p.kind === "mobile" ? { vehicle: "Van 1", baseAddress: p.address, baseLat: p.lat, baseLng: p.lng } : {}) }).returning();
        staffId = s!.id;
        // Tue–Sat 9:00–17:00 with a 12:30–13:00 lunch; edit later in Team.
        await tx.insert(staffHours).values([2, 3, 4, 5, 6].flatMap((weekday) => [
          { staffId: s!.id, weekday, startMin: 540, endMin: 750 },
          { staffId: s!.id, weekday, startMin: 780, endMin: 1020 },
        ]));
      }
      await tx.insert(memberships).values({ businessId: b!.id, userId: u.id, role: "owner", staffId });
      if (p.starterCatalog) {
        const catalog = (ct: (typeof p.careTypes)[number]) => (p.industry === "pets" && ct !== "rental" && ct !== "event" ? STARTER[ct] : ind.starter[ct] ?? []);
        const rows = p.careTypes.flatMap((ct) => catalog(ct).map((s, i) => ({ ...s, careType: ct, businessId: b!.id, sort: i })));
        if (rows.length) await tx.insert(services).values(rows);
      }
      // Bakeries start with a Saturday morning pickup; they add more in Bakery settings.
      if (ind.bakery) await tx.insert(pickupWindows).values({ businessId: b!.id, name: "Saturday pickup", location: p.kind === "home_bakery" ? "Porch pickup" : "At the bakery", weekdays: [6], startMin: 540, endMin: 720, capacity: 0, cutoffHours: 24 });
      if (p.lodgingUnits > 0 && p.careTypes.includes("boarding")) {
        await tx.insert(lodgingUnits).values(Array.from({ length: p.lodgingUnits }, (_, i) => ({ businessId: b!.id, locationId: loc!.id, name: `Kennel ${i + 1}`, sort: i })));
      }
      return b!;
    });
    return c.json({ business: result }, 201);
  });

  return r;
}

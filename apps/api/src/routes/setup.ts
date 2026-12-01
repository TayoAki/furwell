import { requireFeature } from "../services/usage.ts";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Deps, Env } from "../context.ts";
import { businesses } from "../db/schema.ts";
import { authed, can, member } from "../lib/auth.ts";
import { body, HttpError, query } from "../lib/http.ts";
import { runSetup, setupStatus } from "../services/setup.ts";

/** Keys the browser and the app need (publishable only), so they're set once on the API. */
export function publicConfig(deps: Deps) {
  const r = new Hono<Env>();
  r.get("/public/config", (c) => {
    const mapbox = process.env.MAPBOX_PUBLIC_TOKEN ?? (process.env.MAPBOX_TOKEN?.startsWith("pk.") ? process.env.MAPBOX_TOKEN : null);
    c.header("Cache-Control", "public, max-age=300");
    return c.json({ stripePublishableKey: deps.payments.live ? process.env.STRIPE_PUBLISHABLE_KEY ?? null : null, mapboxToken: mapbox ?? null });
  });
  /** What's set up on this server: no secrets, just which keys are in and what's left. */
  r.get("/setup/status", authed(deps), (c) => c.json({ checks: setupStatus() }));
  r.post("/setup/run", authed(deps), async (c) => { await runSetup(deps); return c.json({ checks: setupStatus() }); });
  return r;
}

/** A business's own phone number: search, buy, release. Texts and calls are wired to Furwell's webhooks. */
export function phoneAdmin(deps: Deps) {
  const r = new Hono<Env>();
  r.use("/:businessId/phone-number", authed(deps), member(deps));
  r.use("/:businessId/phone-number/*", authed(deps), member(deps));
  const need = () => { if (!deps.phones) throw new HttpError(503, "Phone numbers need Twilio keys on the server (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN).", "twilio_off"); return deps.phones; };
  r.get("/:businessId/phone-number", can("business.manage"), (c) => {
    const b = c.get("business");
    return c.json({ available: !!deps.phones, number: b.twilioNumber, owned: !!b.twilioNumberSid, forwardTo: b.forwardTo });
  });
  r.get("/:businessId/phone-number/search", can("business.manage"), async (c) => {
    const q = query(c, z.object({ areaCode: z.string().regex(/^\d{3}$/).optional(), zip: z.string().regex(/^\d{5}$/).optional() }));
    const b = c.get("business");
    const area = q.areaCode ?? b.phone?.replace(/\D/g, "").replace(/^1/, "").slice(0, 3);
    let numbers = await need().search({ areaCode: area && area.length === 3 ? area : undefined, nearZip: q.zip ?? (q.areaCode ? undefined : b.postalCode ?? undefined) });
    if (!numbers.length && !q.areaCode && b.postalCode) numbers = await need().search({ nearZip: b.postalCode });
    return c.json({ numbers });
  });
  r.post("/:businessId/phone-number", can("billing.manage"), async (c) => {
    const p = await body(c, z.object({ phoneNumber: z.string().regex(/^\+1\d{10}$/) }));
    const b = c.get("business");
    requireFeature(deps, b, "ownPhoneNumber");
    if (b.twilioNumber) throw new HttpError(409, "This business already has a number. Release it first.", "has_number");
    const api = deps.config.apiUrl.replace(/\/$/, "");
    const got = await need().buy(p.phoneNumber, { sms: `${api}/webhooks/twilio`, voice: `${api}/webhooks/twilio/voice` }, `Furwell · ${b.name}`);
    const [row] = await deps.db.update(businesses).set({ twilioNumber: got.phoneNumber, twilioNumberSid: got.sid, forwardTo: b.forwardTo ?? b.phone }).where(eq(businesses.id, b.id)).returning();
    return c.json({ number: row!.twilioNumber, forwardTo: row!.forwardTo }, 201);
  });
  r.delete("/:businessId/phone-number", can("billing.manage"), async (c) => {
    const b = c.get("business");
    if (b.twilioNumberSid) await need().release(b.twilioNumberSid);
    await deps.db.update(businesses).set({ twilioNumber: null, twilioNumberSid: null }).where(and(eq(businesses.id, b.id)));
    return c.json({ ok: true });
  });
  return r;
}

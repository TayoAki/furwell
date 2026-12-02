import { phoneAdmin, publicConfig } from "./routes/setup.ts";
import { rentalAdmin, rentalPublic } from "./routes/rentals.ts";
import { eventAdmin, eventPublic } from "./routes/events.ts";
import { bakeryAdmin, bakeryPublic } from "./routes/bakery.ts";
import { growthAutoAdmin, portalPublic, voiceRoutes } from "./routes/portal.ts";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import type { Deps, Env } from "./context.ts";
import { HttpError, pgConflict } from "./lib/http.ts";
import { accountRoutes } from "./routes/account.ts";
import { adminRoutes } from "./routes/admin.ts";
import { billingRoutes } from "./routes/billing.ts";
import { fileRoutes } from "./routes/files.ts";
import { publicRoutes } from "./routes/public.ts";
import { routingAdmin, routingPublic } from "./routes/routing.ts";
import { crmAdmin, crmPublic } from "./routes/crm.ts";
import { checkoutAdmin, checkoutPublic } from "./routes/checkout.ts";
import { growthAdmin, marketplace, orgRoutes } from "./routes/growth.ts";
import { aiAdmin, aiPublic } from "./routes/ai.ts";
import { extrasAdmin, extrasPublic } from "./routes/extras.ts";
import { googleRoutes, integrationRoutes, parityAdmin, parityPublic } from "./routes/parity.ts";
import { rateLimit } from "./lib/ratelimit.ts";
import { agentAdmin, mcpRoutes } from "./routes/agent.ts";
import { siteAdmin, sitePublic } from "./routes/site.ts";
import { activeDomains } from "./services/domains.ts";
import { aiSmsHandler } from "./services/ai.ts";
import { handleWaitlistReply } from "./services/waitlist.ts";

export function createApp(deps: Deps) {
  const app = new Hono<Env>();
  app.use("*", secureHeaders());
  // Allowed: the configured app origins, plus businesses' verified own domains (their sites call this API).
  app.use("*", cors({ origin: async (o) => {
    if (!process.env.CORS_ORIGINS) return o;
    if (process.env.CORS_ORIGINS.split(",").includes(o)) return o;
    try { const host = new URL(o).hostname; return (await activeDomains(deps)).has(host) ? o : null; } catch { return null; }
  }, allowHeaders: ["Content-Type", "Authorization"], allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"] }));

  app.get("/health", async (c) => {
    await deps.db.pool.query("select 1");
    return c.json({ ok: true, payments: deps.payments.live ? "stripe" : "fake" });
  });

  app.use("/auth/start", rateLimit(5, 60));
  app.use("/mcp", rateLimit(240, 60));
  app.use("/public/sites/:slug/events", rateLimit(120, 60));
  app.use("/businesses/:businessId/assistant/chat", rateLimit(30, 60));
  app.use("/public/businesses/:slug/promo", rateLimit(20, 60));
  app.use("/public/businesses/:slug/gift-cards/balance", rateLimit(10, 60));
  app.use("/auth/verify", rateLimit(10, 60));
  app.use("/public/businesses/:slug/leads", rateLimit(5, 300));
  app.use("/public/businesses/:slug/assistant", rateLimit(30, 300));
  app.route("/", accountRoutes(deps));
  app.route("/", billingRoutes(deps));
  app.route("/", fileRoutes(deps));
  app.route("/", crmPublic(deps));
  app.route("/", voiceRoutes(deps));
  app.route("/", publicConfig(deps));
  app.route("/businesses", phoneAdmin(deps));
  app.route("/public", portalPublic(deps));
  app.route("/businesses", growthAutoAdmin(deps));
  app.route("/businesses", crmAdmin(deps));
  app.route("/businesses", checkoutAdmin(deps));
  app.route("/businesses", growthAdmin(deps));
  app.route("/businesses", aiAdmin(deps));
  app.route("/businesses", extrasAdmin(deps));
  app.route("/businesses", parityAdmin(deps));
  app.route("/businesses", agentAdmin(deps));
  app.route("/businesses", siteAdmin(deps));
  app.route("/mcp", mcpRoutes(deps));
  app.route("/public", sitePublic(deps));
  app.route("/public", parityPublic(deps));
  app.route("/google", googleRoutes(deps));
  app.route("/integrations", integrationRoutes(deps));
  app.route("/public", extrasPublic(deps));
  app.route("/public", aiPublic(deps));
  const ai = deps.onInboundSms ?? aiSmsHandler(deps);
  deps.onInboundSms = async (r) => { if (!(await handleWaitlistReply(deps, r))) await ai(r); };
  app.route("/orgs", orgRoutes(deps));
  app.route("/public", marketplace(deps));
  app.route("/public", checkoutPublic(deps));
  app.route("/businesses", rentalAdmin(deps));
  app.route("/businesses", eventAdmin(deps));
  app.route("/businesses", bakeryAdmin(deps));
  app.route("/public", bakeryPublic(deps));
  app.route("/public", eventPublic(deps));
  app.route("/public", rentalPublic(deps));
  app.route("/businesses", routingAdmin(deps));
  app.route("/businesses", adminRoutes(deps));
  app.route("/public", routingPublic(deps));
  app.route("/public", publicRoutes(deps));

  deps.internal = async (method, path, token, body) => {
    const res = await app.request(path, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "x-furwell-agent": "1" }, body: body === undefined || method === "GET" ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = { text: text.slice(0, 4000) }; }
    return { status: res.status, json };
  };

  app.notFound((c) => c.json({ message: "Not found.", code: "not_found" }, 404));
  app.onError((e, c) => {
    if (e instanceof HttpError) return c.json({ message: e.message, code: e.code }, e.status as 400);
    if (process.env.SENTRY_DSN) reportError(e, c.req.method, c.req.path);
    const conflict = pgConflict(e);
    if (conflict) return c.json({ message: conflict.message, code: conflict.code }, 409);
    console.error(e);
    return c.json({ message: "Something went wrong on our side. Try again.", code: "server_error" }, 500);
  });
  return app;
}

/** Minimal Sentry envelope post (no SDK): set SENTRY_DSN to get server errors in Sentry. */
function reportError(e: unknown, method: string, path: string) {
  try {
    const dsn = new URL(process.env.SENTRY_DSN!);
    const project = dsn.pathname.replace("/", "");
    const err = e instanceof Error ? e : new Error(String(e));
    const event = { event_id: crypto.randomUUID().replace(/-/g, ""), timestamp: Date.now() / 1000, platform: "node", level: "error", environment: process.env.NODE_ENV ?? "development",
      transaction: `${method} ${path}`, exception: { values: [{ type: err.name, value: err.message, stacktrace: { frames: (err.stack ?? "").split("\n").slice(1, 30).reverse().map((l) => ({ function: l.trim() })) } }] } };
    const body = `${JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString() })}\n${JSON.stringify({ type: "event" })}\n${JSON.stringify(event)}`;
    fetch(`${dsn.protocol}//${dsn.host}/api/${project}/envelope/?sentry_key=${dsn.username}&sentry_version=7`, { method: "POST", body }).catch(() => {});
  } catch { /* never let reporting break a response */ }
}

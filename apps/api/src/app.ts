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
import { aiSmsHandler } from "./services/ai.ts";

export function createApp(deps: Deps) {
  const app = new Hono<Env>();
  app.use("*", secureHeaders());
  app.use("*", cors({ origin: (o) => (process.env.CORS_ORIGINS ? (process.env.CORS_ORIGINS.split(",").includes(o) ? o : null) : o), allowHeaders: ["Content-Type", "Authorization"], allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"] }));

  app.get("/health", async (c) => {
    await deps.db.pool.query("select 1");
    return c.json({ ok: true, payments: deps.payments.live ? "stripe" : "fake" });
  });

  app.route("/", accountRoutes(deps));
  app.route("/", billingRoutes(deps));
  app.route("/", fileRoutes(deps));
  app.route("/", crmPublic(deps));
  app.route("/businesses", crmAdmin(deps));
  app.route("/businesses", checkoutAdmin(deps));
  app.route("/businesses", growthAdmin(deps));
  app.route("/businesses", aiAdmin(deps));
  app.route("/public", aiPublic(deps));
  deps.onInboundSms ??= aiSmsHandler(deps);
  app.route("/orgs", orgRoutes(deps));
  app.route("/public", marketplace(deps));
  app.route("/public", checkoutPublic(deps));
  app.route("/businesses", routingAdmin(deps));
  app.route("/businesses", adminRoutes(deps));
  app.route("/public", routingPublic(deps));
  app.route("/public", publicRoutes(deps));

  app.notFound((c) => c.json({ message: "Not found.", code: "not_found" }, 404));
  app.onError((e, c) => {
    if (e instanceof HttpError) return c.json({ message: e.message, code: e.code }, e.status as 400);
    const conflict = pgConflict(e);
    if (conflict) return c.json({ message: conflict.message, code: conflict.code }, 409);
    console.error(e);
    return c.json({ message: "Something went wrong on our side. Try again.", code: "server_error" }, 500);
  });
  return app;
}

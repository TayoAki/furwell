import { and, eq, gt } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import type { Deps, Env, Role } from "../context.ts";
import { businesses, loginCodes, memberships, orgMembers, sessions, users } from "../db/schema.ts";
import { newCode, newToken, sha256 } from "./crypto.ts";
import { HttpError } from "./http.ts";

const SESSION_DAYS = 60;
const CODE_MINUTES = 10;

export async function startLogin(deps: Deps, rawEmail: string) {
  const email = rawEmail.trim().toLowerCase();
  const code = newCode();
  const now = deps.now?.() ?? new Date();
  await deps.db
    .insert(loginCodes)
    .values({ email, codeHash: sha256(code), expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000), tries: 0 })
    .onConflictDoUpdate({ target: loginCodes.email, set: { codeHash: sha256(code), expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000), tries: 0 } });
  await deps.notify.email(email, "Your sign-in code", `Your code is ${code}. It expires in ${CODE_MINUTES} minutes.`);
  return deps.config.exposeDevCodes ? { devCode: code } : {};
}

export async function verifyLogin(deps: Deps, rawEmail: string, code: string) {
  const email = rawEmail.trim().toLowerCase();
  const now = deps.now?.() ?? new Date();
  const row = await deps.db.query.loginCodes.findFirst({ where: eq(loginCodes.email, email) });
  if (!row || row.expiresAt < now) throw new HttpError(400, "That code has expired. Ask for a new one.", "code_expired");
  if (row.tries >= 5) throw new HttpError(429, "Too many tries. Ask for a new code.", "too_many_tries");
  if (row.codeHash !== sha256(code)) {
    await deps.db.update(loginCodes).set({ tries: row.tries + 1 }).where(eq(loginCodes.email, email));
    throw new HttpError(400, "That code isn't right.", "bad_code");
  }
  await deps.db.delete(loginCodes).where(eq(loginCodes.email, email));
  const [user] = await deps.db
    .insert(users)
    .values({ email, name: email.split("@")[0]!.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) })
    .onConflictDoUpdate({ target: users.email, set: { email } })
    .returning();
  const token = newToken();
  await deps.db.insert(sessions).values({ tokenHash: sha256(token), userId: user!.id, expiresAt: new Date(now.getTime() + SESSION_DAYS * 86_400_000) });
  return { token, user: user! };
}

const bearer = (h: string | undefined) => (h ?? "").replace(/^Bearer\s+/i, "").trim();

export const authed = (deps: Deps) =>
  createMiddleware<Env>(async (c, next) => {
    const token = bearer(c.req.header("authorization"));
    if (!token) throw new HttpError(401, "Sign in to continue.", "unauthenticated");
    const now = deps.now?.() ?? new Date();
    const row = await deps.db
      .select({ user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, now)))
      .limit(1);
    if (!row[0]) throw new HttpError(401, "Your session has ended. Sign in again.", "unauthenticated");
    c.set("user", row[0].user);
    await next();
  });

export async function signOut(deps: Deps, header: string | undefined) {
  const token = bearer(header);
  if (token) await deps.db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
}

/** What each role may do. Checked per route with `can(...)`. */
export const PERMISSIONS = {
  "business.manage": ["owner", "manager"],
  "billing.manage": ["owner"],
  "team.manage": ["owner", "manager"],
  "catalog.manage": ["owner", "manager"],
  "clients.manage": ["owner", "manager", "front_desk"],
  "clients.view": ["owner", "manager", "front_desk", "staff"],
  "calendar.manage": ["owner", "manager", "front_desk"],
  "calendar.view": ["owner", "manager", "front_desk", "staff"],
  "appointments.own": ["owner", "manager", "front_desk", "staff"],
  "reports.view": ["owner", "manager"],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export const hasPermission = (role: Role, p: Permission) => (PERMISSIONS[p] as readonly Role[]).includes(role);

/** Loads the business from `:businessId` and the caller's membership; 404s for non-members (no tenant probing). */
export const member = (deps: Deps) =>
  createMiddleware<Env>(async (c, next) => {
    const businessId = c.req.param("businessId") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(businessId)) throw new HttpError(404, "Business not found.", "not_found");
    const row = await deps.db
      .select({ m: memberships, b: businesses })
      .from(memberships)
      .innerJoin(businesses, eq(businesses.id, memberships.businessId))
      .where(and(eq(memberships.businessId, businessId), eq(memberships.userId, c.get("user").id)))
      .limit(1);
    if (!row[0]) {
      // Organization admins (multi-location / franchise owners) act as owners at every location in the org.
      const viaOrg = await deps.db
        .select({ b: businesses })
        .from(businesses)
        .innerJoin(orgMembers, and(eq(orgMembers.orgId, businesses.orgId), eq(orgMembers.userId, c.get("user").id), eq(orgMembers.role, "admin")))
        .where(eq(businesses.id, businessId))
        .limit(1);
      if (!viaOrg[0]) throw new HttpError(404, "Business not found.", "not_found");
      c.set("membership", { id: "org", businessId, userId: c.get("user").id, role: "owner", staffId: null, createdAt: new Date() } as Env["Variables"]["membership"]);
      c.set("business", viaOrg[0].b);
      return next();
    }
    c.set("membership", row[0].m);
    c.set("business", row[0].b);
    await next();
  });

export const can = (p: Permission) =>
  createMiddleware<Env>(async (c, next) => {
    if (!hasPermission(c.get("membership").role, p)) throw new HttpError(403, "You don't have access to that.", "forbidden");
    await next();
  });

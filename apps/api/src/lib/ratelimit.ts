import { createMiddleware } from "hono/factory";
import type { Env } from "../context.ts";
import { HttpError } from "./http.ts";

/**
 * Fixed-window limiter in memory (one API replica). Keyed by client IP + path.
 * Protects sign-in codes, lead forms and the AI chat from abuse. Off in tests via RATE_LIMIT=off.
 */
export function rateLimit(max: number, windowSec: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return createMiddleware<Env>(async (c, next) => {
    if (process.env.RATE_LIMIT === "off") return next();
    const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || c.req.header("x-real-ip") || "local";
    const key = `${ip}|${c.req.path}`;
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, { n: 1, reset: now + windowSec * 1000 });
    else if (++h.n > max) {
      c.header("Retry-After", String(Math.ceil((h.reset - now) / 1000)));
      throw new HttpError(429, "Too many tries. Wait a minute and try again.", "rate_limited");
    }
    if (hits.size > 50_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    await next();
  });
}

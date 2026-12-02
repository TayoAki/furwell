import pg from "pg";
import { createApp } from "../src/app.ts";
import { createDb } from "../src/db/client.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { fakePayments } from "../src/lib/payments.ts";
import { memoryStorage } from "../src/lib/storage.ts";
import { estimateGeo } from "../src/lib/geo.ts";

/** Fake geocoder: a few Austin addresses. */
export const PLACES = {
  "100 congress ave, austin": { lat: 30.2650, lng: -97.7440, zip: "78701", label: "100 Congress Ave" },
  "1 east st, austin": { lat: 30.2672, lng: -97.7000, zip: "78702", label: "1 East St" },
  "9 north rd, austin": { lat: 30.4000, lng: -97.7400, zip: "78758", label: "9 North Rd" },
  "5 west way, austin": { lat: 30.2672, lng: -97.7900, zip: "78703", label: "5 West Way" },
  "50 far rd, round rock": { lat: 30.5083, lng: -97.6789, zip: "78664", label: "50 Far Rd" },
  "1 distant ln, waco": { lat: 31.5493, lng: -97.1467, zip: "76701", label: "1 Distant Ln" },
};

export const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/furwell_test";

export async function freshApp(now: Date, extra: Partial<import("../src/context.ts").Deps> = {}) {
  const admin = new pg.Client({ connectionString: TEST_DB });
  await admin.connect();
  await admin.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await admin.end();
  await runMigrations(TEST_DB);
  const db = createDb(TEST_DB);
  const payments = fakePayments();
  const sent: string[] = [];
  let clock = now;
  const app = createApp({
    db,
    payments,
    storage: memoryStorage(),
    geo: estimateGeo(PLACES),
    notify: { email: async (to, s, t) => { sent.push(`${to}|${s}|${t}`); }, sms: async (to, t) => { sent.push(`${to}|sms|${t}`); } },
    config: { webUrl: "https://app.test", apiUrl: "https://api.test", exposeDevCodes: true, marketplaceFee: { pct: 5, fixed: 0 }, subscriptionPriceId: "price_test", trialDays: 14 },
    now: () => clock,
    ...extra,
  });
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : null) as any };
  };
  const signIn = async (email: string) => {
    const s = await call("POST", "/auth/start", { email });
    const v = await call("POST", "/auth/verify", { email, code: s.json.devCode });
    return v.json.token as string;
  };
  return { app, db, payments, sent, call, signIn, setNow: (d: Date) => { clock = d; } };
}

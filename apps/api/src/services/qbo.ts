import { createHmac } from "node:crypto";
import { addDaysIso, zonedParts, zonedToUtc } from "@furwell/core";
import { and, eq, gte, lt } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { businesses, invoices } from "../db/schema.ts";
import { HttpError } from "../lib/http.ts";

/**
 * QuickBooks Online: OAuth connect, then one SalesReceipt per day summarizing paid invoices
 * (services, retail, tips, tax, discounts). Needs QBO_CLIENT_ID / QBO_CLIENT_SECRET; QBO_ENV=sandbox for testing.
 */
const env = () => ({ id: process.env.QBO_CLIENT_ID ?? "", secret: process.env.QBO_CLIENT_SECRET ?? "", sandbox: process.env.QBO_ENV === "sandbox" });
export const qboConfigured = () => !!env().id && !!env().secret;
const apiBase = () => (env().sandbox ? "https://sandbox-quickbooks.api.intuit.com" : "https://quickbooks.api.intuit.com");
const sign = (v: string) => createHmac("sha256", env().secret || "dev").update(v).digest("base64url").slice(0, 32);

export function qboAuthUrl(deps: Deps, businessId: string) {
  if (!qboConfigured()) throw new HttpError(503, "QuickBooks isn't set up on the server (QBO_CLIENT_ID / QBO_CLIENT_SECRET).", "qbo_unavailable");
  const state = `${businessId}.${sign(businessId)}`;
  const q = new URLSearchParams({ client_id: env().id, response_type: "code", scope: "com.intuit.quickbooks.accounting", redirect_uri: `${deps.config.apiUrl}/integrations/qbo/callback`, state });
  return `https://appcenter.intuit.com/connect/oauth2?${q}`;
}

async function token(body: Record<string, string>) {
  const res = await fetch("https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer", {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${env().id}:${env().secret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(body),
  });
  if (!res.ok) throw new HttpError(502, `QuickBooks sign-in failed (${res.status}).`, "qbo_auth");
  return (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
}

export async function qboCallback(deps: Deps, q: { code: string; realmId: string; state: string }) {
  const [bid, sig] = q.state.split(".");
  if (!bid || sig !== sign(bid)) throw new HttpError(400, "Bad QuickBooks state.", "qbo_state");
  const t = await token({ grant_type: "authorization_code", code: q.code, redirect_uri: `${deps.config.apiUrl}/integrations/qbo/callback` });
  await deps.db.update(businesses).set({ qbo: { realmId: q.realmId, accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + t.expires_in * 1000 } }).where(eq(businesses.id, bid));
  return bid;
}

/**
 * Two ways to reach QuickBooks: Composio (the default: the business connects QuickBooks under Connected apps and
 * Composio holds the tokens), or Furwell's own Intuit app (QBO_CLIENT_ID / QBO_CLIENT_SECRET). Both post the same data.
 */
export const COMPOSIO_QBO = { query: "QUICKBOOKS_QUERY_ENTITIES", createItem: "QUICKBOOKS_CREATE_ITEM", queryAccount: "QUICKBOOKS_QUERY_ACCOUNT", salesReceipt: "QUICKBOOKS_CREATE_SALES_RECEIPT" } as const;
export const viaComposio = (b: Business) => b.qbo?.via === "composio";
export const COMPOSIO_QBO_STATE = { via: "composio" as const, realmId: "", accessToken: "", refreshToken: "", expiresAt: 0 };

/** Composio results come back as QuickBooks' own JSON, sometimes wrapped; find the part we need. */
const unwrap = (r: any): any => r?.QueryResponse || r?.SalesReceipt || r?.Item ? r : r?.response_data ?? r?.data ?? r?.result ?? r;

async function qbo(deps: Deps, b: Business, method: string, path: string, body?: unknown) {
  if (viaComposio(b)) {
    if (!deps.composio) throw new Error("Connected apps aren't set up on this server (COMPOSIO_API_KEY).");
    const run = async (slug: string, args: Record<string, unknown>) => unwrap(await deps.composio!.execute(slug, b.id, args));
    if (method === "GET" && path.startsWith("query?query=")) {
      const sql = decodeURIComponent(path.slice("query?query=".length));
      return run(/from Account/i.test(sql) ? COMPOSIO_QBO.queryAccount : COMPOSIO_QBO.query, { query: sql });
    }
    if (path === "item") return run(COMPOSIO_QBO.createItem, body as Record<string, unknown>);
    if (path === "salesreceipt") return run(COMPOSIO_QBO.salesReceipt, body as Record<string, unknown>);
    throw new Error(`QuickBooks call ${path} isn't supported through Composio.`);
  }
  let c = b.qbo!;
  if (c.expiresAt < Date.now() + 60_000) {
    const t = await token({ grant_type: "refresh_token", refresh_token: c.refreshToken });
    c = { ...c, accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + t.expires_in * 1000 };
    await deps.db.update(businesses).set({ qbo: c }).where(eq(businesses.id, b.id));
    b.qbo = c;
  }
  const res = await fetch(`${apiBase()}/v3/company/${c.realmId}/${path}${path.includes("?") ? "&" : "?"}minorversion=75`, {
    method, headers: { Authorization: `Bearer ${c.accessToken}`, Accept: "application/json", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`QuickBooks ${path}: ${res.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json as any;
}

const ITEMS = { services: "Furwell Services", retail: "Furwell Retail", tips: "Furwell Tips", tax: "Furwell Sales Tax Collected" } as const;

async function itemId(deps: Deps, b: Business, name: string) {
  const q = await qbo(deps, b, "GET", `query?query=${encodeURIComponent(`select Id from Item where Name = '${name}'`)}`);
  const found = q.QueryResponse?.Item?.[0]?.Id;
  if (found) return found as string;
  const acct = await qbo(deps, b, "GET", `query?query=${encodeURIComponent("select Id from Account where AccountType = 'Income' maxresults 1")}`);
  const income = acct.QueryResponse?.Account?.[0]?.Id;
  if (!income) throw new Error("QuickBooks has no income account to post to.");
  return (await qbo(deps, b, "POST", "item", { Name: name, Type: "Service", IncomeAccountRef: { value: income } })).Item.Id as string;
}

/** Totals for one local day of paid invoices, ready for a SalesReceipt. Pure. */
export function daySummary(rows: (typeof invoices.$inferSelect)[]) {
  const t = { services: 0, retail: 0, tips: 0, tax: 0, discount: 0, invoices: rows.length };
  for (const i of rows) {
    for (const l of i.lines) (l.kind === "product" ? (t.retail += l.amount) : (t.services += l.amount));
    t.tips += i.tip; t.tax += i.tax; t.discount += i.discount;
  }
  return t;
}

/** Posts each finished day since the last sync (up to yesterday, max 31 days back). Idempotent by DocNumber. */
export async function syncQbo(deps: Deps, b: Business) {
  if (!b.qbo) return { days: 0 };
  const today = zonedParts(deps.now?.() ?? new Date(), b.timezone).date;
  let day = b.qbo.syncedThrough ? addDaysIso(b.qbo.syncedThrough, 1) : addDaysIso(today, -1);
  if (day < addDaysIso(today, -31)) day = addDaysIso(today, -31);
  let days = 0;
  try {
    for (; day < today; day = addDaysIso(day, 1)) {
      const rows = await deps.db.select().from(invoices).where(and(eq(invoices.businessId, b.id), eq(invoices.status, "paid"), gte(invoices.paidAt, zonedToUtc(day, 0, b.timezone)), lt(invoices.paidAt, zonedToUtc(addDaysIso(day, 1), 0, b.timezone))));
      const s = daySummary(rows);
      if (s.invoices) {
        const doc = `FW-${day.replaceAll("-", "")}`;
        const exists = await qbo(deps, b, "GET", `query?query=${encodeURIComponent(`select Id from SalesReceipt where DocNumber = '${doc}'`)}`);
        if (!exists.QueryResponse?.SalesReceipt?.length) {
          const line = async (k: keyof typeof ITEMS, amt: number) => (amt > 0 ? [{ Amount: amt / 100, DetailType: "SalesItemLineDetail", Description: `${ITEMS[k]} ${day}`, SalesItemLineDetail: { ItemRef: { value: await itemId(deps, b, ITEMS[k]) } } }] : []);
          const Line = [...(await line("services", s.services)), ...(await line("retail", s.retail)), ...(await line("tips", s.tips)), ...(await line("tax", s.tax)),
            ...(s.discount > 0 ? [{ Amount: s.discount / 100, DetailType: "DiscountLineDetail", DiscountLineDetail: { PercentBased: false } }] : [])];
          await qbo(deps, b, "POST", "salesreceipt", { DocNumber: doc, TxnDate: day, PrivateNote: `Furwell daily summary: ${s.invoices} paid invoices`, Line });
        }
      }
      days++;
      b.qbo = { ...b.qbo, syncedThrough: day, lastError: undefined };
      await deps.db.update(businesses).set({ qbo: b.qbo }).where(eq(businesses.id, b.id));
    }
  } catch (e) {
    await deps.db.update(businesses).set({ qbo: { ...b.qbo, lastError: e instanceof Error ? e.message : String(e) } }).where(eq(businesses.id, b.id));
  }
  return { days };
}

/**
 * Composio: each business connects its own Gmail, Calendar, Google Business Profile, Instagram, etc.
 * Composio holds the OAuth tokens; Furwell only keeps the business id as Composio's `user_id`.
 *
 * Env:
 *   COMPOSIO_API_KEY       project API key
 *   COMPOSIO_AUTH_CONFIGS  JSON map toolkit → auth config id, e.g. {"gmail":"ac_123","googlecalendar":"ac_456"}
 *                          (create one auth config per toolkit in the Composio dashboard; use your own OAuth app
 *                          for Google/Meta so sign-in screens say "Furwell" and calls aren't billed at managed rates)
 */
import type { AiTool } from "./ai.ts";

export type Risk = "read" | "write" | "sensitive";

export interface ComposioTool extends AiTool {
  toolkit: string;
  risk: Risk;
}

export interface ConnectedAccount { id: string; toolkit: string; status: string; createdAt: string | null }

export interface Composio {
  /** Toolkits that have an auth config, i.e. that businesses can connect. */
  toolkits: string[];
  /**
   * Finds an auth config for each toolkit Furwell offers, creating a Composio-managed one where there's none,
   * so only COMPOSIO_API_KEY is needed. Returns toolkit → auth config id, plus per-toolkit errors.
   */
  ensureAuthConfigs?(): Promise<{ configs: Record<string, string>; errors: Record<string, string> }>;
  link(userId: string, toolkit: string, callbackUrl: string): Promise<{ url: string; id: string | null }>;
  accounts(userId: string): Promise<ConnectedAccount[]>;
  remove(accountId: string): Promise<void>;
  tools(toolkits: string[]): Promise<ComposioTool[]>;
  execute(slug: string, userId: string, args: Record<string, unknown>): Promise<unknown>;
}

/** What Furwell offers to connect, in the order shown in Settings, with the tools the assistant may use. */
export const TOOLKITS: { slug: string; name: string; what: string; allow: RegExp }[] = [
  { slug: "gmail", name: "Gmail", what: "Read booking emails, reply to clients, save vaccine records from attachments.", allow: /^GMAIL_(FETCH_EMAILS|FETCH_MESSAGE_BY_(MESSAGE|THREAD)_ID|SEND_EMAIL|REPLY_TO_THREAD|CREATE_EMAIL_DRAFT|LIST_THREADS)$/ },
  { slug: "googlecalendar", name: "Google Calendar", what: "Block your personal events and mirror your Furwell schedule to your phone.", allow: /^GOOGLECALENDAR_(EVENTS_LIST|FIND_EVENT|FIND_FREE_SLOTS|CREATE_EVENT|UPDATE_EVENT|DELETE_EVENT|LIST_CALENDARS)$/ },
  { slug: "google_business_profile", name: "Google Business Profile", what: "Reply to Google reviews, post updates and holiday hours.", allow: /^GOOGLE_BUSINESS_PROFILE_.*(LIST|GET|REPLY|CREATE|POST|UPDATE).*/ },
  { slug: "instagram", name: "Instagram", what: "Post before-and-after photos and promos; read and answer DMs.", allow: /^INSTAGRAM_.*(GET|LIST|CREATE|PUBLISH|SEND|REPLY).*/ },
  { slug: "facebook", name: "Facebook Page", what: "Post to your Page and answer messages.", allow: /^FACEBOOK_.*(GET|LIST|CREATE|PUBLISH|SEND|REPLY).*POST|^FACEBOOK_.*(GET|LIST).*(PAGE|MESSAGE|CONVERSATION).*/ },
  { slug: "outlook", name: "Outlook", what: "Same as Gmail, for Microsoft email and calendar.", allow: /^OUTLOOK_(LIST_MESSAGES|GET_MESSAGE|SEND_EMAIL|REPLY_EMAIL|CREATE_DRAFT|LIST_EVENTS|CALENDAR_CREATE_EVENT)$/ },
  { slug: "mailchimp", name: "Mailchimp", what: "Sync clients to your list and send newsletters.", allow: /^MAILCHIMP_.*(LIST|GET|ADD|CREATE|SEND|UPDATE).*/ },
  { slug: "slack", name: "Slack", what: "Send staff alerts and the daily summary to a channel.", allow: /^SLACK_(SEND_MESSAGE|SENDS_A_MESSAGE_TO_A_SLACK_CHANNEL|LIST_ALL_CHANNELS|FIND_CHANNELS)$/ },
  { slug: "quickbooks", name: "QuickBooks", what: "Post each day's sales to your books; ask about profit, unpaid invoices and customers.", allow: /^QUICKBOOKS_(QUERY_ENTITIES|QUERY_ACCOUNT|GET_PROFIT_AND_LOSS_REPORT|GET_AGED_RECEIVABLES_REPORT|GET_COMPANY_INFO|LIST_INVOICES|READ_CUSTOMER|CREATE_CUSTOMER)$/ },
  { slug: "googledrive", name: "Google Drive", what: "Store waivers and vaccine records, export reports.", allow: /^GOOGLEDRIVE_(FIND_FILE|UPLOAD_FILE|CREATE_FOLDER|DOWNLOAD_FILE|LIST_FILES)$/ },
];

const MAX_TOOLS_PER_TOOLKIT = 8;

/** Read tools run freely; anything public-facing or that sends is sensitive; other changes are writes. */
export function riskOf(slug: string): Risk {
  const s = slug.toUpperCase();
  if (/(SEND|REPLY|POST|PUBLISH|CAMPAIGN|DELETE|REMOVE)/.test(s)) return "sensitive";
  if (/(CREATE|UPDATE|ADD|UPLOAD|MOVE|PATCH|DRAFT|INSERT)/.test(s)) return "write";
  return "read";
}

const BASE = "https://backend.composio.dev/api/v3";

export function composioClient(apiKey: string, authConfigs: Record<string, string>): Composio {
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${BASE}${path}`, { method, headers: { "x-api-key": apiKey, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) throw new Error(`Composio ${method} ${path.split("?")[0]} failed (${res.status}): ${(json?.error?.message ?? json?.message ?? text).toString().slice(0, 200)}`);
    return json;
  };
  const cache = new Map<string, { at: number; tools: ComposioTool[] }>();
  return {
    get toolkits() { return Object.keys(authConfigs); },
    async ensureAuthConfigs() {
      const errors: Record<string, string> = {};
      for (const { slug } of TOOLKITS) {
        if (authConfigs[slug]) continue;
        try {
          const found = await call("GET", `/auth_configs?toolkit_slug=${encodeURIComponent(slug)}&limit=20`);
          const ok = (found?.items ?? []).find((a: any) => (a.toolkit?.slug ?? a.toolkit_slug ?? slug) === slug && String(a.status ?? "ENABLED").toUpperCase() !== "DISABLED");
          if (ok?.id) { authConfigs[slug] = ok.id; continue; }
          const made = await call("POST", "/auth_configs", { toolkit: { slug }, auth_config: { type: "use_composio_managed_auth", name: `Furwell ${slug}` } });
          const id = made?.auth_config?.id ?? made?.id;
          if (id) authConfigs[slug] = id; else errors[slug] = "Composio didn't return an auth config id.";
        } catch (e) { errors[slug] = e instanceof Error ? e.message : String(e); }
      }
      return { configs: { ...authConfigs }, errors };
    },
    async link(userId, toolkit, callbackUrl) {
      const ac = authConfigs[toolkit];
      if (!ac) throw new Error(`${toolkit} isn't set up in COMPOSIO_AUTH_CONFIGS.`);
      const r = await call("POST", "/connected_accounts/link", { auth_config_id: ac, user_id: userId, callback_url: callbackUrl });
      return { url: r.redirect_url, id: r.connected_account_id ?? null };
    },
    async accounts(userId) {
      const r = await call("GET", `/connected_accounts?user_ids=${encodeURIComponent(userId)}&statuses=ACTIVE&limit=100`);
      return (r.items ?? []).map((a: any) => ({ id: a.id, toolkit: a.toolkit?.slug ?? "", status: a.status, createdAt: a.created_at ?? null }));
    },
    async remove(accountId) { await call("DELETE", `/connected_accounts/${encodeURIComponent(accountId)}`); },
    async tools(toolkits) {
      const out: ComposioTool[] = [];
      for (const tk of toolkits) {
        const hit = cache.get(tk);
        if (hit && Date.now() - hit.at < 6 * 3_600_000) { out.push(...hit.tools); continue; }
        const meta = TOOLKITS.find((t) => t.slug === tk);
        const r = await call("GET", `/tools?toolkit_slug=${encodeURIComponent(tk)}&limit=200`);
        const items: any[] = r.items ?? [];
        let picked = meta ? items.filter((t) => meta.allow.test(t.slug)) : [];
        if (!picked.length) picked = items;
        const tools = picked.slice(0, MAX_TOOLS_PER_TOOLKIT).map((t) => ({
          name: t.slug as string,
          description: String(t.description ?? t.name ?? t.slug).slice(0, 900),
          input_schema: (t.input_parameters && typeof t.input_parameters === "object" ? t.input_parameters : { type: "object", properties: {} }) as Record<string, unknown>,
          toolkit: tk,
          risk: riskOf(t.slug),
        }));
        cache.set(tk, { at: Date.now(), tools });
        out.push(...tools);
      }
      return out;
    },
    async execute(slug, userId, args) {
      const r = await call("POST", `/tools/execute/${encodeURIComponent(slug)}`, { user_id: userId, arguments: args });
      if (r && r.successful === false) throw new Error(String(r.error ?? "The app returned an error."));
      return r?.data ?? r;
    },
  };
}

export function envComposio(): Composio | undefined {
  const key = process.env.COMPOSIO_API_KEY;
  if (!key) return undefined;
  let configs: Record<string, string> = {};
  try { configs = JSON.parse(process.env.COMPOSIO_AUTH_CONFIGS ?? "{}"); } catch { console.error("COMPOSIO_AUTH_CONFIGS is not valid JSON"); }
  return composioClient(key, configs);
}

/** In-memory Composio for tests and local dev: every toolkit "connects" instantly. */
export function fakeComposio(): Composio & { calls: { slug: string; userId: string; args: Record<string, unknown> }[]; connected: Map<string, ConnectedAccount[]> } {
  const connected = new Map<string, ConnectedAccount[]>();
  const calls: { slug: string; userId: string; args: Record<string, unknown> }[] = [];
  const TOOLS: Record<string, { slug: string; description: string }[]> = {
    gmail: [{ slug: "GMAIL_FETCH_EMAILS", description: "Fetch recent emails." }, { slug: "GMAIL_SEND_EMAIL", description: "Send an email." }],
    googlecalendar: [{ slug: "GOOGLECALENDAR_EVENTS_LIST", description: "List calendar events." }, { slug: "GOOGLECALENDAR_CREATE_EVENT", description: "Create an event." }],
    instagram: [{ slug: "INSTAGRAM_CREATE_MEDIA_POST", description: "Publish a photo post." }],
    quickbooks: [{ slug: "QUICKBOOKS_QUERY_ENTITIES", description: "Query QuickBooks." }, { slug: "QUICKBOOKS_GET_PROFIT_AND_LOSS_REPORT", description: "Profit and loss." }],
  };
  return {
    toolkits: Object.keys(TOOLS),
    calls,
    connected,
    async link(userId, toolkit) {
      const acct = { id: `ca_${toolkit}_${(connected.get(userId)?.length ?? 0) + 1}`, toolkit, status: "ACTIVE", createdAt: new Date().toISOString() };
      connected.set(userId, [...(connected.get(userId) ?? []), acct]);
      return { url: `https://connect.composio.test/${toolkit}`, id: acct.id };
    },
    async accounts(userId) { return connected.get(userId) ?? []; },
    async remove(id) { for (const [k, v] of connected) connected.set(k, v.filter((a) => a.id !== id)); },
    async tools(tks) {
      return tks.flatMap((tk) => (TOOLS[tk] ?? []).map((t) => ({ name: t.slug, description: t.description, input_schema: { type: "object", properties: { query: { type: "string" }, to: { type: "string" }, body: { type: "string" } } }, toolkit: tk, risk: riskOf(t.slug) })));
    },
    async execute(slug, userId, args) {
      calls.push({ slug, userId, args });
      if (slug === "QUICKBOOKS_QUERY_ENTITIES" || slug === "QUICKBOOKS_QUERY_ACCOUNT") {
        const q = String(args.query ?? "");
        if (/from Account/i.test(q)) return { QueryResponse: { Account: [{ Id: "79" }] } };
        if (/from Item/i.test(q)) return { QueryResponse: {} };
        return { QueryResponse: {} };
      }
      if (slug === "QUICKBOOKS_CREATE_ITEM") return { Item: { Id: `item_${calls.length}`, Name: args.Name } };
      if (slug === "QUICKBOOKS_CREATE_SALES_RECEIPT") return { SalesReceipt: { Id: `sr_${calls.length}`, DocNumber: args.DocNumber } };
      if (slug === "GMAIL_FETCH_EMAILS") return { messages: [{ id: "m1", from: "jo@example.com", subject: "Can Biscuit come Friday?", snippet: "Hi! Any time Friday for a bath?" }] };
      return { ok: true };
    },
  };
}

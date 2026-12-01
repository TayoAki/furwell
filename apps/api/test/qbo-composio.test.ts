import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeComposio } from "../src/lib/composio.ts";
import { freshApp } from "./helpers.ts";

const composio = fakeComposio();
let t: Awaited<ReturnType<typeof freshApp>>;
let owner: string, B: string;

beforeAll(async () => {
  t = await freshApp(new Date("2026-11-30T15:00:00Z"), { composio });
  owner = await t.signIn("books@salon.test");
  const biz = (await t.call("POST", "/businesses", { name: "Ledger Grooming", kind: "salon", timezone: "America/Chicago", address: "100 Congress Ave, Austin" }, owner)).json.business;
  B = `/businesses/${biz.id}`;
});
afterAll(async () => { await t.db.pool.end(); });

describe("QuickBooks through Composio", () => {
  it("connects through Composio and posts each day's paid invoices as one sales receipt", async () => {
    expect((await t.call("GET", `${B}/integrations/qbo`, undefined, owner)).json).toMatchObject({ available: true, via: "composio", connected: false });
    const link = (await t.call("POST", `${B}/integrations/qbo/connect`, {}, owner)).json;
    expect(link.url).toContain("connect.composio.test/quickbooks");
    // Opening Connected apps after the sign-in picks up the new connection.
    const apps = (await t.call("GET", `${B}/connections`, undefined, owner)).json.apps;
    expect(apps.find((a: any) => a.slug === "quickbooks").accounts).toHaveLength(1);
    expect((await t.call("GET", `${B}/integrations/qbo`, undefined, owner)).json).toMatchObject({ connected: true, via: "composio" });

    const c = (await t.call("POST", `${B}/clients`, { firstName: "Rex", email: "rex@home.test" }, owner)).json.client;
    const inv = (await t.call("POST", `${B}/invoices`, { clientId: c.id, send: false, lines: [{ name: "Bath", qty: 1, unitPrice: 4500 }] }, owner)).json.invoice;
    expect((await t.call("POST", `${B}/invoices/${inv.id}/pay`, { method: "cash" }, owner)).status).toBeLessThan(300);
    t.setNow(new Date("2026-12-01T15:00:00Z"));
    const sync = (await t.call("POST", `${B}/integrations/qbo/sync`, {}, owner)).json;
    expect(sync.days).toBe(1);
    const receipt = composio.calls.find((x) => x.slug === "QUICKBOOKS_CREATE_SALES_RECEIPT");
    expect(receipt?.args).toMatchObject({ DocNumber: "FW-20261130", TxnDate: "2026-11-30" });
    expect((receipt!.args.Line as any[])[0]).toMatchObject({ Amount: 45 });
    expect((await t.call("GET", `${B}/integrations/qbo`, undefined, owner)).json).toMatchObject({ syncedThrough: "2026-11-30", lastError: null });

    // Removing the connection stops the sync.
    await t.call("DELETE", `${B}/connections/${apps.find((a: any) => a.slug === "quickbooks").accounts[0].id}`, undefined, owner);
    expect((await t.call("GET", `${B}/integrations/qbo`, undefined, owner)).json.connected).toBe(false);
  });
});

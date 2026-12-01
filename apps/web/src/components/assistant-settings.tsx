"use client";
import { PlanGate } from "@/components/plan-gate";
import { Copy, Plug, Trash2 } from "lucide-react";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Badge, Button, ErrorText, Input, Select } from "@/components/ui";
import { api, errMsg } from "@/lib/api";

/** Settings → Connected apps (Composio): each business connects its own Gmail, Calendar, Instagram… */
export function ConnectedApps() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/connections`);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const apps: any[] = list.data?.apps ?? [];
  return (
    <div className="space-y-3 border-t border-line pt-4 text-sm">
      <PlanGate feature="connectedApps" what="Connected apps" />
      <h3 className="font-semibold">Connected apps</h3>
      <p className="text-muted">Let the assistant use your other accounts: read and answer email, keep your calendar in sync, reply to Google reviews, post to Instagram and Facebook.</p>
      {list.data && !list.data.available && <p className="rounded-lg bg-warning-tint p-3">Connected apps aren't set up on this server yet (COMPOSIO_API_KEY).</p>}
      <ErrorText error={error} />
      <div className="grid gap-2 sm:grid-cols-2">
        {apps.map((a) => (
          <div key={a.slug} className="flex items-start gap-3 rounded-lg border border-line p-3">
            <Plug size={16} className="mt-0.5 text-muted" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{a.name} {a.accounts.length > 0 && <Badge tone="success">Connected</Badge>}</p>
              <p className="text-xs text-muted">{a.what}</p>
              {a.accounts.map((x: any) => (
                <button key={x.id} className="mt-1 flex items-center gap-1 text-xs text-danger" onClick={async () => { setError(null); try { await api("DELETE", `${b}/connections/${x.id}`); list.reload(); } catch (e) { setError(errMsg(e)); } }}><Trash2 size={12} /> Disconnect</button>
              ))}
            </div>
            {a.accounts.length === 0 && (
              <Button size="sm" variant="secondary" disabled={!a.available || busy === a.slug} title={a.available ? undefined : "Not available yet"} onClick={async () => {
                setBusy(a.slug); setError(null);
                try { const r = await api("POST", `${b}/connections/${a.slug}`, {}); window.location.href = r.url; } catch (e) { setError(errMsg(e)); setBusy(null); }
              }}>{a.available ? "Connect" : "Soon"}</Button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Settings → MCP access: tokens that let Claude, ChatGPT or Cursor run the business through Furwell's tools. */
export function McpAccess() {
  const { business } = useBusiness();
  const b = `/businesses/${business.id}`;
  const list = useApi(`${b}/api-tokens`);
  const [name, setName] = useState("Claude");
  const [scope, setScope] = useState("full");
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const url: string = list.data?.mcpUrl ?? "";
  const config = fresh ? JSON.stringify({ mcpServers: { furwell: { type: "http", url, headers: { Authorization: `Bearer ${fresh}` } } } }, null, 2) : "";
  return (
    <div className="space-y-3 border-t border-line pt-4 text-sm">
      <PlanGate feature="apiAccess" what="API and MCP access" />
      <h3 className="font-semibold">Use Furwell from Claude, ChatGPT or Cursor (MCP)</h3>
      <p className="text-muted">Create a token, then add Furwell as an MCP server in your AI app. It gets the same tools as the assistant, limited to your role. Every action is logged in Assistant → Activity.</p>
      <p>Server URL: <code className="rounded bg-tint px-1.5 py-0.5">{url}</code></p>
      <div className="flex flex-wrap items-end gap-2">
        <Input aria-label="Token name" value={name} onChange={(e) => setName(e.target.value)} className="w-48" />
        <Select aria-label="Access" value={scope} onChange={(e) => setScope(e.target.value)} className="w-44"><option value="full">Full access</option><option value="read">Read only</option></Select>
        <Button size="sm" disabled={!name.trim()} onClick={async () => { setError(null); try { const r = await api("POST", `${b}/api-tokens`, { name, scope }); setFresh(r.token); list.reload(); } catch (e) { setError(errMsg(e)); } }}>Create token</Button>
      </div>
      <ErrorText error={error} />
      {fresh && (
        <div className="space-y-2 rounded-lg bg-warning-tint p-3">
          <p className="font-medium">Copy this now. It won't be shown again.</p>
          <pre className="overflow-x-auto rounded bg-white p-2 text-xs">{config}</pre>
          <Button size="sm" variant="secondary" onClick={() => navigator.clipboard.writeText(config)}><Copy size={14} /> Copy config</Button>
          <p className="text-xs text-muted">Claude Code: <code>claude mcp add --transport http furwell {url} --header &quot;Authorization: Bearer {fresh}&quot;</code></p>
        </div>
      )}
      {(list.data?.tokens ?? []).map((t: any) => (
        <div key={t.id} className="flex items-center gap-3 rounded-lg border border-line p-2.5">
          <span className="flex-1">{t.name} <span className="text-muted">· {t.prefix}… · {t.scope === "read" ? "read only" : "full"} · {t.owner}{t.lastUsedAt ? ` · used ${new Date(t.lastUsedAt).toLocaleDateString()}` : " · never used"}</span></span>
          <Button size="sm" variant="ghost" onClick={async () => { await api("DELETE", `${b}/api-tokens/${t.id}`); list.reload(); }}>Revoke</Button>
        </div>
      ))}
    </div>
  );
}

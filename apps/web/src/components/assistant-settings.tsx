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

/** Growth and Pro: run the AI on the business's own provider key (no AI message limits). */
export function OwnAi() {
  const { business, reload } = useBusiness();
  const b = `/businesses/${business.id}`;
  const data = useApi(`${b}/ai-provider`);
  const [f, setF] = useState({ provider: "openai", apiKey: "", model: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (k: string, fn: () => Promise<void>) => { setBusy(k); setError(null); try { await fn(); await Promise.all([data.reload(), reload()]); } catch (e) { setError(errMsg(e)); } finally { setBusy(null); } };
  const providers: Record<string, any> = data.data?.providers ?? {};
  const cur = data.data?.current;
  const pv = providers[f.provider];
  return (
    <div className="space-y-3 border-t border-line pt-4 text-sm">
      <PlanGate feature="byoAi" what="Using your own AI key" />
      <h3 className="font-semibold">Use your own AI</h3>
      <p className="text-muted">Connect an API key from OpenAI, Anthropic or OpenRouter and your receptionist, assistant and autopilot run on it, with no monthly AI message limit (your provider bills you directly). A ChatGPT or Claude chat subscription can&apos;t be used; it has to be an API key.</p>
      <ErrorText error={error} />
      {cur ? (
        <div className="space-y-2">
          <p className="flex flex-wrap items-center gap-2">
            <Badge tone={cur.status === "ok" ? "success" : "danger"}>{cur.status === "ok" ? "Working" : "Not working"}</Badge>
            {providers[cur.provider]?.name ?? cur.provider} · {cur.model} · key ending {cur.last4}
          </p>
          {cur.status !== "ok" && <p className="text-danger">{cur.error} Furwell&apos;s AI is covering for now and counts toward your plan.</p>}
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => run("check", async () => { await api("POST", `${b}/ai-provider/check`, {}); })}>{busy === "check" ? "Checking…" : "Check key"}</Button>
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run("remove", async () => { await api("DELETE", `${b}/ai-provider`); })}>Remove</Button>
          </div>
        </div>
      ) : data.data && !data.data.available ? (
        <p className="text-muted">Saving keys needs SECRETS_KEY on the server.</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-[auto_1fr_1fr_auto] sm:items-end">
          <Select aria-label="Provider" className="h-9 w-auto" value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value, model: "" })}>
            {Object.entries(providers).map(([k, p]: [string, any]) => <option key={k} value={k}>{p.name}</option>)}
          </Select>
          <Input aria-label="API key" type="password" autoComplete="off" className="h-9" placeholder={pv?.keyHint ?? "API key"} value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} />
          <Input aria-label="Model" className="h-9" placeholder={pv?.defaultModel ?? "Model"} value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} />
          <Button size="sm" disabled={!f.apiKey.trim() || !!busy} onClick={() => run("save", async () => { await api("PUT", `${b}/ai-provider`, { provider: f.provider, apiKey: f.apiKey.trim(), model: f.model.trim() || undefined }); setF({ ...f, apiKey: "" }); })}>{busy === "save" ? "Testing…" : "Connect"}</Button>
          {pv?.keysUrl && <a className="text-xs text-muted underline sm:col-span-4" href={pv.keysUrl} target="_blank" rel="noreferrer">Get your {pv.name} API key</a>}
        </div>
      )}
    </div>
  );
}

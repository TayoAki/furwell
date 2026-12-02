import { eq } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { businesses } from "../db/schema.ts";
import { anthropicAi, openAiAi, openRouterAi, type Ai } from "../lib/ai.ts";
import { HttpError } from "../lib/http.ts";
import { decryptSecret, secretsReady } from "../lib/secrets.ts";
import { once } from "./messaging.ts";
import { notifyStaff } from "./push.ts";
import { consume, entitled, plan } from "./usage.ts";

/**
 * Bring-your-own AI (Growth and Pro). A business saves an OpenAI, Anthropic or OpenRouter API key; its receptionist,
 * assistant, autopilot and site copy then run on that key and don't count against Furwell's AI limits.
 * If the key starts failing, it's marked broken, the owners are told, and AI falls back to Furwell's (metered) until
 * they fix it. A chat subscription (ChatGPT Plus, Claude Pro) can't be used: providers only allow API keys.
 */
export const PROVIDERS = {
  openai: { name: "OpenAI", defaultModel: "gpt-6-luna", keyHint: "sk-…", keysUrl: "https://platform.openai.com/api-keys" },
  anthropic: { name: "Anthropic", defaultModel: "claude-sonnet-5-5", keyHint: "sk-ant-…", keysUrl: "https://platform.claude.com/settings/keys" },
  openrouter: { name: "OpenRouter", defaultModel: "anthropic/claude-sonnet-5.5", keyHint: "sk-or-…", keysUrl: "https://openrouter.ai/keys" },
} as const;
export type Provider = keyof typeof PROVIDERS;

export function buildAi(provider: Provider, key: string, model: string, deps?: Pick<Deps, "byoAi">): Ai {
  if (deps?.byoAi) return deps.byoAi(provider, key, model);
  if (provider === "openai") return openAiAi(key, model);
  if (provider === "anthropic") return anthropicAi(key, model, model);
  return openRouterAi(key, model, model);
}

/** A one-line request that proves the key and model work (and that tools are accepted). */
export async function testProvider(provider: Provider, key: string, model: string, deps?: Pick<Deps, "byoAi">) {
  try {
    const r = await buildAi(provider, key, model, deps).create({
      system: "Reply with the single word OK.", messages: [{ role: "user", content: "ping" }], max_tokens: 16,
      tools: [{ name: "noop", description: "Not needed for this reply.", input_schema: { type: "object", properties: {} } }],
    });
    return r.content.length ? { ok: true as const } : { ok: false as const, error: "The model returned nothing." };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message.replace(/sk-[\w-]+/g, "sk-…") : String(e) };
  }
}

type Biz = Pick<Business, "id" | "plan" | "subscriptionStatus" | "trialEndsAt" | "aiProvider">;

/** The AI this business uses right now: its own working key (if its plan allows), otherwise Furwell's. */
export function aiFor(deps: Deps, b: Biz): { ai?: Ai; byo: boolean } {
  const p = b.aiProvider;
  if (p && p.status === "ok" && secretsReady() && entitled(deps, b, "byoAi")) {
    try {
      const inner = buildAi(p.provider, decryptSecret(p.keyEnc), p.model, deps);
      return {
        byo: true,
        ai: {
          async create(req) {
            try { return await inner.create({ ...req, speed: undefined }); } catch (e) { await markBroken(deps, b, e); throw new HttpError(502, `Your ${PROVIDERS[p.provider].name} key returned an error, so Furwell's AI takes over until you fix it in Settings → Assistant.`, "byo_ai_error"); }
          },
        },
      };
    } catch { /* unreadable key (SECRETS_KEY changed): use Furwell's */ }
  }
  return { ai: deps.ai, byo: false };
}

/** The AI to use for one request, counting it against the plan unless it's the business's own key. */
export async function useAi(deps: Deps, b: Biz, limitMessage?: string): Promise<{ ai: Ai; byo: boolean }> {
  const r = aiFor(deps, b);
  if (!r.ai) throw new HttpError(503, "AI isn't switched on yet on this server.", "ai_off");
  if (!r.byo && !(await consume(deps, b, "ai")))
    throw new HttpError(429, limitMessage ?? `You've used this month's ${plan(deps, b).limits.ai} AI messages. Buy more, connect your own AI key (Growth and Pro), or upgrade in Settings → Plan.`, "ai_limit");
  return { ai: r.ai, byo: r.byo };
}

async function markBroken(deps: Deps, b: Biz, e: unknown) {
  const p = b.aiProvider;
  if (!p) return;
  const error = (e instanceof Error ? e.message : String(e)).replace(/sk-[\w-]+/g, "sk-…").slice(0, 300);
  await deps.db.update(businesses).set({ aiProvider: { ...p, status: "error", error, checkedAt: new Date().toISOString() } }).where(eq(businesses.id, b.id));
  const day = new Date().toISOString().slice(0, 10);
  await once(deps, b.id, `byo-ai-broken:${day}`, () => notifyStaff(deps, b.id, `Your ${PROVIDERS[p.provider].name} key stopped working`, `Furwell's AI is covering for now (it counts toward your plan). Fix or remove the key in Settings → Assistant. ${error}`, { data: { kind: "ai" } }).catch(() => 0)).catch(() => false);
}

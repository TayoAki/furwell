/**
 * Minimal Claude (Anthropic Messages API) client with tool use.
 * Set ANTHROPIC_API_KEY, or OPENROUTER_API_KEY to go through OpenRouter (same Messages format, tools included).
 * AI_MODEL picks the model (OpenRouter ids look like anthropic/claude-sonnet-5.5).
 * Tests pass a scripted fake implementing the same `create` call.
 */
export interface AiTool { name: string; description: string; input_schema: Record<string, unknown> }
export type AiBlock = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> } | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };
export interface AiMessage { role: "user" | "assistant"; content: string | AiBlock[] }
export interface AiResponse { content: AiBlock[]; stop_reason: string }
/**
 * `speed: "fast"` runs on the small model (AI_FAST_MODEL, Claude Haiku 5.5 by default), which is about 1/20th the price
 * of Sonnet 5.5: the AI receptionist, autopilot, website copy, and the owner's assistant chat. Set AI_OWNER_CHAT=smart
 * to put owner chat on AI_MODEL instead (better reasoning, about 20× the cost per message; the plan margins assume fast).
 */
export interface Ai { create(req: { system: string; messages: AiMessage[]; tools?: AiTool[]; max_tokens?: number; speed?: "fast" | "smart" }): Promise<AiResponse> }

export function anthropicAi(apiKey: string, model = process.env.AI_MODEL ?? "claude-sonnet-5-5", fast = process.env.AI_FAST_MODEL ?? "claude-haiku-5-5"): Ai {
  return {
    async create(req) {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: req.speed === "fast" ? fast : model, max_tokens: req.max_tokens ?? 1024, system: req.system, messages: req.messages, tools: req.tools }),
      });
      if (!res.ok) throw new Error(`AI request failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
      return (await res.json()) as AiResponse;
    },
  };
}

/** Claude through OpenRouter's Anthropic-compatible Messages endpoint. */
export function openRouterAi(apiKey: string, model = process.env.AI_MODEL ?? "anthropic/claude-sonnet-5.5", fast = process.env.AI_FAST_MODEL ?? "anthropic/claude-haiku-5.5"): Ai {
  return {
    async create(req) {
      const res = await fetch("https://openrouter.ai/api/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}`, "anthropic-version": "2023-06-01", "x-title": "Furwell", "http-referer": process.env.WEB_URL ?? "https://furwell.app" },
        body: JSON.stringify({ model: req.speed === "fast" ? fast : model, max_tokens: req.max_tokens ?? 1024, system: req.system, messages: req.messages, tools: req.tools }),
      });
      if (!res.ok) throw new Error(`AI request failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
      const j = (await res.json()) as AiResponse;
      // Keep only the fields our transcript format uses (OpenRouter adds citations/usage metadata).
      return { stop_reason: j.stop_reason, content: j.content.map((b) => (b.type === "text" ? { type: "text", text: b.text } : b.type === "tool_use" ? { type: "tool_use", id: b.id, name: b.name, input: b.input } : b)) as AiBlock[] };
    },
  };
}

/** Whichever AI key is configured (Anthropic first, then OpenRouter). */
export function envAi(): Ai | undefined {
  if (process.env.ANTHROPIC_API_KEY) return anthropicAi(process.env.ANTHROPIC_API_KEY);
  if (process.env.OPENROUTER_API_KEY) return openRouterAi(process.env.OPENROUTER_API_KEY);
  return undefined;
}

/** Runs the tool loop until the model answers in text (max `turns` tool rounds). Returns the reply and the full transcript. */
export async function runTools(ai: Ai, system: string, history: AiMessage[], tools: AiTool[], call: (name: string, input: Record<string, unknown>) => Promise<unknown>, turns = 6, speed: "fast" | "smart" = "smart") {
  const messages = [...history];
  for (let i = 0; i < turns; i++) {
    const res = await ai.create({ system, messages, tools, speed });
    messages.push({ role: "assistant", content: res.content });
    const uses = res.content.filter((b): b is Extract<AiBlock, { type: "tool_use" }> => b.type === "tool_use");
    if (res.stop_reason !== "tool_use" || !uses.length) {
      return { reply: res.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim(), messages };
    }
    const results: AiBlock[] = [];
    for (const u of uses) {
      try { results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(await call(u.name, u.input)) }); }
      catch (e) { if (process.env.DEBUG_AI) console.error("[ai tool]", u.name, e); results.push({ type: "tool_result", tool_use_id: u.id, content: e instanceof Error ? e.message : "Tool failed", is_error: true }); }
    }
    messages.push({ role: "user", content: results });
  }
  return { reply: "Sorry, I couldn't finish that. Someone from the team will follow up.", messages };
}

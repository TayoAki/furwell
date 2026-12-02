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

/**
 * OpenAI (Chat Completions) behind the same interface: converts our Anthropic-style messages and tools to OpenAI's
 * format and back, so the receptionist and assistant tool loops work unchanged. Used for businesses' own OpenAI keys.
 */
export function openAiAi(apiKey: string, model: string, baseUrl = "https://api.openai.com/v1"): Ai {
  return {
    async create(req) {
      const messages: Record<string, unknown>[] = [{ role: "system", content: req.system }];
      for (const m of req.messages) {
        if (typeof m.content === "string") { messages.push({ role: m.role, content: m.content }); continue; }
        if (m.role === "assistant") {
          const text = m.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n");
          const calls = m.content.filter((b): b is Extract<AiBlock, { type: "tool_use" }> => b.type === "tool_use")
            .map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
          messages.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
        } else {
          for (const b of m.content) if (b.type === "tool_result") messages.push({ role: "tool", tool_call_id: b.tool_use_id, content: b.content });
          const text = m.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n");
          if (text) messages.push({ role: "user", content: text });
        }
      }
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model, messages, max_completion_tokens: req.max_tokens ?? 1024,
          ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })) } : {}),
        }),
      });
      if (!res.ok) throw new Error(`AI request failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
      const j = (await res.json()) as { choices: { message: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] }; finish_reason: string }[] };
      const msg = j.choices[0]?.message ?? {};
      const content: AiBlock[] = [];
      if (msg.content) content.push({ type: "text", text: msg.content });
      for (const t of msg.tool_calls ?? []) {
        let input: Record<string, unknown> = {};
        try { input = JSON.parse(t.function.arguments || "{}"); } catch { /* bad JSON from the model: call with no input */ }
        content.push({ type: "tool_use", id: t.id, name: t.function.name, input });
      }
      return { content, stop_reason: (msg.tool_calls?.length ?? 0) > 0 ? "tool_use" : "end_turn" };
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

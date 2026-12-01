/**
 * Minimal Claude (Anthropic Messages API) client with tool use. Set ANTHROPIC_API_KEY; AI_MODEL picks the model.
 * Tests pass a scripted fake implementing the same `create` call.
 */
export interface AiTool { name: string; description: string; input_schema: Record<string, unknown> }
export type AiBlock = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> } | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };
export interface AiMessage { role: "user" | "assistant"; content: string | AiBlock[] }
export interface AiResponse { content: AiBlock[]; stop_reason: string }
export interface Ai { create(req: { system: string; messages: AiMessage[]; tools?: AiTool[]; max_tokens?: number }): Promise<AiResponse> }

export function anthropicAi(apiKey: string, model = process.env.AI_MODEL ?? "claude-sonnet-5-5"): Ai {
  return {
    async create(req) {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: req.max_tokens ?? 1024, system: req.system, messages: req.messages, tools: req.tools }),
      });
      if (!res.ok) throw new Error(`AI request failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
      return (await res.json()) as AiResponse;
    },
  };
}

/** Runs the tool loop until the model answers in text (max `turns` tool rounds). Returns the reply and the full transcript. */
export async function runTools(ai: Ai, system: string, history: AiMessage[], tools: AiTool[], call: (name: string, input: Record<string, unknown>) => Promise<unknown>, turns = 6) {
  const messages = [...history];
  for (let i = 0; i < turns; i++) {
    const res = await ai.create({ system, messages, tools });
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

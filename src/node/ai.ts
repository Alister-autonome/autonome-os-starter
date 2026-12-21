/**
 * The Workers AI binding's shape, over any OpenAI-compatible chat API: OpenAI, Ollama, LM Studio, vLLM, or a gateway in
 * front of Amazon Bedrock. Set AI_BASE_URL, AI_MODEL and (unless it's local) AI_API_KEY.
 */
import type { WorkersAiBinding } from "../types.js";

export function openAiCompatible(baseUrl: string, model: string, apiKey = ""): WorkersAiBinding {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    async run(_cloudflareModel, input) {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({ model, messages: input.messages, max_tokens: input.max_tokens, temperature: input.temperature }),
        signal: AbortSignal.timeout(120_000),
      });
      const body = (await res.json().catch(() => ({}))) as { choices?: { message?: { content?: string } }[]; error?: { message?: string } };
      if (!res.ok) throw new Error(`The AI service answered ${res.status}: ${body.error?.message ?? "no reason given"}`);
      return { response: body.choices?.[0]?.message?.content ?? "" };
    },
  };
}

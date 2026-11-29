/*
 * One small function: give a language model a system prompt, the user's words
 * and a list of tools, and get back the single tool it chose.
 * Works with Anthropic, and with any OpenAI-compatible endpoint (OpenAI,
 * Gemini, Groq, OpenRouter and others) through LLM_BASE_URL.
 * Several keys may be set; they are used in turn (see keys.ts).
 */
import { config } from './config';
import { KeyNotSet, Upstream } from './errors';
import type { ToolDef } from '../core/understanding';

export interface ToolCall { name: string; args: Record<string, unknown> }

export async function chooseTool(system: string, user: string, tools: ToolDef[]): Promise<ToolCall | null> {
  const { provider } = config.llm;
  if (!provider) throw new KeyNotSet('understand');
  return provider === 'anthropic' ? anthropic(system, user, tools) : openAiCompatible(system, user, tools);
}

function anthropic(system: string, user: string, tools: ToolDef[]): Promise<ToolCall | null> {
  return config.llm.keys.use(async (key) => {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: config.llm.model,
        max_tokens: 300,
        system,
        messages: [{ role: 'user', content: user }],
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
        tool_choice: { type: 'any' },
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Upstream('language model', res.status, await res.text());
    const data = (await res.json()) as { content?: { type: string; name?: string; input?: Record<string, unknown> }[] };
    const call = (data.content || []).find((c) => c.type === 'tool_use');
    return call && call.name ? { name: call.name, args: call.input || {} } : null;
  });
}

function openAiCompatible(system: string, user: string, tools: ToolDef[]): Promise<ToolCall | null> {
  return config.llm.keys.use(async (key) => {
    const res = await fetch(config.llm.baseUrl + '/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: config.llm.model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
        tool_choice: 'required',
        temperature: 0,
        ...(config.llm.reasoningEffort ? { reasoning_effort: config.llm.reasoningEffort } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Upstream('language model', res.status, await res.text());
    const data = (await res.json()) as { choices?: { message?: { tool_calls?: { function?: { name?: string; arguments?: string } }[] } }[] };
    const fn = data.choices?.[0]?.message?.tool_calls?.[0]?.function;
    if (!fn || !fn.name) return null;
    let args: Record<string, unknown> = {};
    try { args = fn.arguments ? JSON.parse(fn.arguments) : {}; } catch { return null; }
    return { name: fn.name, args };
  });
}

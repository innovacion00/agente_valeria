import type { OpenAiTool, Tool } from '../tools/define';
import { toOpenAiTools } from '../tools/define';
import type { ToolContext } from '../tools/context';

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export type AssistantMessage = {
  role: 'assistant';
  content: string | null;
  tool_calls?: ToolCall[];
};

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | AssistantMessage
  | { role: 'tool'; tool_call_id: string; content: string };

export interface LlmClient {
  complete(messages: ChatMessage[], tools: OpenAiTool[]): Promise<AssistantMessage>;
}

export class AgentLimitError extends Error {
  constructor(iterations: number) {
    super(`El agente no terminó tras ${iterations} iteraciones`);
  }
}

export interface RunAgentOptions {
  llm: LlmClient;
  tools: Tool[];
  ctx: ToolContext;
  systemPrompt: string;
  userContent: string;
  maxIterations: number;
  onToolCall?: (name: string, args: string, result: unknown) => void;
}

export async function runAgent(opts: RunAgentOptions): Promise<void> {
  const toolDefs = toOpenAiTools(opts.tools);
  const byName = new Map(opts.tools.map((t) => [t.name, t]));
  const messages: ChatMessage[] = [
    { role: 'system', content: opts.systemPrompt },
    { role: 'user', content: opts.userContent },
  ];

  for (let i = 0; i < opts.maxIterations; i++) {
    const reply = await opts.llm.complete(messages, toolDefs);
    messages.push(reply);
    if (!reply.tool_calls?.length) return;

    for (const call of reply.tool_calls) {
      const tool = byName.get(call.function.name);
      let result: unknown;
      if (!tool) {
        result = { error: `La herramienta "${call.function.name}" no existe` };
      } else {
        try {
          result = await tool.execute(call.function.arguments, opts.ctx);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          opts.onToolCall?.(call.function.name, call.function.arguments, { fatalError: message });
          throw new Error(`Falló la herramienta ${call.function.name}: ${message}`, { cause: err });
        }
      }
      opts.onToolCall?.(call.function.name, call.function.arguments, result);
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }
  throw new AgentLimitError(opts.maxIterations);
}

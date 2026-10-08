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
  /** Se evalúa tras cada ronda de herramientas; si es true el agente termina sin pedir otra vuelta al modelo. */
  shouldStop?: () => boolean;
  /** Máximo de llamadas por herramienta en una misma ejecución; al alcanzarlo la herramienta se retira. */
  callLimits?: Record<string, number>;
}

export async function runAgent(opts: RunAgentOptions): Promise<void> {
  const byName = new Map(opts.tools.map((t) => [t.name, t]));
  const messages: ChatMessage[] = [
    { role: 'system', content: opts.systemPrompt },
    { role: 'user', content: opts.userContent },
  ];

  const executed = new Set<string>();
  const callCounts = new Map<string, number>();
  const removed = new Set<string>();
  let nudged = false;
  let noToolNudged = false;

  for (let i = 0; i < opts.maxIterations; i++) {
    const offered = opts.tools.filter((t) => !removed.has(t.name));
    const reply = await opts.llm.complete(messages, toOpenAiTools(offered));
    messages.push(reply);
    if (!reply.tool_calls?.length) {
      // El modelo escribió texto en vez de usar una herramienta: ese texto NUNCA llega al cliente. Se le avisa una vez.
      if (opts.shouldStop && !opts.shouldStop() && !noToolNudged) {
        noToolNudged = true;
        messages.push({
          role: 'user',
          content:
            'Tu mensaje de texto NO se envía al cliente. Para responder debes usar la herramienta reply_to_email; si no puedes resolver la solicitud, usa escalate_to_human.',
        });
        continue;
      }
      return;
    }

    let blockedThisTurn = false;
    for (const call of reply.tool_calls) {
      const tool = byName.get(call.function.name);
      const signature = `${call.function.name}:${call.function.arguments}`;
      let result: unknown;
      if (!tool) {
        result = { error: `La herramienta "${call.function.name}" no existe` };
      } else if (executed.has(signature)) {
        // Evita bucles: el modelo repite la misma consulta en vez de responder.
        blockedThisTurn = true;
        result = {
          error:
            'Ya hiciste exactamente esta misma llamada y ya tienes su resultado. No la repitas: usa esa información y responde con reply_to_email, o usa escalate_to_human si no puedes resolverlo.',
        };
      } else if (removed.has(call.function.name)) {
        blockedThisTurn = true;
        result = {
          error: `Ya usaste ${call.function.name} las veces permitidas. Con la información que tienes, responde con reply_to_email o usa escalate_to_human.`,
        };
      } else {
        executed.add(signature);
        const used = (callCounts.get(call.function.name) ?? 0) + 1;
        callCounts.set(call.function.name, used);
        const limit = opts.callLimits?.[call.function.name];
        if (limit !== undefined && used >= limit) removed.add(call.function.name);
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
    if (opts.shouldStop?.()) return;
    // Si el modelo chocó con un bloqueo (consulta repetida o herramienta agotada), se le ordena responder ya.
    if (!nudged && blockedThisTurn) {
      nudged = true;
      messages.push({
        role: 'user',
        content:
          'Ya tienes toda la información disponible. Redacta AHORA la respuesta final con reply_to_email (o usa escalate_to_human si no puedes resolverlo). No llames más herramientas de consulta.',
      });
    }
  }
  throw new AgentLimitError(opts.maxIterations);
}

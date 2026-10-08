import OpenAI from 'openai';
import type { AssistantMessage, ChatMessage, LlmClient } from './agent';
import type { OpenAiTool } from '../tools/define';

export class OpenAiLlm implements LlmClient {
  constructor(
    private readonly client: OpenAI,
    private readonly model: string,
  ) {}

  async complete(messages: ChatMessage[], tools: OpenAiTool[]): Promise<AssistantMessage> {
    const res = await this.client.chat.completions.create({
      model: this.model,
      messages: messages as OpenAI.Chat.ChatCompletionMessageParam[],
      tools: tools as OpenAI.Chat.ChatCompletionTool[],
      temperature: 0.2,
    });
    const msg = res.choices[0].message;
    const toolCalls = (msg.tool_calls ?? [])
      .filter((c) => c.type === 'function')
      .map((c) => ({
        id: c.id,
        type: 'function' as const,
        function: { name: c.function.name, arguments: c.function.arguments },
      }));
    return { role: 'assistant', content: msg.content, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) };
  }
}

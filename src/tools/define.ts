import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { ToolContext } from './context';

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** Valida los argumentos del modelo y ejecuta. Los errores de validación se devuelven al modelo; las excepciones de ejecución se propagan. */
  execute(rawArgs: string, ctx: ToolContext): Promise<unknown>;
}

export function defineTool<S extends z.ZodTypeAny>(def: {
  name: string;
  description: string;
  schema: S;
  run: (args: z.infer<S>, ctx: ToolContext) => Promise<unknown>;
}): Tool {
  // JSON Schema draft-07: OpenAI exige números en exclusiveMinimum (openApi3 los emite como booleanos).
  const { $schema: _ignored, ...parameters } = zodToJsonSchema(def.schema, { target: 'jsonSchema7' }) as Record<string, unknown>;
  return {
    name: def.name,
    description: def.description,
    parameters,
    async execute(rawArgs, ctx) {
      let json: unknown;
      try {
        json = JSON.parse(rawArgs || '{}');
      } catch {
        return { error: 'Los argumentos no son JSON válido' };
      }
      const parsed = def.schema.safeParse(json);
      if (!parsed.success) return { error: `Argumentos inválidos: ${parsed.error.message}` };
      return def.run(parsed.data, ctx);
    },
  };
}

export interface OpenAiTool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export function toOpenAiTools(tools: Tool[]): OpenAiTool[] {
  return tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
}

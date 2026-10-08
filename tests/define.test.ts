import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { defineTool, toOpenAiTools } from '../src/tools/define';
import { makeCtx } from './helpers/fakes';

const tool = defineTool({
  name: 'echo',
  description: 'Devuelve n',
  schema: z.object({ n: z.number().int(), label: z.string().optional() }),
  run: async (args) => ({ got: args.n }),
});

describe('defineTool', () => {
  it('parses valid JSON args and runs', async () => {
    expect(await tool.execute('{"n": 3}', makeCtx())).toEqual({ got: 3 });
  });
  it('returns an error object for invalid args instead of throwing', async () => {
    const r = (await tool.execute('{"n": "x"}', makeCtx())) as { error: string };
    expect(r.error).toMatch(/inválidos/);
  });
  it('returns an error object for malformed JSON', async () => {
    const r = (await tool.execute('{nope', makeCtx())) as { error: string };
    expect(r.error).toMatch(/JSON/);
  });
  it('exports an OpenAI function definition with a JSON schema', () => {
    const [def] = toOpenAiTools([tool]);
    expect(def.type).toBe('function');
    expect(def.function.name).toBe('echo');
    expect(def.function.parameters).toMatchObject({ type: 'object', required: ['n'] });
    expect(def.function.parameters).not.toHaveProperty('$schema');
  });
});

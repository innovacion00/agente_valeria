import { describe, it, expect } from 'vitest';
import { runAgent, AgentLimitError } from '../src/agent/agent';
import { buildTools } from '../src/tools';
import { FakeLlm, done, makeCtx, toolCall } from './helpers/fakes';

describe('runAgent', () => {
  it('executes tool calls then finishes', async () => {
    const ctx = makeCtx({ mode: 'auto' });
    const llm = new FakeLlm([
      toolCall('get_hotel_info', { topic: 'parking', city: 'BOGOTA' }),
      toolCall('reply_to_email', { body: 'Estimado cliente, el parqueadero es gratis.' }),
      done,
    ]);
    const logged: string[] = [];
    await runAgent({
      llm, tools: buildTools(), ctx, systemPrompt: 'sys', userContent: 'hola', maxIterations: 5,
      onToolCall: (name) => logged.push(name),
    });
    expect(logged).toEqual(['get_hotel_info', 'reply_to_email']);
    expect(ctx.state.replied).toBe('sent');
  });

  it('feeds tool results back to the model', async () => {
    const ctx = makeCtx();
    const llm = new FakeLlm([toolCall('get_hotel_info', { topic: 'parking', city: 'BOGOTA' }), done]);
    await runAgent({ llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 5 });
    const second = llm.seen[1];
    const toolMsg = second.find((m) => m.role === 'tool');
    expect(toolMsg && 'content' in toolMsg && toolMsg.content).toContain('Madisson');
  });

  it('returns an error to the model for unknown tools', async () => {
    const ctx = makeCtx();
    const llm = new FakeLlm([toolCall('hack_the_planet', {}), done]);
    await runAgent({ llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 5 });
    const toolMsg = llm.seen[1].find((m) => m.role === 'tool');
    expect(toolMsg && 'content' in toolMsg && toolMsg.content).toContain('no existe');
  });

  it('throws AgentLimitError when it never finishes', async () => {
    const ctx = makeCtx();
    const script = Array.from({ length: 3 }, () => toolCall('get_hotel_info', { topic: 'hotels' }));
    await expect(
      runAgent({ llm: new FakeLlm(script), tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 3 }),
    ).rejects.toBeInstanceOf(AgentLimitError);
  });

  it('propagates API failures from tools', async () => {
    const ctx = makeCtx();
    ctx.api.failWith = new Error('API caída');
    const llm = new FakeLlm([
      toolCall('check_availability', { city: 'CARTAGENA', checkIn: '2026-12-15', nights: 2, rooms: [{ adults: 2 }] }),
    ]);
    await expect(
      runAgent({ llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 3 }),
    ).rejects.toThrow('API caída');
  });
});

describe('runAgent: diagnóstico de fallos', () => {
  it('names the failing tool in the error and logs it before rethrowing', async () => {
    const ctx = makeCtx();
    ctx.api.failWith = new Error('API caída');
    const logged: { name: string; result: unknown }[] = [];
    const llm = new FakeLlm([
      toolCall('check_availability', { city: 'CARTAGENA', checkIn: '2026-12-15', nights: 2, rooms: [{ adults: 2 }] }),
    ]);
    await expect(
      runAgent({
        llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 3,
        onToolCall: (name, _args, result) => logged.push({ name, result }),
      }),
    ).rejects.toThrow('Falló la herramienta check_availability: API caída');
    expect(logged).toEqual([{ name: 'check_availability', result: { fatalError: 'API caída' } }]);
  });
});

describe('runAgent: evita bucles de llamadas repetidas', () => {
  it('does not execute an identical tool call twice and tells the model to answer', async () => {
    const ctx = makeCtx({ mode: 'auto' });
    const same = { topic: 'parking', city: 'SANTA_MARTA' };
    const llm = new FakeLlm([
      toolCall('get_hotel_info', same),
      toolCall('get_hotel_info', same),
      toolCall('reply_to_email', { body: 'Estimado cliente, el parqueadero es gratis.' }),
      done,
    ]);
    const results: unknown[] = [];
    await runAgent({
      llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 6,
      onToolCall: (name, _a, result) => { if (name === 'get_hotel_info') results.push(result); },
    });
    expect(results).toHaveLength(2);
    expect(results[0]).toHaveProperty('text');
    expect(results[1]).toMatchObject({ error: expect.stringContaining('No la repitas') });
    expect(ctx.state.replied).toBe('sent');
  });

  it('still allows the same tool with different arguments', async () => {
    const ctx = makeCtx();
    const llm = new FakeLlm([
      toolCall('get_hotel_info', { topic: 'parking', city: 'SANTA_MARTA' }),
      toolCall('get_hotel_info', { topic: 'parking', city: 'BOGOTA' }),
      done,
    ]);
    const results: unknown[] = [];
    await runAgent({
      llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 6,
      onToolCall: (_n, _a, result) => results.push(result),
    });
    expect(results.every((r) => 'text' in (r as object))).toBe(true);
  });
});

describe('runAgent: shouldStop y límites de llamadas', () => {
  it('stops right after the reply without asking the model for another turn', async () => {
    const ctx = makeCtx({ mode: 'auto' });
    const llm = new FakeLlm([toolCall('reply_to_email', { body: 'Estimado cliente, con gusto le ayudamos.' })]);
    await runAgent({
      llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 5,
      shouldStop: () => ctx.state.replied !== undefined,
    });
    expect(llm.seen).toHaveLength(1); // si pidiera otra vuelta, FakeLlm lanzaría "guion agotado"
    expect(ctx.state.replied).toBe('sent');
  });

  it('removes a tool after its call limit so the model can only answer', async () => {
    const ctx = makeCtx();
    const llm = new FakeLlm([
      toolCall('get_hotel_info', { topic: 'hotels' }),
      toolCall('get_hotel_info', { topic: 'parking', city: 'BOGOTA' }),
      toolCall('get_hotel_info', { topic: 'events', hotel: 'WINDSOR' }),
      toolCall('get_hotel_info', { topic: 'parking', city: 'CARTAGENA' }),
      done,
    ]);
    const results: unknown[] = [];
    await runAgent({
      llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 8,
      callLimits: { get_hotel_info: 3 },
      onToolCall: (_n, _a, result) => results.push(result),
    });
    // Se ofrece en las 3 primeras vueltas y deja de ofrecerse desde la cuarta
    expect(llm.toolsOffered[2]).toContain('get_hotel_info');
    expect(llm.toolsOffered[3]).not.toContain('get_hotel_info');
    expect(llm.toolsOffered[3]).toContain('reply_to_email');
    expect(results[2]).toHaveProperty('email'); // la tercera sí se ejecuta
    expect(results[3]).toMatchObject({ error: expect.stringContaining('las veces permitidas') });
  });
});

describe('runAgent: empujón para responder tras un bloqueo', () => {
  it('adds a direct instruction to reply once, after the model hits a blocked call', async () => {
    const ctx = makeCtx();
    const same = { topic: 'hotels', city: 'BOGOTA' };
    const llm = new FakeLlm([
      toolCall('get_hotel_info', same),
      toolCall('get_hotel_info', same), // repetida: se bloquea y se activa el empujón
      done,
    ]);
    await runAgent({ llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 6 });
    const lastTurn = llm.seen[2];
    const nudges = lastTurn.filter((m) => m.role === 'user' && m.content.includes('Redacta AHORA la respuesta final'));
    expect(nudges).toHaveLength(1);
  });

  it('does not nudge when nothing was blocked', async () => {
    const ctx = makeCtx();
    const llm = new FakeLlm([toolCall('get_hotel_info', { topic: 'hotels' }), done]);
    await runAgent({ llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 6 });
    expect(llm.seen[1].some((m) => m.role === 'user' && m.content.includes('Redacta AHORA'))).toBe(false);
  });
});

describe('runAgent: respuesta escrita como texto en vez de herramienta', () => {
  it('reminds the model once that plain text is not sent, and then lets it reply with the tool', async () => {
    const ctx = makeCtx({ mode: 'auto' });
    const llm = new FakeLlm([
      { role: 'assistant', content: 'Estimado cliente, indíquenos el hotel...' }, // texto plano: no se enviaría
      toolCall('reply_to_email', { body: 'Estimado cliente, indíquenos en qué hotel se hospedará.' }),
    ]);
    await runAgent({
      llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 5,
      shouldStop: () => ctx.state.replied !== undefined || ctx.state.hold !== undefined,
    });
    expect(ctx.state.replied).toBe('sent');
    expect(llm.seen[1].some((m) => m.role === 'user' && m.content.includes('NO se envía al cliente'))).toBe(true);
  });

  it('reminds only once: a second plain-text answer ends the run without looping', async () => {
    const ctx = makeCtx();
    const llm = new FakeLlm([
      { role: 'assistant', content: 'texto 1' },
      { role: 'assistant', content: 'texto 2' },
    ]);
    await runAgent({
      llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 8,
      shouldStop: () => ctx.state.replied !== undefined || ctx.state.hold !== undefined,
    });
    expect(llm.seen).toHaveLength(2);
    expect(ctx.state.replied).toBeUndefined();
  });

  it('does not remind when no stop condition is configured (plain runs finish immediately)', async () => {
    const ctx = makeCtx();
    const llm = new FakeLlm([{ role: 'assistant', content: 'listo' }]);
    await runAgent({ llm, tools: buildTools(), ctx, systemPrompt: 's', userContent: 'u', maxIterations: 5 });
    expect(llm.seen).toHaveLength(1);
  });
});

import { describe, it, expect } from 'vitest';
import { Outbox } from '../src/outbox';
import { FakeGateway, makeEmail } from './helpers/fakes';

function capture() {
  const lines: string[] = [];
  return { lines, log: (m: string) => lines.push(m) };
}

describe('Outbox deja registro de cada envío (supervisión)', () => {
  it('auto: logs every reply sent with recipient, subject and body', async () => {
    const { lines, log } = capture();
    const out = new Outbox(new FakeGateway(), 'auto', log);
    await out.reply(makeEmail({ from: 'Ana <ana@x.com>', subject: 'Cotización' }), 'Cuerpo de la respuesta');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('[auto] respuesta ENVIADA a Ana <ana@x.com> (Cotización)');
    expect(lines[0]).toContain('Cuerpo de la respuesta');
  });

  it('auto: logs forwards', async () => {
    const { lines, log } = capture();
    await new Outbox(new FakeGateway(), 'auto', log).forward(makeEmail({ subject: 'Tutela' }), 'legal@x.com');
    expect(lines[0]).toMatch(/\[auto\] correo REENVIADO a legal@x\.com/);
  });

  it('draft: logs the draft created', async () => {
    const { lines, log } = capture();
    await new Outbox(new FakeGateway(), 'draft', log).reply(makeEmail(), 'hola');
    expect(lines[0]).toMatch(/^\[draft\] borrador creado/);
  });

  it('does not log when nothing was sent (a failing send throws before logging)', async () => {
    const { lines, log } = capture();
    const gw = new FakeGateway();
    gw.reply = async () => { throw new Error('Gmail caído'); };
    await expect(new Outbox(gw, 'auto', log).reply(makeEmail(), 'x')).rejects.toThrow('Gmail caído');
    expect(lines).toHaveLength(0);
  });
});

import { describe, it, expect } from 'vitest';
import { buildMimeRaw, replySubject } from '../src/gmail/mime';

function decode(raw: string) {
  const text = Buffer.from(raw, 'base64url').toString('utf8');
  const [head, ...rest] = text.split('\r\n\r\n');
  const body = Buffer.from(rest.join('\r\n\r\n').replace(/\r\n/g, ''), 'base64').toString('utf8');
  return { head, body };
}

describe('buildMimeRaw', () => {
  it('builds headers and a UTF-8 base64 body', () => {
    const raw = buildMimeRaw({
      from: 'reservas@gehsuites.com', to: 'juan@gmail.com', subject: 'Re: Cotización',
      body: 'Estimado cliente,\nGracias por su interés.', inReplyTo: '<abc@mail>', references: '<prev@mail>',
    });
    const { head, body } = decode(raw);
    expect(head).toContain('From: reservas@gehsuites.com');
    expect(head).toContain('To: juan@gmail.com');
    expect(head).toContain('In-Reply-To: <abc@mail>');
    expect(head).toContain('References: <prev@mail> <abc@mail>');
    expect(head).toMatch(/Subject: =\?UTF-8\?B\?/);
    expect(body).toBe('Estimado cliente,\nGracias por su interés.');
  });

  it('keeps ASCII subjects readable and omits threading headers when absent', () => {
    const { head } = decode(buildMimeRaw({ from: 'a@b.com', to: 'c@d.com', subject: 'Hello', body: 'x' }));
    expect(head).toContain('Subject: Hello');
    expect(head).not.toContain('In-Reply-To');
  });
});

describe('replySubject', () => {
  it('prefixes Re: once', () => {
    expect(replySubject('Hola')).toBe('Re: Hola');
    expect(replySubject('Re: Hola')).toBe('Re: Hola');
  });
});

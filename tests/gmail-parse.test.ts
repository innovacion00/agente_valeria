import { describe, it, expect } from 'vitest';
import type { gmail_v1 } from 'googleapis';
import { extractBody, htmlToText, parseInbound, parseThreadMessage } from '../src/gmail/parse';

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

const plainMsg: gmail_v1.Schema$Message = {
  id: 'm1',
  threadId: 't1',
  internalDate: '1790000000000',
  payload: {
    mimeType: 'multipart/alternative',
    headers: [
      { name: 'From', value: 'Juan <juan@gmail.com>' },
      { name: 'Subject', value: 'Cotización' },
      { name: 'Message-ID', value: '<abc@mail>' },
      { name: 'Date', value: 'Thu, 8 Oct 2026 10:00:00 -0500' },
    ],
    parts: [
      { mimeType: 'text/plain', body: { data: b64('Hola\nquiero cotizar') } },
      { mimeType: 'text/html', body: { data: b64('<p>Hola</p>') } },
    ],
  },
};

describe('gmail parse', () => {
  it('parses an inbound email, preferring text/plain', () => {
    const e = parseInbound(plainMsg);
    expect(e).toMatchObject({
      id: 'm1', threadId: 't1', from: 'Juan <juan@gmail.com>', subject: 'Cotización',
      body: 'Hola\nquiero cotizar', rfcMessageId: '<abc@mail>',
    });
  });

  it('falls back to html converted to text', () => {
    const payload: gmail_v1.Schema$MessagePart = {
      mimeType: 'text/html',
      body: { data: b64('<div>Hola<br>mundo &amp; todos</div>') },
    };
    expect(extractBody(payload)).toBe('Hola\nmundo & todos');
  });

  it('htmlToText strips scripts and styles', () => {
    expect(htmlToText('<style>a{}</style><script>x()</script><p>Hola</p>')).toBe('Hola');
  });

  it('marks messages from our mailbox as fromUs and strips quoted history', () => {
    const msg: gmail_v1.Schema$Message = {
      id: 'm2', threadId: 't1',
      payload: {
        mimeType: 'text/plain',
        headers: [{ name: 'From', value: 'Reservas <reservas@gehsuites.com>' }, { name: 'Date', value: 'd' }],
        body: { data: b64('Precio $538,000\n> viejo') },
      },
    };
    const tm = parseThreadMessage(msg, 'reservas@gehsuites.com');
    expect(tm.fromUs).toBe(true);
    expect(tm.body).toBe('Precio $538,000');
  });
});

import { describe, it, expect } from 'vitest';
import type { gmail_v1 } from 'googleapis';
import { detectAutomation, extractBody, htmlToText, parseInbound, parseThreadMessage } from '../src/gmail/parse';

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

describe('detectAutomation (cabeceras)', () => {
  const withHeaders = (headers: Record<string, string>) =>
    ({ headers: Object.entries(headers).map(([name, value]) => ({ name, value })) }) as gmail_v1.Schema$MessagePart;

  it('detects real automatic replies (RFC 3834 auto-replied, X-Autoreply, Precedence auto_reply)', () => {
    expect(detectAutomation(withHeaders({ 'Auto-Submitted': 'auto-replied' }))).toBe('auto-reply');
    expect(detectAutomation(withHeaders({ 'X-Autoreply': 'yes' }))).toBe('auto-reply');
    expect(detectAutomation(withHeaders({ Precedence: 'auto_reply' }))).toBe('auto-reply');
  });

  it('detects newsletters and bulk mail', () => {
    expect(detectAutomation(withHeaders({ 'List-Unsubscribe': '<mailto:baja@x.com>' }))).toBe('bulk');
    expect(detectAutomation(withHeaders({ 'List-Id': '<news.x.com>' }))).toBe('bulk');
    expect(detectAutomation(withHeaders({ Precedence: 'bulk' }))).toBe('bulk');
  });

  it('treats other auto-generated mail (help desks) as bulk, never as discardable auto-replies', () => {
    expect(detectAutomation(withHeaders({ 'Auto-Submitted': 'auto-generated' }))).toBe('bulk');
  });

  it('leaves normal person-to-person mail alone', () => {
    expect(detectAutomation(withHeaders({ From: 'Juan <j@x.com>', 'Auto-Submitted': 'no' }))).toBeUndefined();
    expect(detectAutomation(withHeaders({ From: 'Juan <j@x.com>' }))).toBeUndefined();
  });

  it('parseInbound exposes the detection', () => {
    const msg: gmail_v1.Schema$Message = {
      id: 'n1', threadId: 't1',
      payload: {
        mimeType: 'text/plain',
        headers: [
          { name: 'From', value: 'Avianca <avianca@newsletter.avianca.com>' },
          { name: 'Subject', value: 'Reserva ya tu viaje' },
          { name: 'List-Unsubscribe', value: '<https://x/baja>' },
        ],
        body: { data: Buffer.from('promo', 'utf8').toString('base64url') },
      },
    };
    expect(parseInbound(msg).automation).toBe('bulk');
  });
});

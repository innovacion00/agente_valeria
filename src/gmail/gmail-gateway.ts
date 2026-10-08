import { google, type gmail_v1 } from 'googleapis';
import type { InboundEmail, ThreadMessage } from '../types';
import type { MailGateway } from './gateway';
import { buildMimeRaw, replySubject } from './mime';
import { parseInbound, parseThreadMessage } from './parse';
import { isRealMessage, pickPendingMessage } from './pending';

export function createGmailClient(cfg: { clientId: string; clientSecret: string; refreshToken: string }): gmail_v1.Gmail {
  const auth = new google.auth.OAuth2(cfg.clientId, cfg.clientSecret);
  auth.setCredentials({ refresh_token: cfg.refreshToken });
  return google.gmail({ version: 'v1', auth });
}

export class GmailGateway implements MailGateway {
  /** Hilos ya evaluados sin pendientes, por historyId: si el hilo no cambió no se vuelve a descargar. */
  private readonly noPendingAt = new Map<string, string>();
  private readonly lookbackDays: number;
  private readonly maxThreads: number;

  constructor(
    private readonly gmail: gmail_v1.Gmail,
    private readonly mailbox: string,
    opts: { lookbackDays?: number; maxThreads?: number } = {},
  ) {
    this.lookbackDays = opts.lookbackDays ?? 3;
    this.maxThreads = opts.maxThreads ?? 100;
  }

  async listPending(): Promise<InboundEmail[]> {
    const threads: gmail_v1.Schema$Thread[] = [];
    let pageToken: string | undefined;
    do {
      const page = await this.gmail.users.threads.list({
        userId: 'me',
        q: `in:inbox newer_than:${this.lookbackDays}d`,
        maxResults: Math.min(100, this.maxThreads - threads.length),
        pageToken,
      });
      threads.push(...(page.data.threads ?? []));
      pageToken = page.data.nextPageToken ?? undefined;
    } while (pageToken && threads.length < this.maxThreads);

    const out: InboundEmail[] = [];
    for (const t of threads) {
      if (!t.id) continue;
      if (t.historyId && this.noPendingAt.get(t.id) === t.historyId) continue;
      const full = await this.gmail.users.threads.get({ userId: 'me', id: t.id, format: 'full' });
      const pending = pickPendingMessage(full.data.messages ?? [], this.mailbox);
      if (!pending) {
        if (t.historyId) this.noPendingAt.set(t.id, t.historyId);
        continue;
      }
      out.push(parseInbound(pending));
    }
    return out.sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  }

  async getThread(threadId: string): Promise<ThreadMessage[]> {
    const res = await this.gmail.users.threads.get({ userId: 'me', id: threadId, format: 'full' });
    // Los borradores no se enviaron: no deben verse como mensajes nuestros ni como precios ya cotizados.
    return (res.data.messages ?? []).filter(isRealMessage).map((m) => parseThreadMessage(m, this.mailbox));
  }

  private replyRaw(email: InboundEmail, body: string): string {
    return buildMimeRaw({
      from: this.mailbox,
      to: email.from,
      subject: replySubject(email.subject),
      body,
      inReplyTo: email.rfcMessageId,
      references: email.references,
    });
  }

  private forwardRaw(email: InboundEmail, to: string): string {
    const body =
      `---------- Mensaje reenviado ----------\nDe: ${email.from}\nFecha: ${email.receivedAt}\nAsunto: ${email.subject}\n\n${email.body}`;
    return buildMimeRaw({ from: this.mailbox, to, subject: `Fwd: ${email.subject}`, body });
  }

  async reply(email: InboundEmail, body: string): Promise<void> {
    await this.gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw: this.replyRaw(email, body), threadId: email.threadId },
    });
  }

  async createReplyDraft(email: InboundEmail, body: string): Promise<void> {
    await this.gmail.users.drafts.create({
      userId: 'me',
      requestBody: { message: { raw: this.replyRaw(email, body), threadId: email.threadId } },
    });
  }

  async forward(email: InboundEmail, to: string): Promise<void> {
    await this.gmail.users.messages.send({ userId: 'me', requestBody: { raw: this.forwardRaw(email, to) } });
  }

  async createForwardDraft(email: InboundEmail, to: string): Promise<void> {
    await this.gmail.users.drafts.create({
      userId: 'me',
      requestBody: { message: { raw: this.forwardRaw(email, to) } },
    });
  }

  async markRead(emailId: string): Promise<void> {
    await this.gmail.users.messages.modify({
      userId: 'me',
      id: emailId,
      requestBody: { removeLabelIds: ['UNREAD'] },
    });
  }
}

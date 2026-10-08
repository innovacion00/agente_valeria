import { google, type gmail_v1 } from 'googleapis';
import type { InboundEmail, ThreadMessage } from '../types';
import type { MailGateway } from './gateway';
import { buildMimeRaw, replySubject } from './mime';
import { parseInbound, parseThreadMessage } from './parse';

export function createGmailClient(cfg: { clientId: string; clientSecret: string; refreshToken: string }): gmail_v1.Gmail {
  const auth = new google.auth.OAuth2(cfg.clientId, cfg.clientSecret);
  auth.setCredentials({ refresh_token: cfg.refreshToken });
  return google.gmail({ version: 'v1', auth });
}

export class GmailGateway implements MailGateway {
  constructor(
    private readonly gmail: gmail_v1.Gmail,
    private readonly mailbox: string,
    private readonly maxResults = 25,
  ) {}

  async listUnread(): Promise<InboundEmail[]> {
    const list = await this.gmail.users.messages.list({
      userId: 'me',
      q: 'is:unread in:inbox',
      maxResults: this.maxResults,
    });
    const out: InboundEmail[] = [];
    for (const ref of list.data.messages ?? []) {
      const full = await this.gmail.users.messages.get({ userId: 'me', id: ref.id!, format: 'full' });
      out.push(parseInbound(full.data));
    }
    return out.reverse(); // más antiguos primero
  }

  async getThread(threadId: string): Promise<ThreadMessage[]> {
    const res = await this.gmail.users.threads.get({ userId: 'me', id: threadId, format: 'full' });
    return (res.data.messages ?? []).map((m) => parseThreadMessage(m, this.mailbox));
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

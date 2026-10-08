import type { InboundEmail, ThreadMessage } from '../types';

export interface MailGateway {
  listUnread(): Promise<InboundEmail[]>;
  getThread(threadId: string): Promise<ThreadMessage[]>;
  reply(email: InboundEmail, body: string): Promise<void>;
  createReplyDraft(email: InboundEmail, body: string): Promise<void>;
  forward(email: InboundEmail, to: string): Promise<void>;
  createForwardDraft(email: InboundEmail, to: string): Promise<void>;
  markRead(emailId: string): Promise<void>;
}

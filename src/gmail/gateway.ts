import type { InboundEmail, ThreadMessage } from '../types';

export interface MailGateway {
  /** Correos pendientes de respuesta: último mensaje de cada hilo reciente que no escribimos nosotros (leídos o no). */
  listPending(): Promise<InboundEmail[]>;
  getThread(threadId: string): Promise<ThreadMessage[]>;
  reply(email: InboundEmail, body: string): Promise<void>;
  createReplyDraft(email: InboundEmail, body: string): Promise<void>;
  forward(email: InboundEmail, to: string): Promise<void>;
  createForwardDraft(email: InboundEmail, to: string): Promise<void>;
  markRead(emailId: string): Promise<void>;
}

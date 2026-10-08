export type Mode = 'dry-run' | 'draft' | 'auto';

export interface ThreadMessage {
  id: string;
  from: string;
  date: string;
  body: string;
  fromUs: boolean;
}

export interface InboundEmail {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
  rfcMessageId?: string;
  references?: string;
}

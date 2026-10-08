import type { MailGateway } from './gmail/gateway';
import type { InboundEmail, Mode } from './types';

export type SendResult = 'sent' | 'drafted' | 'dry_run';

export class Outbox {
  constructor(
    private readonly gateway: MailGateway,
    readonly mode: Mode,
    private readonly log: (msg: string) => void = console.log,
  ) {}

  async reply(email: InboundEmail, body: string): Promise<SendResult> {
    switch (this.mode) {
      case 'auto':
        await this.gateway.reply(email, body);
        return 'sent';
      case 'draft':
        await this.gateway.createReplyDraft(email, body);
        return 'drafted';
      case 'dry-run':
        this.log(`[dry-run] respondería a ${email.from} (${email.subject}):\n${body}`);
        return 'dry_run';
    }
  }

  async forward(email: InboundEmail, to: string): Promise<SendResult> {
    switch (this.mode) {
      case 'auto':
        await this.gateway.forward(email, to);
        return 'sent';
      case 'draft':
        await this.gateway.createForwardDraft(email, to);
        return 'drafted';
      case 'dry-run':
        this.log(`[dry-run] reenviaría "${email.subject}" a ${to}`);
        return 'dry_run';
    }
  }

  /** Solo en modo auto se marca como leído; en los demás el humano debe seguir viendo el correo. */
  async markHandled(emailId: string): Promise<void> {
    if (this.mode === 'auto') await this.gateway.markRead(emailId);
  }
}

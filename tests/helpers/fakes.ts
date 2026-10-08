import type { AssistantMessage, ChatMessage, LlmClient } from '../../src/agent/agent';
import type {
  AvailabilityResult,
  BookingApi,
  BookingLookup,
  CreatedBooking,
  PaymentLink,
} from '../../src/api/booking-api';
import type { CancellationPolicies } from '../../src/config/cancellation';
import type { MailGateway } from '../../src/gmail/gateway';
import { Outbox } from '../../src/outbox';
import { newState, type ToolContext } from '../../src/tools/context';
import type { InboundEmail, Mode, ThreadMessage } from '../../src/types';

export function makeEmail(over: Partial<InboundEmail> = {}): InboundEmail {
  return {
    id: 'm1',
    threadId: 't1',
    from: 'Cliente <cliente@gmail.com>',
    subject: 'Cotización',
    body: 'Hola, quisiera cotizar',
    receivedAt: '2026-10-08T10:00:00Z',
    ...over,
  };
}

export class FakeGateway implements MailGateway {
  unread: InboundEmail[] = [];
  threads: Record<string, ThreadMessage[]> = {};
  calls: { method: string; args: unknown[] }[] = [];

  private rec(method: string, ...args: unknown[]) {
    this.calls.push({ method, args });
  }
  called(method: string): boolean {
    return this.calls.some((c) => c.method === method);
  }
  async listUnread() {
    this.rec('listUnread');
    return this.unread;
  }
  async getThread(threadId: string) {
    this.rec('getThread', threadId);
    return this.threads[threadId] ?? [];
  }
  async reply(email: InboundEmail, body: string) {
    this.rec('reply', email.id, body);
  }
  async createReplyDraft(email: InboundEmail, body: string) {
    this.rec('createReplyDraft', email.id, body);
  }
  async forward(email: InboundEmail, to: string) {
    this.rec('forward', email.id, to);
  }
  async createForwardDraft(email: InboundEmail, to: string) {
    this.rec('createForwardDraft', email.id, to);
  }
  async markRead(id: string) {
    this.rec('markRead', id);
  }
}

export class FakeBookingApi implements BookingApi {
  calls: string[] = [];
  failWith?: Error;
  availability: AvailabilityResult = { options: [] };
  booking: BookingLookup = { success: false };
  payment: PaymentLink | null = null;
  cancelResult = { cancelled: true, message: 'Reserva cancelada' };
  created: CreatedBooking = { locator: 'LOC123', formattedDetails: 'Reserva LOC123 creada' };

  private hit(name: string) {
    this.calls.push(name);
    if (this.failWith) throw this.failWith;
  }
  async checkAvailability(..._args: Parameters<BookingApi['checkAvailability']>) {
    this.hit('checkAvailability');
    return this.availability;
  }
  async getBooking(..._args: Parameters<BookingApi['getBooking']>) {
    this.hit('getBooking');
    return this.booking;
  }
  async createBooking(..._args: Parameters<BookingApi['createBooking']>) {
    this.hit('createBooking');
    return this.created;
  }
  async createPaymentLink(..._args: Parameters<BookingApi['createPaymentLink']>) {
    this.hit('createPaymentLink');
    return this.payment;
  }
  async cancelBooking(..._args: Parameters<BookingApi['cancelBooking']>) {
    this.hit('cancelBooking');
    return this.cancelResult;
  }
}

export const POLICIES: CancellationPolicies = {
  AZUAN: {
    default: { refundable: true, freeCancellationHoursBeforeCheckIn: 72 },
    rates: { NR: { refundable: false } },
  },
};

export function makeCtx(
  opts: {
    mode?: Mode;
    email?: InboundEmail;
    thread?: ThreadMessage[];
    api?: FakeBookingApi;
    gateway?: FakeGateway;
    now?: Date;
  } = {},
): ToolContext & { api: FakeBookingApi; gateway: FakeGateway } {
  const api = opts.api ?? new FakeBookingApi();
  const gateway = opts.gateway ?? new FakeGateway();
  const mode = opts.mode ?? 'auto';
  return {
    email: opts.email ?? makeEmail(),
    thread: opts.thread ?? [],
    deps: {
      api,
      outbox: new Outbox(gateway, mode, () => {}),
      policies: POLICIES,
      mode,
      signature: 'Atentamente,\nGeh Suites Hotels',
      now: () => opts.now ?? new Date('2026-10-08T12:00:00Z'),
    },
    state: newState(),
    api,
    gateway,
  };
}

export class FakeLlm implements LlmClient {
  seen: ChatMessage[][] = [];
  constructor(private script: AssistantMessage[]) {}
  async complete(messages: ChatMessage[]) {
    this.seen.push([...messages]);
    const next = this.script.shift();
    if (!next) throw new Error('FakeLlm: guion agotado');
    return next;
  }
}

let callCounter = 0;
export function toolCall(name: string, args: unknown): AssistantMessage {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [{ id: `call_${++callCounter}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
  };
}

export const done: AssistantMessage = { role: 'assistant', content: 'Listo' };

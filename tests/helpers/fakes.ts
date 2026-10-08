import type { AssistantMessage, ChatMessage, LlmClient } from '../../src/agent/agent';
import type {
  AvailabilityResult,
  BookingApi,
  BookingLookup,
  CreatedBooking,
  NewBooking,
  PaymentLink,
  PaymentLinkRequest,
  PmsReservation,
  RoomOption,
} from '../../src/api/booking-api';
import type { CancellationPolicies } from '../../src/config/cancellation';
import type { OpenAiTool } from '../../src/tools/define';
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
  pending: InboundEmail[] = [];
  threads: Record<string, ThreadMessage[]> = {};
  calls: { method: string; args: unknown[] }[] = [];

  private rec(method: string, ...args: unknown[]) {
    this.calls.push({ method, args });
  }
  called(method: string): boolean {
    return this.calls.some((c) => c.method === method);
  }
  async listPending() {
    this.rec('listPending');
    return this.pending;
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
  booking: BookingLookup = { found: false };
  paymentLink: PaymentLink = { url: 'https://pay/x', code: 'x' };
  cancelResult = { cancelled: true, message: 'Reserva cancelada' };
  created: CreatedBooking = { locator: 'CB3E9AE80E', message: 'ok' };
  lastPaymentRequest?: PaymentLinkRequest;
  lastBooking?: NewBooking;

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
  async createBooking(b: NewBooking) {
    this.hit('createBooking');
    this.lastBooking = b;
    return this.created;
  }
  async createPaymentLink(r: PaymentLinkRequest) {
    this.hit('createPaymentLink');
    this.lastPaymentRequest = r;
    return this.paymentLink;
  }
  async cancelBooking(..._args: Parameters<BookingApi['cancelBooking']>) {
    this.hit('cancelBooking');
    return this.cancelResult;
  }
}

export function makeOption(over: Partial<RoomOption> = {}): RoomOption {
  return {
    hotel: 'AZUAN',
    roomIndex: 0,
    roomId: '83528',
    roomName: 'Habitacion Doble Standard',
    unitsAvailable: 3,
    plan: 'SOLO_DESAYUNO',
    rateId: '99093',
    refundable: 'full',
    cancellationPolicy: 'The guest can cancel free of charge until the day of arrival.',
    priceBeforeTax: 452000,
    priceFinal: 538000,
    ...over,
  };
}

export function makeReservation(over: Partial<PmsReservation> = {}): PmsReservation {
  return {
    code: 'CB236E3B9A',
    locator: '',
    titular: 'JUAN PEREZ GOMEZ',
    status: 'GARANTIZADA',
    cancelled: false,
    checkIn: '2026-12-15',
    checkOut: '2026-12-17',
    channel: 'DIRECTO RESERVAS',
    price: 0,
    prepaid: 0,
    guestPaid: 0,
    agreements: '',
    ...over,
  };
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
  /** Nombres de las herramientas ofrecidas al modelo en cada vuelta. */
  toolsOffered: string[][] = [];
  constructor(private script: AssistantMessage[]) {}
  async complete(messages: ChatMessage[], tools: OpenAiTool[] = []) {
    this.seen.push([...messages]);
    this.toolsOffered.push(tools.map((t) => t.function.name));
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

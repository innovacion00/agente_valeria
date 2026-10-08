import type { BookingApi } from '../api/booking-api';
import type { CancellationPolicies } from '../config/cancellation';
import type { Outbox, SendResult } from '../outbox';
import type { InboundEmail, Mode, ThreadMessage } from '../types';

export interface Hold {
  kind: 'suppressed' | 'escalated';
  reason: string;
}

export interface ToolState {
  hold?: Hold;
  paymentSummary?: string;
  replied?: SendResult;
  /** Acciones de escritura que NO se ejecutaron realmente (modos dry-run / draft). */
  simulatedWrites: string[];
}

export function newState(): ToolState {
  return { simulatedWrites: [] };
}

export interface ToolDeps {
  api: BookingApi;
  outbox: Outbox;
  policies: CancellationPolicies;
  mode: Mode;
  signature: string;
  now: () => Date;
}

export interface ToolContext {
  email: InboundEmail;
  thread: ThreadMessage[];
  deps: ToolDeps;
  state: ToolState;
}

/** Marca el correo como retenido: el agente no debe responderlo. */
export function holdEmail(state: ToolState, kind: Hold['kind'], reason: string) {
  state.hold = { kind, reason };
  return {
    success: false,
    instruction: `Correo retenido (${kind}): ${reason}. NO respondas al cliente; termina sin más acciones.`,
  };
}

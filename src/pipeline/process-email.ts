import { runAgent, type LlmClient } from '../agent/agent';
import { buildSystemPrompt, buildUserContent } from '../agent/prompt';
import type { BookingApi } from '../api/booking-api';
import type { CancellationPolicies } from '../config/cancellation';
import { bogotaDate } from '../config/dates';
import { classify } from '../filters/prefilter';
import { stripQuoted } from '../filters/text';
import type { MailGateway } from '../gmail/gateway';
import type { Outbox, SendResult } from '../outbox';
import type { EmailStatus, Store } from '../store/store';
import { newState } from '../tools/context';
import { buildTools } from '../tools';
import type { InboundEmail, Mode } from '../types';

export interface PipelineDeps {
  store: Store;
  gateway: MailGateway;
  outbox: Outbox;
  api: BookingApi;
  llm: LlmClient;
  policies: CancellationPolicies;
  mode: Mode;
  signature: string;
  maxIterations: number;
  maxAttempts: number;
  legalForwardTo: string;
  /** Frenos de emergencia solo en modo auto. Si falta, se usan los valores por defecto. */
  limits?: { repliesPerHour: number; repliesPerThreadPerDay: number };
  /** Un correo más reciente que esto se deja esperar sin registrarlo, para que una persona lo atienda primero. */
  minEmailAgeMinutes?: number;
  /** Máximo de mensajes previos (sin contar el actual) que puede tener un hilo para que el agente lo atienda. Por defecto 2. */
  maxPreviousMessages?: number;
  now: () => Date;
  log: (msg: string) => void;
}

function statusFromSend(result: SendResult, sentStatus: EmailStatus): EmailStatus {
  return result === 'sent' ? sentStatus : result === 'drafted' ? 'drafted' : 'dry_run';
}

/** Última línea no vacía de la firma del agente: identifica los mensajes escritos por él frente a los de una persona. */
export function signatureMarker(signature: string): string {
  return signature.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).at(-1) ?? '';
}

export async function processEmail(deps: PipelineDeps, email: InboundEmail): Promise<EmailStatus | 'skipped'> {
  if (deps.store.isFinal(email.id)) return 'skipped';
  const ref = { emailId: email.id, threadId: email.threadId, from: email.from, subject: email.subject };

  try {
    const decision = classify(email);

    if (decision.kind === 'forward_legal') {
      const result = await deps.outbox.forward(email, deps.legalForwardTo);
      await deps.outbox.markHandled(email.id);
      const status = statusFromSend(result, 'forwarded');
      deps.store.recordOutcome(ref, status, decision.reason);
      return status;
    }
    if (decision.kind === 'ignore') {
      await deps.outbox.markHandled(email.id);
      deps.store.recordOutcome(ref, 'ignored', decision.reason);
      return 'ignored';
    }
    if (decision.kind === 'escalate') {
      deps.store.recordOutcome(ref, 'escalated', decision.reason);
      return 'escalated';
    }

    // Sin texto propio (solo adjunto, o respuesta intercalada que queda vacía al quitar lo citado): no hay qué atender.
    if (stripQuoted(email.body).trim() === '') {
      deps.store.recordOutcome(ref, 'escalated', 'El correo no trae texto (posible adjunto o respuesta intercalada)');
      return 'escalated';
    }

    // Freno de emergencia: ante un bucle (p. ej. dos autorrespuestas contestándose) o un error masivo,
    // se deja de responder sola y se pasa el correo a un humano.
    if (deps.mode === 'auto') {
      const limits = deps.limits ?? { repliesPerHour: 20, repliesPerThreadPerDay: 3 };
      const now = deps.now().getTime();
      const hourAgo = new Date(now - 3_600_000).toISOString();
      const dayAgo = new Date(now - 86_400_000).toISOString();
      if (deps.store.repliesSince(hourAgo) >= limits.repliesPerHour) {
        deps.store.recordOutcome(ref, 'escalated', `Freno de emergencia: ya se enviaron ${limits.repliesPerHour} respuestas automáticas en la última hora`);
        return 'escalated';
      }
      if (deps.store.repliesSince(dayAgo, email.threadId) >= limits.repliesPerThreadPerDay) {
        deps.store.recordOutcome(ref, 'escalated', `Freno de emergencia: ya se enviaron ${limits.repliesPerThreadPerDay} respuestas automáticas en este hilo hoy`);
        return 'escalated';
      }
    }

    const thread = await deps.gateway.getThread(email.threadId);

    // Si una persona del equipo ya escribió en este hilo (mensaje nuestro SIN la firma del agente), la conversación es suya:
    // el agente no interviene para no contradecirla ni duplicar respuestas.
    // El agente solo atiende hilos cortos (por defecto, como máximo 2 mensajes previos al actual: la solicitud y nuestra respuesta);
    // una conversación más larga la continúa una persona.
    const maxPrevious = deps.maxPreviousMessages ?? 2;
    const previousCount = thread.filter((m) => m.id !== email.id).length;
    if (previousCount > maxPrevious) {
      deps.store.recordOutcome(ref, 'escalated', `Hilo largo: ya tiene ${previousCount} mensajes previos (el agente atiende hasta ${maxPrevious})`);
      return 'escalated';
    }

    const marker = signatureMarker(deps.signature);
    if (marker && thread.some((m) => m.fromUs && !m.body.includes(marker))) {
      deps.store.recordOutcome(ref, 'escalated', 'Conversación atendida por una persona del equipo: el agente no interviene');
      return 'escalated';
    }

    const ctx = {
      email,
      thread,
      deps: {
        api: deps.api,
        outbox: deps.outbox,
        policies: deps.policies,
        mode: deps.mode,
        signature: deps.signature,
        now: deps.now,
      },
      state: newState(),
    };

    try {
      await runAgent({
        llm: deps.llm,
        tools: buildTools(),
        ctx,
        systemPrompt: buildSystemPrompt(bogotaDate(deps.now())),
        userContent: buildUserContent(email, thread),
        maxIterations: deps.maxIterations,
        onToolCall: (name, args, result) => deps.store.logAction(email.id, name, args, result),
        // Al responder o retener el correo no hace falta otra vuelta al modelo.
        shouldStop: () => ctx.state.replied !== undefined || ctx.state.hold !== undefined,
        // El modelo tiende a seguir consultando información que nadie pidió.
        callLimits: { get_hotel_info: 3, check_availability: 4 },
      });
    } catch (err) {
      // Si la respuesta ya salió, un fallo posterior NO debe reintentar el correo: se duplicaría la respuesta.
      if (ctx.state.replied === undefined) throw err;
      deps.log(`Aviso en ${email.id}: la respuesta ya se envió y luego falló el agente: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (ctx.state.hold) {
      deps.store.recordOutcome(ref, ctx.state.hold.kind, ctx.state.hold.reason);
      return ctx.state.hold.kind;
    }
    if (ctx.state.replied) {
      await deps.outbox.markHandled(email.id);
      const status = statusFromSend(ctx.state.replied, 'replied');
      deps.store.recordOutcome(ref, status);
      return status;
    }
    deps.store.recordOutcome(ref, 'escalated', 'El agente terminó sin responder ni retener el correo');
    return 'escalated';
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    deps.log(`Error procesando ${email.id}: ${message}`);
    return deps.store.recordError(ref, message, deps.maxAttempts);
  }
}

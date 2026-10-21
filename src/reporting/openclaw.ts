import type { EmailStatus } from '../store/store';
import type { InboundEmail, Mode } from '../types';

/** Tipo de respuesta que dio el agente, deducido de las herramientas que usó. */
export type ResponseCategory =
  | 'booking_created'
  | 'booking_cancelled'
  | 'payment_link'
  | 'booking_status'
  | 'quotation'
  | 'hotel_info'
  | 'data_request';

/** Lo que el ciclo sabe de cada correo atendido; el reporte lo traduce al formato del agente anterior. */
export interface CycleItem {
  email: InboundEmail;
  status: EmailStatus;
  reason: string;
  /** Cuerpo de la respuesta (o borrador) redactada, si hubo. */
  responseBody?: string;
  /** Categoría de la respuesta; solo si hubo respuesta. */
  category?: ResponseCategory;
}

type LoggedAction = { tool: string; result: string };

function succeeded(actions: LoggedAction[], tool: string, flag: 'success' | 'cancelled'): boolean {
  return actions.some((a) => {
    if (a.tool !== tool) return false;
    try {
      return (JSON.parse(a.result) as Record<string, unknown>)[flag] === true;
    } catch {
      return false;
    }
  });
}

/**
 * Qué tipo de respuesta dio el agente según lo que hizo antes de responder. Se prioriza la acción más "fuerte";
 * una respuesta sin ninguna consulta ni acción exitosa es una solicitud de datos al cliente.
 */
export function classifyResponse(actions: LoggedAction[]): ResponseCategory {
  if (succeeded(actions, 'create_booking', 'success')) return 'booking_created';
  if (succeeded(actions, 'cancel_booking', 'cancelled')) return 'booking_cancelled';
  if (succeeded(actions, 'generate_payment_link', 'success')) return 'payment_link';
  if (succeeded(actions, 'confirm_or_check_booking', 'success')) return 'booking_status';
  if (actions.some((a) => a.tool === 'check_availability')) return 'quotation';
  if (actions.some((a) => a.tool === 'get_hotel_info')) return 'hotel_info';
  return 'data_request';
}

export interface CycleReportInput {
  runAt: Date;
  completedAt: Date;
  mode: Mode;
  total: number;
  results: Record<string, number>;
  items: CycleItem[];
}

const SCHEMA = 'correos_reservas.email_review_run.v1';
const BODY_PREVIEW = 300;
const RESPONSE_PREVIEW = 300;
const RESPONSE_MAX = 3000;

const STATUS_MAP: Record<EmailStatus, string> = {
  replied: 'sent',
  drafted: 'drafted',
  dry_run: 'dry_run',
  forwarded: 'forwarded',
  escalated: 'manual_review',
  suppressed: 'manual_review',
  ignored: 'processed',
  error: 'failed',
};

const ACTION_MAP: Record<EmailStatus, string> = {
  replied: 'reply',
  drafted: 'reply',
  dry_run: 'reply',
  forwarded: 'forward',
  escalated: 'manual_review',
  suppressed: 'manual_review',
  ignored: 'skip',
  error: 'error',
};

function tally(values: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
}

function domainOf(from: string): string {
  const m = from.match(/@([^>\s]+)/);
  return m ? m[1].toLowerCase() : 'unknown';
}

export function buildReportData(input: CycleReportInput): Record<string, unknown> {
  const { items } = input;
  const count = (s: EmailStatus[]) => items.filter((i) => s.includes(i.status)).length;
  const sent = count(['replied']);
  const withResponse = items.filter((i) => i.responseBody).length;
  const manualReview = count(['escalated', 'suppressed']);
  const failed = count(['error']);
  const waiting = input.results.waiting ?? 0;

  return {
    schema: SCHEMA,
    run: {
      runAt: input.runAt.toISOString(),
      completedAt: input.completedAt.toISOString(),
      durationMs: input.completedAt.getTime() - input.runAt.getTime(),
      query: 'in:inbox (hilos con actividad reciente, última respuesta no nuestra)',
      mode: input.mode,
      dryRun: input.mode !== 'auto',
      allowFallbackSend: false,
      limit: null,
    },
    summary: {
      totalUnread: input.total,
      selected: items.length,
      sent,
      drafted: count(['drafted']),
      skipped: count(['ignored']) + waiting,
      waiting,
      manualReview,
      failed,
      counts: {
        totalItems: items.length,
        sent,
        manualReview,
        failed,
        warnings: 0,
        alreadyProcessed: input.results.skipped ?? 0,
        replyEligible: withResponse,
      },
    },
    metrics: {
      byStatus: tally(items.map((i) => STATUS_MAP[i.status])),
      byAction: tally(items.map((i) => ACTION_MAP[i.status])),
      byDecisionSource: tally(items.map(() => 'agent')),
      byCategory: tally(items.flatMap((i) => (i.category ? [i.category] : []))),
      byTemplate: tally(items.map((i) => (i.status === 'escalated' || i.status === 'suppressed' ? 'escalation.md' : 'unknown'))),
      byDomain: tally(items.map((i) => domainOf(i.email.from))),
      bySender: tally(items.map((i) => i.email.from)),
      totalWithResponse: withResponse,
      totalManualReview: manualReview,
      totalErrors: failed,
    },
    items: items.map((i) => ({
      id: i.email.id,
      threadId: i.email.threadId,
      messageIdHeader: i.email.rfcMessageId ?? null,
      from: i.email.from,
      date: i.email.receivedAt,
      subject: i.email.subject,
      bodyPreview: i.email.body.slice(0, BODY_PREVIEW),
      bodyLength: i.email.body.length,
      status: STATUS_MAP[i.status],
      agentStatus: i.status,
      action: ACTION_MAP[i.status],
      category: i.category ?? null,
      needsHuman: i.status === 'escalated' || i.status === 'suppressed' || i.status === 'error',
      decisionSource: 'agent',
      notes: i.reason ? [i.reason] : [],
      responsePreview: i.responseBody ? i.responseBody.slice(0, RESPONSE_PREVIEW) : null,
      responseBody: i.responseBody ? i.responseBody.slice(0, RESPONSE_MAX) : null,
      responseBodyLength: i.responseBody?.length ?? 0,
      sent: i.status === 'replied',
      error: i.status === 'error' ? i.reason : null,
    })),
  };
}

export interface ReporterConfig {
  apiKey?: string;
  baseUrl: string;
  agentName: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Envía el reporte de cada ciclo. Nunca lanza: un fallo del reporte no debe afectar al agente. */
export class OpenClawReporter {
  constructor(private readonly cfg: ReporterConfig, private readonly log: (msg: string) => void) {}

  get enabled(): boolean {
    return Boolean(this.cfg.apiKey);
  }

  async report(input: CycleReportInput): Promise<boolean> {
    if (!this.enabled) return false;
    try {
      const doFetch = this.cfg.fetchImpl ?? fetch;
      const res = await doFetch(this.cfg.baseUrl, {
        method: 'POST',
        headers: { 'x-openclaw-key': this.cfg.apiKey!, 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentName: this.cfg.agentName, data: buildReportData(input) }),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 15_000),
      });
      if (!res.ok) {
        this.log(`Reporte OpenClaw rechazado: HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (err) {
      this.log(`Reporte OpenClaw falló: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }
}

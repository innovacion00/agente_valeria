import { classifyResponse, type CycleItem } from '../reporting/openclaw';
import { processEmail, type PipelineDeps } from './process-email';

export interface CycleResult {
  total: number;
  results: Record<string, number>;
  /** Correos atendidos en este ciclo (sin los que esperan su turno ni los ya finalizados). */
  items: CycleItem[];
}

/** Cuerpo de la respuesta redactada para un correo, tomado del registro de acciones. */
function replyBodyOf(actions: { tool: string; args: string }[]): string | undefined {
  const reply = actions.filter((a) => a.tool === 'reply_to_email').at(-1);
  if (!reply) return undefined;
  try {
    const body = (JSON.parse(reply.args) as { body?: unknown }).body;
    return typeof body === 'string' ? body : undefined;
  } catch {
    return undefined;
  }
}

export async function runCycle(deps: PipelineDeps): Promise<CycleResult> {
  const emails = await deps.gateway.listPending();
  const results: Record<string, number> = {};
  const items: CycleItem[] = [];
  const minAgeMs = (deps.minEmailAgeMinutes ?? 0) * 60_000;
  for (const email of emails) {
    // Deja un margen para que una persona atienda primero; no se registra, así que se reintenta en el siguiente ciclo.
    const sentAt = Date.parse(email.receivedAt);
    if (minAgeMs > 0 && !Number.isNaN(sentAt) && sentAt > deps.now().getTime() - minAgeMs && !deps.store.isFinal(email.id)) {
      results.waiting = (results.waiting ?? 0) + 1;
      continue;
    }
    try {
      const status = await processEmail(deps, email);
      results[status] = (results[status] ?? 0) + 1;
      if (status !== 'skipped') {
        const actions = deps.store.actionsFor(email.id);
        const responseBody = replyBodyOf(actions);
        items.push({
          email,
          status,
          reason: deps.store.statusOf(email.id)?.reason ?? '',
          responseBody,
          category: responseBody === undefined ? undefined : classifyResponse(actions),
        });
      }
    } catch (err) {
      deps.log(`Fallo inesperado con ${email.id}: ${err instanceof Error ? err.message : String(err)}`);
      results.error = (results.error ?? 0) + 1;
      items.push({ email, status: 'error', reason: err instanceof Error ? err.message : String(err) });
    }
  }
  deps.log(`Ciclo: ${emails.length} pendientes -> ${JSON.stringify(results)}`);
  return { total: emails.length, results, items };
}

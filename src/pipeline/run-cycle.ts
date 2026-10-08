import { processEmail, type PipelineDeps } from './process-email';

export async function runCycle(deps: PipelineDeps): Promise<{ total: number; results: Record<string, number> }> {
  const emails = await deps.gateway.listPending();
  const results: Record<string, number> = {};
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
    } catch (err) {
      deps.log(`Fallo inesperado con ${email.id}: ${err instanceof Error ? err.message : String(err)}`);
      results.error = (results.error ?? 0) + 1;
    }
  }
  deps.log(`Ciclo: ${emails.length} pendientes -> ${JSON.stringify(results)}`);
  return { total: emails.length, results };
}

import { processEmail, type PipelineDeps } from './process-email';

export async function runCycle(deps: PipelineDeps): Promise<{ total: number; results: Record<string, number> }> {
  const emails = await deps.gateway.listPending();
  const results: Record<string, number> = {};
  for (const email of emails) {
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

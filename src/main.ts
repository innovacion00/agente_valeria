import 'dotenv/config';
import { readFileSync } from 'node:fs';
import OpenAI from 'openai';
import { OpenAiLlm } from './agent/openai-client';
import { GehBookingApi } from './api/geh-api';
import { loadPolicies } from './config/cancellation';
import { loadEnv } from './config/env';
import { createGmailClient, GmailGateway } from './gmail/gmail-gateway';
import { Outbox } from './outbox';
import { runCycle } from './pipeline/run-cycle';
import { OpenClawReporter } from './reporting/openclaw';
import { startPolling } from './scheduler';
import { Store } from './store/store';

const log = (msg: string) => console.log(`[${new Date().toISOString()}] ${msg}`);

const env = loadEnv();
const signature = readFileSync('config/signature.txt', 'utf8');
const policies = loadPolicies('config/cancellation-policies.json');

const gateway = new GmailGateway(
  createGmailClient({
    clientId: env.GMAIL_CLIENT_ID,
    clientSecret: env.GMAIL_CLIENT_SECRET,
    refreshToken: env.GMAIL_REFRESH_TOKEN,
  }),
  env.MAILBOX_ADDRESS,
  { lookbackDays: env.LOOKBACK_DAYS, maxThreads: env.MAX_THREADS_PER_CYCLE },
);

const deps = {
  store: new Store(env.DB_PATH, env.MODE),
  gateway,
  outbox: new Outbox(gateway, env.MODE, log),
  api: new GehBookingApi({
    baseUrl: env.GEH_API_BASE_URL,
    autocoreBaseUrl: env.AUTOCORE_BASE_URL,
    autocoreAccessKey: env.AUTOCORE_ACCESS_KEY,
    autocoreSecretKey: env.AUTOCORE_SECRET_KEY,
  }),
  llm: new OpenAiLlm(new OpenAI({ apiKey: env.OPENAI_API_KEY }), env.OPENAI_MODEL),
  policies,
  mode: env.MODE,
  signature,
  maxIterations: env.MAX_AGENT_ITERATIONS,
  maxAttempts: env.MAX_EMAIL_ATTEMPTS,
  legalForwardTo: env.LEGAL_FORWARD_TO,
  minEmailAgeMinutes: env.MIN_EMAIL_AGE_MINUTES,
  maxPreviousMessages: env.MAX_THREAD_PREVIOUS_MESSAGES,
  limits: { repliesPerHour: env.MAX_REPLIES_PER_HOUR, repliesPerThreadPerDay: env.MAX_REPLIES_PER_THREAD_PER_DAY },
  now: () => new Date(),
  log,
};

log(`Agente iniciado en modo ${env.MODE}, cada ${env.POLL_INTERVAL_SECONDS}s`);
const reporter = new OpenClawReporter(
  { apiKey: env.OPENCLAW_API_KEY, baseUrl: env.OPENCLAW_BASE_URL, agentName: env.OPENCLAW_AGENT_NAME },
  log,
);
log(`Reporte OpenClaw: ${reporter.enabled ? 'activo' : 'desactivado (sin OPENCLAW_API_KEY)'}`);

const polling = startPolling(
  async () => {
    const runAt = new Date();
    const cycle = await runCycle(deps);
    await reporter.report({ runAt, completedAt: new Date(), mode: env.MODE, ...cycle });
  },
  env.POLL_INTERVAL_SECONDS * 1000,
  log,
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    log(`${signal} recibido, deteniendo`);
    polling.stop();
    deps.store.close();
    process.exit(0);
  });
}

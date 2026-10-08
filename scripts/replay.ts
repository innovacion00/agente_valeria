// Pasa tus últimos N correos de la bandeja por el agente REAL (OpenAI + consultas de solo lectura).
// Garantías: Gmail solo se LEE (cualquier escritura lanza error), no se crean ni cancelan reservas, el link de pago es
// simulado, el modo es dry-run y el estado va en memoria. Cada correo ve el hilo SOLO hasta ese momento.
//   npm run replay            -> últimos 30 correos
//   npm run replay -- 50      -> últimos 50
//   npm run replay -- pending -> exactamente los hilos que el agente atendería ahora (misma lógica que producción)
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import OpenAI from 'openai';
import { OpenAiLlm } from '../src/agent/openai-client';
import type { BookingApi } from '../src/api/booking-api';
import { GehBookingApi } from '../src/api/geh-api';
import { loadEnv } from '../src/config/env';
import type { MailGateway } from '../src/gmail/gateway';
import { createGmailClient, GmailGateway } from '../src/gmail/gmail-gateway';
import { parseInbound } from '../src/gmail/parse';
import { Outbox } from '../src/outbox';
import { processEmail } from '../src/pipeline/process-email';
import { Store } from '../src/store/store';
import type { InboundEmail, ThreadMessage } from '../src/types';

const mode = process.argv[2] === 'pending' ? 'pending' : 'last';
const count = mode === 'last' ? Number(process.argv[2] ?? 30) : 0;
const env = loadEnv();
const gmail = createGmailClient({
  clientId: env.GMAIL_CLIENT_ID,
  clientSecret: env.GMAIL_CLIENT_SECRET,
  refreshToken: env.GMAIL_REFRESH_TOKEN,
});
const reader = new GmailGateway(gmail, env.MAILBOX_ADDRESS, { lookbackDays: env.LOOKBACK_DAYS, maxThreads: env.MAX_THREADS_PER_CYCLE });

/** Gateway de solo lectura: el hilo se corta en el correo evaluado. Toda escritura está prohibida. */
class ReplayGateway implements MailGateway {
  currentId = '';
  private blocked(): never {
    throw new Error('replay: escritura en Gmail bloqueada');
  }
  listPending = async (): Promise<InboundEmail[]> => [];
  async getThread(threadId: string): Promise<ThreadMessage[]> {
    const all = await reader.getThread(threadId);
    const idx = all.findIndex((m) => m.id === this.currentId);
    return idx === -1 ? all : all.slice(0, idx + 1);
  }
  reply = async () => this.blocked();
  createReplyDraft = async () => this.blocked();
  forward = async () => this.blocked();
  createForwardDraft = async () => this.blocked();
  markRead = async () => this.blocked();
}

const real = new GehBookingApi({
  baseUrl: env.GEH_API_BASE_URL,
  autocoreBaseUrl: env.AUTOCORE_BASE_URL,
  autocoreAccessKey: 'no-usado',
  autocoreSecretKey: 'no-usado',
});
const api: BookingApi = {
  checkAvailability: (q) => real.checkAvailability(q),
  getBooking: (q) => real.getBooking(q),
  createBooking: async () => {
    throw new Error('replay: crear reservas está bloqueado');
  },
  createPaymentLink: async () => ({ url: 'https://pago.simulado/replay', code: 'SIMULADO' }),
  cancelBooking: async () => {
    throw new Error('replay: cancelar está bloqueado');
  },
};

const gateway = new ReplayGateway();
const store = new Store(':memory:', 'dry-run');
let lastReply = '';
const outbox = new Outbox(gateway, 'dry-run', (msg) => {
  const marker = ':\n';
  lastReply = msg.includes(marker) ? msg.slice(msg.indexOf(marker) + marker.length) : msg;
});
const deps = {
  store,
  gateway,
  outbox,
  api,
  llm: new OpenAiLlm(new OpenAI({ apiKey: env.OPENAI_API_KEY }), env.OPENAI_MODEL),
  policies: {},
  mode: 'dry-run' as const,
  signature: 'Atentamente,\n\nValeria Romi\nAsistente comercial de GEH Suites',
  maxIterations: env.MAX_AGENT_ITERATIONS,
  maxAttempts: 1,
  legalForwardTo: env.LEGAL_FORWARD_TO,
  now: () => new Date(),
  log: () => {},
};

const emails: InboundEmail[] = [];
if (mode === 'pending') {
  emails.push(...(await reader.listPending()));
  console.log(`Modo pending: hilos con actividad en los últimos ${env.LOOKBACK_DAYS} días cuyo último mensaje no es nuestro.`);
} else {
  const list = await gmail.users.messages.list({ userId: 'me', q: 'in:anywhere -in:sent -in:drafts -in:trash -in:spam', maxResults: count });
  for (const ref of list.data.messages ?? []) {
    const full = await gmail.users.messages.get({ userId: 'me', id: ref.id!, format: 'full' });
    const email = parseInbound(full.data);
    if (!email.from.toLowerCase().includes(env.MAILBOX_ADDRESS.toLowerCase())) emails.push(email);
  }
}
console.log(`Correos a evaluar: ${emails.length}\n`);

interface Row {
  n: number;
  from: string;
  subject: string;
  status: string;
  reason: string;
  tools: string;
  humanReplied: boolean;
  reply: string;
}
const rows: Row[] = [];

for (const [i, email] of emails.entries()) {
  gateway.currentId = email.id;
  lastReply = '';
  const full = await reader.getThread(email.threadId);
  const idx = full.findIndex((m) => m.id === email.id);
  const humanReplied = idx !== -1 && full.slice(idx + 1).some((m) => m.fromUs);
  const status = await processEmail(deps, email);
  const saved = store.statusOf(email.id);
  const row: Row = {
    n: i + 1,
    from: email.from.replace(/\s+/g, ' ').slice(0, 40),
    subject: email.subject.replace(/\s+/g, ' ').slice(0, 55),
    status,
    reason: (saved?.reason ?? '').replace(/\s+/g, ' ').slice(0, 110),
    tools: store.actionsFor(email.id).map((a) => a.tool).join('>'),
    humanReplied,
    reply: lastReply,
  };
  rows.push(row);
  console.log(
    `${String(row.n).padStart(2)}. ${row.status.padEnd(10)} | humano: ${humanReplied ? 'sí' : 'no'} | ${row.from.padEnd(40)} | ${row.subject}`,
  );
  if (row.reason) console.log(`      motivo: ${row.reason}`);
}

const byStatus = rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {});
console.log(`\nResumen: ${JSON.stringify(byStatus)}`);

mkdirSync('data', { recursive: true });
const report = rows
  .map(
    (r) =>
      `## ${r.n}. ${r.subject}\n- De: ${r.from}\n- Decisión del agente: **${r.status}** ${r.reason ? `(${r.reason})` : ''}\n- Herramientas: ${r.tools || '(ninguna)'}\n- ¿Un humano ya respondió?: ${r.humanReplied ? 'sí' : 'no'}\n${r.reply ? `\n### Respuesta que habría enviado\n\n${r.reply}\n` : ''}`,
  )
  .join('\n');
writeFileSync('data/replay-report.md', `# Repetición sobre la bandeja\n\nResumen: ${JSON.stringify(byStatus)}\n\n${report}`);
console.log('\nInforme completo: data/replay-report.md');
console.log('FIN');

// Simula un hilo de dos pasos con el agente REAL (OpenAI + API de disponibilidad, solo lectura),
// en dry-run y con un buzón falso: no toca Gmail.
//   Paso 1: solicitud a la que le falta la ciudad -> el agente debe pedir lo que falta.
//   Paso 2: el cliente responde solo con la ciudad -> el agente debe procesar la solicitud original.
import 'dotenv/config';
import OpenAI from 'openai';
import { OpenAiLlm } from '../src/agent/openai-client';
import { GehBookingApi } from '../src/api/geh-api';
import { loadEnv } from '../src/config/env';
import { Outbox } from '../src/outbox';
import { processEmail } from '../src/pipeline/process-email';
import { Store } from '../src/store/store';
import type { InboundEmail, ThreadMessage } from '../src/types';
import { FakeGateway } from '../tests/helpers/fakes';

const env = loadEnv();
const gateway = new FakeGateway();
let lastReply = '';
const log = (msg: string) => {
  const marker = ':\n';
  lastReply = msg.includes(marker) ? msg.slice(msg.indexOf(marker) + marker.length) : msg;
};

const deps = {
  store: new Store(':memory:', 'dry-run'),
  gateway,
  outbox: new Outbox(gateway, 'dry-run', log),
  api: new GehBookingApi({
    baseUrl: env.GEH_API_BASE_URL,
    autocoreBaseUrl: env.AUTOCORE_BASE_URL,
    autocoreAccessKey: 'no-usado',
    autocoreSecretKey: 'no-usado',
  }),
  llm: new OpenAiLlm(new OpenAI({ apiKey: env.OPENAI_API_KEY }), env.OPENAI_MODEL),
  policies: {},
  mode: 'dry-run' as const,
  signature: 'Atentamente,\n\nValeria Romi\nAsistente comercial de GEH Suites',
  maxIterations: env.MAX_AGENT_ITERATIONS,
  maxAttempts: 1,
  legalForwardTo: env.LEGAL_FORWARD_TO,
  now: () => new Date(),
  log: console.log,
};

const checkIn = new Date(Date.now() + 45 * 86_400_000);
const out = new Date(checkIn.getTime() + 3 * 86_400_000);
const fmt = (d: Date) => d.toISOString().slice(0, 10);

const customer = 'Cliente Prueba <cliente.prueba@example.com>';
const original: InboundEmail = {
  id: 'sim-1',
  threadId: 'sim-thread',
  from: customer,
  subject: 'Solicitud de cotización',
  body:
    `Cordial saludo. Solicito una reserva para 4 adultos del ${fmt(checkIn)} al ${fmt(out)}, ` +
    'en 2 habitaciones dobles. A nombre de Juan Prueba, correo cliente.prueba@example.com, celular 3000000000. Gracias.',
  receivedAt: new Date().toISOString(),
};
const asMessage = (e: InboundEmail): ThreadMessage => ({ id: e.id, from: e.from, date: e.receivedAt, body: e.body, fromUs: false });

console.log('=== PASO 1: solicitud sin ciudad ni hotel ===');
console.log(original.body, '\n');
gateway.threads[original.threadId] = [asMessage(original)];
const status1 = await processEmail(deps, original);
console.log(`--- decisión: ${status1}\n--- respuesta que enviaría:\n${lastReply}\n`);
const question = lastReply;

const reply: InboundEmail = {
  id: 'sim-2',
  threadId: original.threadId,
  from: customer,
  subject: 'Re: Solicitud de cotización',
  body: 'En Cartagena, por favor.',
  receivedAt: new Date().toISOString(),
};
console.log('=== PASO 2: el cliente responde solo con la ciudad ===');
console.log(reply.body, '\n');
gateway.threads[original.threadId] = [
  asMessage(original),
  { id: 'sim-q', from: 'Reservas GEH <reservas@gehsuites.com>', date: new Date().toISOString(), body: question, fromUs: true },
  asMessage(reply),
];
const status2 = await processEmail(deps, reply);
console.log(`--- decisión: ${status2}\n--- respuesta que enviaría:\n${lastReply}`);

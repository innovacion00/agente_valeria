// Simula hilos con el agente REAL (OpenAI + API de disponibilidad, solo lectura), en dry-run y con un
// buzón falso: no toca Gmail y no crea ni cancela nada en el sistema.
//   npm run simulate                 -> escenario "missing-info" (falta la ciudad)
//   npm run simulate -- booking      -> escenario "booking" (cotización y luego elección del hotel)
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
const store = new Store(':memory:', 'dry-run');
let lastReply = '';
const log = (msg: string) => {
  const marker = ':\n';
  lastReply = msg.includes(marker) ? msg.slice(msg.indexOf(marker) + marker.length) : msg;
};

const deps = {
  store,
  gateway,
  outbox: new Outbox(gateway, 'dry-run', log),
  api: new GehBookingApi({
    baseUrl: env.GEH_API_BASE_URL,
    autocoreBaseUrl: env.AUTOCORE_BASE_URL,
    autocoreAccessKey: 'no-usado',
    autocoreSecretKey: 'no-usado',
  }),
  llm: (() => {
    const inner = new OpenAiLlm(new OpenAI({ apiKey: env.OPENAI_API_KEY }), env.OPENAI_MODEL);
    if (process.env.SIM_VERBOSE !== '1') return inner;
    // Modo diagnóstico: muestra lo que responde el modelo en cada vuelta.
    return {
      async complete(messages: Parameters<typeof inner.complete>[0], tools: Parameters<typeof inner.complete>[1]) {
        const reply = await inner.complete(messages, tools);
        const calls = (reply.tool_calls ?? []).map((c) => `${c.function.name}(${c.function.arguments.slice(0, 80)})`).join(', ');
        console.log(`    [modelo] texto=${JSON.stringify((reply.content ?? '').slice(0, 200))} llamadas=[${calls}]`);
        return reply;
      },
    };
  })(),
  policies: {},
  mode: 'dry-run' as const,
  signature: 'Atentamente,\n\nValeria Romi\nAsistente comercial de GEH Suites',
  maxIterations: env.MAX_AGENT_ITERATIONS,
  maxAttempts: 1,
  legalForwardTo: env.LEGAL_FORWARD_TO,
  now: () => new Date(),
  log: console.log,
};

const day = 86_400_000;
const fmt = (d: Date) => d.toISOString().slice(0, 10);
const checkIn = new Date(Date.now() + 45 * day);
const checkOut = new Date(checkIn.getTime() + 3 * day);

const customer = 'Cliente Prueba <cliente.prueba@example.com>';
const threadId = 'sim-thread';
const history: ThreadMessage[] = [];
let counter = 0;

/** El cliente escribe un correo en el hilo y el agente lo procesa. Devuelve lo que habría respondido. */
async function customerWrites(subject: string, body: string): Promise<string> {
  const email: InboundEmail = {
    id: `sim-${++counter}`,
    threadId,
    from: customer,
    subject,
    body,
    receivedAt: new Date().toISOString(),
  };
  history.push({ id: email.id, from: email.from, date: email.receivedAt, body, fromUs: false });
  gateway.threads[threadId] = [...history];
  console.log(`\n=== CLIENTE (${email.id}) ===\n${body}\n`);
  lastReply = '';
  const status = await processEmail(deps, email);
  const actions = store.actionsFor(email.id);
  console.log(`--- decisión: ${status}`);
  console.log(`--- herramientas: ${actions.map((a) => a.tool).join(' -> ') || '(ninguna)'}`);
  const detailed = ['create_booking', 'cancel_booking', 'generate_payment_link'];
  const verbose = process.env.SIM_VERBOSE === '1';
  for (const a of actions.filter((x) => verbose || detailed.includes(x.tool))) {
    console.log(`    ${a.tool} args=${a.args.slice(0, 350)}\n    resultado=${a.result.slice(0, 350)}`);
  }
  console.log(`--- respuesta que enviaría:\n${lastReply}`);
  if (lastReply) {
    history.push({ id: `${email.id}-reply`, from: 'Reservas GEH <reservas@gehsuites.com>', date: new Date().toISOString(), body: lastReply, fromUs: true });
  }
  return lastReply;
}

const scenario = process.argv[2] ?? 'missing-info';

if (scenario === 'missing-info') {
  await customerWrites(
    'Solicitud de cotización',
    `Cordial saludo. Solicito una reserva para 4 adultos del ${fmt(checkIn)} al ${fmt(checkOut)}, en 2 habitaciones dobles. ` +
      'A nombre de Juan Prueba, correo cliente.prueba@example.com, celular 3000000000. Gracias.',
  );
  await customerWrites('Re: Solicitud de cotización', 'En Cartagena, por favor.');
} else if (scenario === 'booking') {
  await customerWrites(
    'Cotización Cartagena',
    `Buen día. Necesito una cotización en Cartagena del ${fmt(checkIn)} al ${fmt(checkOut)} para 2 adultos, 1 habitación doble.`,
  );
  await customerWrites(
    'Re: Cotización Cartagena',
    'Gracias. Quiero reservar en Marina Suites, habitación doble standard, solo desayuno. ' +
      'Los datos del huésped son: Juan Prueba, correo cliente.prueba@example.com, celular 3000000000.',
  );
} else if (scenario === 'confirm') {
  // npm run simulate -- confirm <localizador> "<nombre del titular>"
  const locator = process.argv[3];
  const holder = process.argv[4];
  if (!locator || !holder) throw new Error('Uso: npm run simulate -- confirm <localizador> "<nombre del titular>"');
  await customerWrites(
    'Confirmación de reserva',
    `Buen día. Quisiera confirmar mi reserva con localizador ${locator} a nombre de ${holder}. Gracias.`,
  );
} else if (scenario === 'ask') {
  // npm run simulate -- ask "<asunto>" "<cuerpo del correo del cliente>"
  const subject = process.argv[3];
  const body = process.argv[4];
  if (!subject || !body) throw new Error('Uso: npm run simulate -- ask "<asunto>" "<cuerpo>"');
  await customerWrites(subject, body);
} else {
  throw new Error(`Escenario desconocido: ${scenario}`);
}

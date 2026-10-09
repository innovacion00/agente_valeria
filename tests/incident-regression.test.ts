// Regresiones de los dos incidentes reales del primer día en modo auto (8 de octubre).
//  1) Hilo de Migfra Tour: el cliente envió el soporte de un pago ya hecho y el agente le mandó un link de pago.
//  2) Hilo de Alvaro: una persona del equipo ya atendía el hilo y el agente se le adelantó con otra instrucción.
import { describe, it, expect } from 'vitest';
import { processEmail, signatureMarker, type PipelineDeps } from '../src/pipeline/process-email';
import { runCycle } from '../src/pipeline/run-cycle';
import { classify } from '../src/filters/prefilter';
import { customerRequestsPaymentLink } from '../src/tools/guards';
import { paymentLinkTool } from '../src/tools/read-tools';
import { buildSystemPrompt } from '../src/agent/prompt';
import { Store } from '../src/store/store';
import { Outbox } from '../src/outbox';
import { FakeBookingApi, FakeGateway, FakeLlm, POLICIES, done, makeCtx, makeEmail, makeReservation, toolCall } from './helpers/fakes';
import type { Mode, ThreadMessage } from '../src/types';

const SIGNATURE = 'Atentamente,\n\nValeria Romi\nAsistente comercial de GEH Suites';

function setup(mode: Mode = 'auto', script = [toolCall('reply_to_email', { body: 'Estimado cliente, con gusto le ayudamos.' }), done]) {
  const gateway = new FakeGateway();
  const store = new Store(':memory:', mode);
  const llm = new FakeLlm(script);
  const deps: PipelineDeps = {
    store, gateway, llm, api: new FakeBookingApi(),
    outbox: new Outbox(gateway, mode, () => {}),
    policies: POLICIES, mode, signature: SIGNATURE,
    maxIterations: 6, maxAttempts: 2, legalForwardTo: 'legal@example.com',
    now: () => new Date('2026-10-08T21:00:00Z'), log: () => {},
  };
  return { deps, gateway, store, llm };
}

const customer = (id: string, body: string): ThreadMessage => ({ id, from: 'Cliente <c@x.com>', date: 'd', body, fromUs: false });
const human = (id: string, body: string): ThreadMessage => ({
  id, from: 'Reservas GEH Suites <reservas@gehsuites.com>', date: 'd', fromUs: true,
  body: `${body}\n\nCordialmente,\nEimy Jimenez\nEjecutiva de Experiencia al Cliente`,
});
const agent = (id: string, body: string): ThreadMessage => ({
  id, from: 'reservas@gehsuites.com', date: 'd', fromUs: true, body: `${body}\n\n${SIGNATURE}`,
});

describe('incidente 2: hilo atendido por una persona', () => {
  it('signatureMarker is the last non-empty line of the agent signature', () => {
    expect(signatureMarker(SIGNATURE)).toBe('Asistente comercial de GEH Suites');
    expect(signatureMarker('')).toBe('');
  });

  it('does not step on a thread where a person from the team already wrote (Alvaro case)', async () => {
    const { deps, gateway, llm, store } = setup();
    gateway.threads['t1'] = [
      customer('a', 'Solicito cotización para una boda el 12 de diciembre en Santa Marta'),
      human('b', 'Por favor, confírmenos si requiere alojamiento o solo la cotización del evento.'),
      customer('m1', 'Solamente la cotización para el evento, por favor'),
    ];
    const status = await processEmail(deps, makeEmail({ id: 'm1', body: 'Solamente la cotización para el evento, por favor' }));
    expect(status).toBe('escalated');
    expect(llm.seen).toHaveLength(0);
    expect(gateway.called('reply')).toBe(false);
    expect(store.statusOf('m1')?.reason).toMatch(/atendida por una persona/);
  });

  it('still handles threads where the only messages from us were written by the agent', async () => {
    const { deps, gateway } = setup();
    gateway.threads['t1'] = [
      customer('a', 'Quiero una reserva del 3 al 5 de enero'),
      agent('b', 'Estimado cliente, indíquenos la ciudad.'),
      customer('m1', 'En Bogotá, por favor'),
    ];
    expect(await processEmail(deps, makeEmail({ id: 'm1', body: 'En Bogotá, por favor' }))).toBe('replied');
    expect(gateway.called('reply')).toBe(true);
  });

  it('a person joining a thread the agent started takes it over from then on', async () => {
    const { deps, gateway, llm } = setup();
    gateway.threads['t1'] = [
      customer('a', 'Cotización por favor'),
      agent('b', 'Estimado cliente, indíquenos la ciudad.'),
      human('c', 'Hola, le ayudo yo con su solicitud.'),
      customer('m1', 'Cartagena'),
    ];
    expect(await processEmail(deps, makeEmail({ id: 'm1', body: 'Cartagena' }))).toBe('escalated');
    expect(llm.seen).toHaveLength(0);
  });
});

describe('incidente 1: soporte de un pago ya realizado (Migfra Tour)', () => {
  const MIGFRA = 'Buenas tardes, adjunto el pago del excedente de la reserva de la señora Yineth Carolina Silva, hotel Avexi Suites.';

  it('the prefilter escalates payment proofs and surplus payments by rule, without the model', () => {
    expect(classify(makeEmail({ subject: 'Re: pago hospedaje yineth silva', body: MIGFRA })).kind).toBe('escalate');
    expect(classify(makeEmail({ body: 'Buen día, adjunto abono de la reserva CBCD90874C' })).kind).toBe('escalate');
    expect(classify(makeEmail({ body: 'Ya realicé el pago por transferencia, quedo atento' })).kind).toBe('escalate');
  });

  it('customerRequestsPaymentLink only accepts real requests for a link or a way to pay', () => {
    expect(customerRequestsPaymentLink('Envíenme el link de pago por favor')).toBe(true);
    expect(customerRequestsPaymentLink('¿Cómo puedo pagar mi reserva?')).toBe(true);
    expect(customerRequestsPaymentLink('Necesito el enlace para pagar')).toBe(true);
    expect(customerRequestsPaymentLink('Adjunto soporte del pago realizado')).toBe(false);
    expect(customerRequestsPaymentLink('Mañana le realizo el pago del excedente, gracias')).toBe(false);
  });

  it('even if the model tries, generate_payment_link refuses when the email is not asking for a link', async () => {
    // El monto aparece en un mensaje NUESTRO del hilo ($400.002) y el correo es un soporte de pago, no una petición.
    const ctx = makeCtx({
      email: makeEmail({ body: MIGFRA }),
      thread: [
        { id: 'x', from: 'reservas@gehsuites.com', date: 'd', fromUs: true, body: 'Agradecemos gestionar el saldo pendiente de $400.002' },
      ],
    });
    ctx.api.booking = { found: true, hotel: 'AVEXI', reservations: [makeReservation()] };
    const r = (await paymentLinkTool.execute(JSON.stringify({ locator: 'CBCD90874C', guestName: 'Silva', amount: 400002 }), ctx)) as { success: boolean };
    expect(r.success).toBe(false);
    expect(ctx.api.calls).not.toContain('createPaymentLink');
    expect(ctx.state.hold?.kind).toBe('escalated');
  });

  it('an amount written only by our team is not enough, even when the customer does ask for a link', async () => {
    const ctx = makeCtx({
      email: makeEmail({ body: 'Envíenme el link de pago, por favor' }),
      thread: [{ id: 'x', from: 'reservas@gehsuites.com', date: 'd', fromUs: true, body: 'El saldo pendiente es de $400.002' }],
    });
    ctx.api.booking = { found: true, hotel: 'AVEXI', reservations: [makeReservation()] };
    const r = (await paymentLinkTool.execute(JSON.stringify({ locator: 'CBCD90874C', guestName: 'Silva', amount: 400002 }), ctx)) as { success: boolean; error?: string };
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/no aparece|monto/i);
    expect(ctx.api.calls).not.toContain('createPaymentLink');
  });

  it('a genuine request with the amount written by the customer still works', async () => {
    const ctx = makeCtx({ email: makeEmail({ body: 'Envíenme el link de pago por $400.002, gracias' }) });
    ctx.api.booking = { found: true, hotel: 'AVEXI', reservations: [makeReservation()] };
    const r = (await paymentLinkTool.execute(JSON.stringify({ locator: 'CBCD90874C', guestName: 'Silva', amount: 400002 }), ctx)) as { success: boolean };
    expect(r.success).toBe(true);
  });
});

describe('espera mínima antes de responder (margen para que una persona atienda primero)', () => {
  const nowIso = '2026-10-08T21:00:00Z';
  const at = (minutesAgo: number) => new Date(Date.parse(nowIso) - minutesAgo * 60_000).toUTCString();

  it('leaves young emails waiting without recording them, and processes the older ones', async () => {
    const { deps, gateway, store } = setup('auto');
    deps.minEmailAgeMinutes = 10;
    gateway.pending = [
      makeEmail({ id: 'joven', from: 'x@booking.com', receivedAt: at(3) }),
      makeEmail({ id: 'maduro', from: 'y@booking.com', receivedAt: at(15) }),
    ];
    const summary = await runCycle(deps);
    expect(summary.results).toMatchObject({ waiting: 1, ignored: 1 });
    expect(store.statusOf('joven')).toBeUndefined(); // no se registra: se reintenta en el siguiente ciclo
    expect(store.statusOf('maduro')?.status).toBe('ignored');
  });

  it('processes everything when no minimum age is configured', async () => {
    const { deps, gateway } = setup('auto');
    gateway.pending = [makeEmail({ id: 'joven', from: 'x@booking.com', receivedAt: at(1) })];
    const summary = await runCycle(deps);
    expect(summary.results.waiting).toBeUndefined();
    expect(summary.results.ignored).toBe(1);
  });

  it('processes emails with an unparseable date instead of waiting forever', async () => {
    const { deps, gateway } = setup('auto');
    deps.minEmailAgeMinutes = 10;
    gateway.pending = [makeEmail({ id: 'raro', from: 'x@booking.com', receivedAt: 'fecha rara' })];
    expect((await runCycle(deps)).results.ignored).toBe(1);
  });
});

describe('incidente 3: activación de reserva (En Modo Vacaciones SAS)', () => {
  it('escalates the real email by rule, without calling the model', () => {
    const d = classify(
      makeEmail({
        from: 'EN MODO VACACIONES SAS <enmodovacacionesas@gmail.com>',
        subject: 'activacion de reserva CB39449891',
        body: 'Cordial saludo Señores GEH\nSolicito de tu amable colaboracion con la activación de la siguiente reserva para pago inmediato, quedo atenta a tus comentarios\nCB39449891',
      }),
    );
    expect(d.kind).toBe('escalate');
    expect(d).toMatchObject({ reason: expect.stringContaining('Activación de reserva') });
  });

  it('escalates the usual ways of asking to activate or reactivate a booking', () => {
    for (const body of [
      'Por favor activen la reserva CB12345678 para pago inmediato',
      'Necesito activar mi reserva',
      'Solicito la reactivación de la reserva',
      'Quedo atento a la activación',
    ]) {
      expect(classify(makeEmail({ body })).kind, body).toBe('escalate');
    }
  });

  it('never creates a draft or sends a reply for it', async () => {
    const { deps, gateway, llm } = setup('draft');
    const status = await processEmail(deps, makeEmail({ subject: 'activacion de reserva CB39449891', body: 'Solicito la activación de la reserva CB39449891 para pago inmediato' }));
    expect(status).toBe('escalated');
    expect(llm.seen).toHaveLength(0);
    expect(gateway.called('createReplyDraft')).toBe(false);
    expect(gateway.called('reply')).toBe(false);
  });

  it('does not affect ordinary quote or payment-link requests', () => {
    expect(classify(makeEmail({ body: 'Envíenme el link de pago de la reserva CB12345678 por $500.000' })).kind).toBe('process');
    expect(classify(makeEmail({ body: 'Cotización en Cartagena para 2 adultos del 10 al 12 de diciembre' })).kind).toBe('process');
  });
});

describe('falso positivo: "liquidación" al despedirse (Olamtravel)', () => {
  const OLAM = `Solicito amablemente reservar 3 habitaciones dobles y una habitación triple con desayuno incluido en el hotel Avexi Suites para las fechas del 24 al 27 de marzo del 2027.\n\nDe antemano muchas gracias, quedo atento a su confirmación y a la liquidación correspondiente.`;

  it('a booking request that only mentions "liquidación" in its closing goes to the agent', () => {
    expect(classify(makeEmail({ subject: 'Reserva de habitaciones hotel Avexi Suites del 24 al 27 de marzo del 2027', body: OLAM })).kind).toBe('process');
  });

  it('real reconciliation requests are still escalated', () => {
    expect(classify(makeEmail({ body: 'Solicito verificar la liquidación de este cliente por favor' })).kind).toBe('escalate');
    expect(classify(makeEmail({ body: 'Necesitamos la liquidación de comisiones del mes' })).kind).toBe('escalate');
    expect(classify(makeEmail({ subject: 'Conciliación de pagos octubre', body: 'Adjunto detalle' })).kind).toBe('escalate');
  });
});

describe('incidentes 4 y 5: borradores innecesarios (Xpress Tours y Restel)', () => {
  it('escalates passenger names sent for an existing booking code (Xpress Tours)', () => {
    const d = classify(
      makeEmail({
        from: 'Xpress Tours <xpresstours.cucuta@gmail.com>',
        subject: 'cordial saludo datos de los pasajeros',
        body: 'La pesente es para adjuntar los nombres de los pasajeros de la reserva.\nCod. Reserva: CBBA35A483',
      }),
    );
    expect(d.kind).toBe('escalate');
    expect(d).toMatchObject({ reason: expect.stringContaining('Datos de pasajeros') });
  });

  it('does NOT escalate a NEW booking request that includes a passenger list (Olamtravel, no booking code)', () => {
    const olam = 'Solicito reservar 3 habitaciones dobles y una triple en Avexi Suites del 24 al 27 de marzo. Adjunto datos de los pasajeros: DIANA CASTANEDA - C.C 1077446121';
    expect(classify(makeEmail({ body: olam })).kind).toBe('process');
  });

  it('escalates a bedbank asking whether guests really stayed (Restel overbooking)', () => {
    const d = classify(
      makeEmail({
        from: 'booking@restel.global',
        subject: '[#106771655#] 55460212  // Ricardo Gammal',
        body: 'Necesitamos comprobar con ustedes si los clientes se alojaron en el hotel durante las fechas reservadas. Nos llegó la información de que el hotel estaba en overbooking.',
      }),
    );
    expect(d.kind).toBe('escalate');
    expect(d).toMatchObject({ reason: expect.stringContaining('overbooking') });
  });

  it('the prompt tells the model not to ask for code and name unless a booking is being confirmed, paid or cancelled', () => {
    expect(buildSystemPrompt('2026-10-09')).toContain('NO pidas el código de reserva ni el nombre del titular salvo que el cliente pida');
  });
});

describe('incidente 6: disponibilidad por fecha para una aerolínea (API Global Solutions / Avianca)', () => {
  const API_GLOBAL = `Estimados, buenos días!\nPor favor, su ayuda informando la disponibilidad de habitaciones para las fechas a continuación.\nNecesitamos compartir esta información con la aerolínea para validar la necesidad de generar una protección operacional.\nFECHAS 09/10 10/10 11/10\nCANTIDAD DE HABITACIONES DISPONIBLES\nEsta solicitud se tomara semanal.`;

  it('escalates the real email by rule, without calling the model', () => {
    const d = classify(makeEmail({ from: 'Reservation Center <Reservation.Center@apiglobalsolutions.com>', subject: 'API - AVIANCA - BOG - DISPONIBILIDAD HOTELERA', body: API_GLOBAL }));
    expect(d.kind).toBe('escalate');
    expect(d).toMatchObject({ reason: expect.stringContaining('aerolíneas') });
  });

  it('does not touch an ordinary availability question from a customer', () => {
    expect(classify(makeEmail({ body: '¿Tienen disponibilidad en Bogotá del 3 al 5 de enero para 2 adultos?' })).kind).toBe('process');
  });

  it('the prompt sends inventory-by-date and airline requests to a person', () => {
    expect(buildSystemPrompt('2026-10-09')).toContain('Las solicitudes de inventario por fecha');
  });
});

describe('incidente 6 (límite): un huésped que menciona su aerolínea no se escala', () => {
  it('a normal booking request that mentions the arrival flight goes to the agent', () => {
    expect(classify(makeEmail({ body: 'Quiero cotizar 2 noches en Cartagena para 2 adultos. Llegamos en un vuelo de la aerolínea Avianca a las 3 pm.' })).kind).toBe('process');
  });
});

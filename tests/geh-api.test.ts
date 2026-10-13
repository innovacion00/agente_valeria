import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { HOTEL_IDS } from '../src/knowledge/hotels';
import {
  ApiError, GehBookingApi, addDays, mapCityAvailability, mapPmsReservation, planFromRate,
} from '../src/api/geh-api';

const sample = (name: string) => JSON.parse(readFileSync(`api-spec/samples/${name}.json`, 'utf8'));

type Handler = (url: string, init: RequestInit) => { status?: number; body: unknown };
function api(handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const r = handler(String(url), init ?? {});
    const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return new Response(text, { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  const client = new GehBookingApi({
    baseUrl: 'https://geh.test',
    autocoreBaseUrl: 'https://autocore.test',
    autocoreAccessKey: 'AK',
    autocoreSecretKey: 'SK',
    fetchFn,
  });
  return { client, calls };
}

describe('planFromRate', () => {
  it('maps the rate suffix to a plan', () => {
    expect(planFromRate('Standard Double[Booking connect Neto]')).toBe('SOLO_DESAYUNO');
    expect(planFromRate('Standard Double[Booking Connect Neto PA]')).toBe('PENSION_COMPLETA');
    expect(planFromRate('Standard Double[Booking Connect Neto PAM]')).toBe('MEDIA_PENSION');
    expect(planFromRate('')).toBe('SOLO_DESAYUNO');
  });
});

describe('mapCityAvailability (real samples)', () => {
  const cartagena = sample('city-cartagena');

  it('drops hotels outside the agent catalog (Patio Corao, El Marqués, Bocagrande)', () => {
    const hotels = new Set(mapCityAvailability(cartagena).map((o) => o.hotel));
    expect([...hotels].sort()).toEqual(['AIXO', 'AVEXI', 'AZUAN', 'BOQUILLA', 'MARINA']);
  });

  it('exposes the three plans for a multi-plan hotel', () => {
    const plans = new Set(mapCityAvailability(cartagena, { hotel: 'AIXO' }).map((o) => o.plan));
    expect([...plans].sort()).toEqual(['MEDIA_PENSION', 'PENSION_COMPLETA', 'SOLO_DESAYUNO']);
  });

  it('filters by plan', () => {
    const opts = mapCityAvailability(sample('city-bogota'), { plan: 'MEDIA_PENSION' });
    expect(opts.length).toBeGreaterThan(0);
    expect(opts.every((o) => o.plan === 'MEDIA_PENSION' && o.hotel === 'WINDSOR')).toBe(true);
  });

  it('maps prices and ids from the rate', () => {
    const o = mapCityAvailability(cartagena, { hotel: 'AZUAN' })[0];
    expect(o.roomId).toMatch(/^\d+$/);
    expect(o.rateId).toMatch(/^\d+$/);
    expect(o.priceFinal).toBeGreaterThan(o.priceBeforeTax);
    expect(o.roomIndex).toBe(0);
  });

  it('maps Santa Marta hotels', () => {
    const hotels = new Set(mapCityAvailability(sample('city-santa-marta')).map((o) => o.hotel));
    expect([...hotels].sort()).toEqual(['AXIS', 'PLAYA_SALGUERO', 'SANSIRAKA']);
  });
});

describe('GehBookingApi.checkAvailability', () => {
  it('posts the city layout and maps the answer', async () => {
    const { client, calls } = api(() => ({ body: sample('city-cartagena') }));
    const r = await client.checkAvailability({
      city: 'CARTAGENA', checkIn: '2026-12-01', nights: 2, rooms: [{ adults: 2, childrenAges: [7] }],
    });
    expect(calls[0].url).toBe('https://geh.test/api/availability/city');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      checkin: '2026-12-01', nights: 2, city: 'CARTAGENA', layout: [{ adults: '2', children_ages: [7] }],
    });
    expect(r.options.length).toBeGreaterThan(0);
  });

  it('throws ApiError on HTTP errors', async () => {
    const { client } = api(() => ({ status: 500, body: { message: 'boom' } }));
    await expect(
      client.checkAvailability({ city: 'BOGOTA', checkIn: '2026-12-01', nights: 1, rooms: [{ adults: 1, childrenAges: [] }] }),
    ).rejects.toBeInstanceOf(ApiError);
  });
});

const pmsRow = {
  titular: 'YETSENIA ALVAREZ GOMEZ', checkIn: '2026-10-03T00:00:00', checkOut: '2026-10-08T00:00:00',
  canalVenta: 'DIRECTO RESERVAS', reservaLocator: '', reservaCode: '4QLUAX', reservaEstado: 'GARANTIZADA',
  reservaCancelada: '2000-01-01T00:00:00', price: 0, prepagada: 0, pagoHuesped: 0, acuerdos: 'hab triple',
};

describe('mapPmsReservation', () => {
  it('trims dates and treats the 2000-01-01 sentinel as not cancelled', () => {
    const r = mapPmsReservation(pmsRow);
    expect(r).toMatchObject({ checkIn: '2026-10-03', checkOut: '2026-10-08', cancelled: false, code: '4QLUAX' });
  });
  it('detects cancelled by status (any casing) or by cancellation date', () => {
    expect(mapPmsReservation({ ...pmsRow, reservaEstado: 'Cancelada' }).cancelled).toBe(true);
    expect(mapPmsReservation({ ...pmsRow, reservaCancelada: '2026-08-08T08:02:16.417' }).cancelled).toBe(true);
  });
});

describe('GehBookingApi.getBooking', () => {
  const found = { encontrada: true, data: { result: [pmsRow] } };
  const notFound = { encontrada: false, data: { result: null } };

  it('queries only the given hotel with its RoomCloud id', async () => {
    const { client, calls } = api(() => ({ body: found }));
    const r = await client.getBooking({ locator: '4QLUAX', guestName: 'YETSENIA', hotel: 'AVEXI' });
    expect(calls).toHaveLength(1);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ hotelId: 13644, localizador: '4QLUAX', nombre: 'YETSENIA' });
    expect(r).toMatchObject({ found: true, hotel: 'AVEXI' });
  });

  it('searches every hotel when none is given and returns the one that matches', async () => {
    const { client, calls } = api((_u, init) => ({
      body: JSON.parse(String(init.body)).hotelId === 13644 ? found : notFound,
    }));
    const r = await client.getBooking({ locator: '4QLUAX', guestName: 'YETSENIA' });
    expect(calls).toHaveLength(HOTEL_IDS.length);
    // Abi Inn (17644) y Madisson Inn (16255) salieron del catálogo: ya no se consultan en el PMS
    const queried = calls.map((c) => JSON.parse(String(c.init.body)).hotelId);
    expect(queried).not.toContain(17644);
    expect(queried).not.toContain(16255);
    expect(r).toMatchObject({ found: true, hotel: 'AVEXI' });
  });

  it('returns found:false when no hotel has it', async () => {
    const { client } = api(() => ({ body: notFound }));
    expect(await client.getBooking({ locator: 'X', guestName: 'Y' })).toEqual({ found: false });
  });

  it('still returns the match if another hotel PMS is down', async () => {
    const { client } = api((_u, init) =>
      JSON.parse(String(init.body)).hotelId === 13644
        ? { body: found }
        : { status: 502, body: { success: false } },
    );
    expect((await client.getBooking({ locator: '4QLUAX', guestName: 'YETSENIA' })).found).toBe(true);
  });

  it('throws (so the email is retried) when nothing matched and a PMS was unreachable', async () => {
    const { client } = api((_u, init) =>
      JSON.parse(String(init.body)).hotelId === 13644
        ? { status: 502, body: { success: false } }
        : { body: notFound },
    );
    await expect(client.getBooking({ locator: 'X', guestName: 'Y' })).rejects.toBeInstanceOf(ApiError);
  });
});

describe('GehBookingApi.createBooking', () => {
  it('builds the reservation payload and returns the chatbot id', async () => {
    const { client, calls } = api(() => ({ body: { success: true, data: { msg: 'ok', chatbot_id: 'CB3E9AE80E' } } }));
    const r = await client.createBooking({
      hotel: 'AZUAN', checkIn: '2026-12-01', nights: 3, sendLink: true,
      rooms: [{ roomId: '83421', rateId: '51461', adults: 2, childrenAges: [7, 10] }],
      guest: { firstName: 'Juan', lastName: 'Pérez', email: 'j@x.com', phone: '+573001234567' },
    });
    expect(r).toEqual({ locator: 'CB3E9AE80E', message: 'ok' });
    const body = JSON.parse(String(calls[0].init.body));
    expect(calls[0].url).toBe('https://geh.test/api/booking');
    expect(body.send_link).toBe(true);
    expect(body.reservation).toMatchObject({
      hotel_id: '13645', checkin: '2026-12-01', checkout: '2026-12-04', nights: '3',
      adults: '2', children: '2', children_ages: '7,10', rooms: '1', currency: 'COP', city: 'Cartagena',
    });
    expect(body.reservation.roomsData[0]).toMatchObject({ id: '83421', rateId: '51461', quantity: '1', adults: '2', children: '2' });
  });

  it('sends children_ages "0" without minors and always sends notes (Autocore requires both)', async () => {
    const { client, calls } = api(() => ({ body: { success: true, data: { msg: 'ok', chatbot_id: 'CB1' } } }));
    await client.createBooking({
      hotel: 'AZUAN', checkIn: '2026-12-01', nights: 1, sendLink: true,
      rooms: [{ roomId: '1', rateId: '2', adults: 2, childrenAges: [] }],
      guest: { firstName: 'Juan', lastName: 'Pérez', email: 'j@x.com', phone: '3001234567' },
      notes: 'Reserva creada por valeria Correos ana@x.com',
    });
    const r = JSON.parse(String(calls[0].init.body)).reservation;
    expect(r.children_ages).toBe('0');
    expect(r.notes).toBe('Reserva creada por valeria Correos ana@x.com');
  });

  it('throws when the API does not return an identifier', async () => {
    const { client } = api(() => ({ body: { success: false } }));
    await expect(
      client.createBooking({
        hotel: 'AZUAN', checkIn: '2026-12-01', nights: 1, sendLink: false,
        rooms: [{ roomId: '1', rateId: '2', adults: 1, childrenAges: [] }],
        guest: { firstName: 'A', lastName: 'B', email: 'a@b.com', phone: '1' },
      }),
    ).rejects.toBeInstanceOf(ApiError);
  });
});

describe('GehBookingApi.createPaymentLink', () => {
  const req = {
    hotel: 'MARINA' as const, guestName: 'Rous Von', guestEmail: 'r@x.com', guestPhone: '+57 300 111 1111',
    amount: 725000, checkIn: '2026-12-01', checkOut: '2026-12-04', reference: 'CB3E9AE80E',
  };

  it('uses the Autocore hotel id and the formatted dates', async () => {
    const { client, calls } = api(() => ({ body: { success: true, link: 'https://pay/x', data: { url: 'https://pay/x', code: 'x' } } }));
    expect(await client.createPaymentLink(req)).toEqual({ url: 'https://pay/x', code: 'x' });
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({
      hotel_id: 9, guest_name: 'Rous Von', email: 'r@x.com', phone: '573001111111', amount: '725000',
      booking_dates: '2026-12-01 - 2026-12-04', external_ref_id: 'CB3E9AE80E', reservation_id: 'CB3E9AE80E',
    });
  });

  it('throws when no URL comes back', async () => {
    const { client } = api(() => ({ body: { success: true } }));
    await expect(client.createPaymentLink(req)).rejects.toBeInstanceOf(ApiError);
  });
});

describe('GehBookingApi.cancelBooking', () => {
  it('sends DELETE with the Autocore credentials', async () => {
    const { client, calls } = api(() => ({ body: { ok: true } }));
    const r = await client.cancelBooking({ locator: 'CB236E3B9A' });
    expect(r.cancelled).toBe(true);
    expect(calls[0].url).toBe('https://autocore.test/v2/bookings/chatbot/CB236E3B9A');
    expect(calls[0].init.method).toBe('DELETE');
    expect(calls[0].init.headers).toEqual({ access_key: 'AK', secret_key: 'SK' });
  });

  it('reports cancelled:false on HTTP errors instead of throwing', async () => {
    const { client } = api(() => ({ status: 404, body: 'not found' }));
    const r = await client.cancelBooking({ locator: 'CB236E3B9A' });
    expect(r.cancelled).toBe(false);
    expect(r.message).toContain('404');
  });
});

describe('addDays', () => {
  it('crosses month boundaries', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  });
});

describe('mapCityAvailability: hoteles excluidos', () => {
  const raw = (id: number, name: string) => ({
    hotel: { roomcloud_id: id, name },
    availability: [
      {
        available_rooms: [
          {
            roomId: '1', roomName: 'Doble', count: 2,
            products: [{ rateId: '9', rateDescription: 'Doble[Neto]', refundable: 'full' as const, baseRate: { amountBeforeTax: 100, amountAfterTax: 119 } }],
          },
        ],
      },
    ],
  });
  it('drops Abi Inn (17644) and Madisson Inn (16255) even if the API returns availability for them', () => {
    const options = mapCityAvailability([raw(17644, 'Hotel Abi Inn'), raw(16255, 'Madisson Inn'), raw(18004, 'Windsor House')]);
    expect(options.map((o) => o.hotel)).toEqual(['WINDSOR']);
  });
});

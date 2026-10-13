import {
  CITY_NAMES,
  HOTEL_IDS,
  HOTELS,
  hotelByRoomcloudId,
  type HotelId,
} from '../knowledge/hotels';
import type {
  AvailabilityQuery,
  AvailabilityResult,
  BookingApi,
  BookingLookup,
  CreatedBooking,
  NewBooking,
  PaymentLink,
  PaymentLinkRequest,
  PlanId,
  PmsReservation,
  Refundable,
  RoomOption,
} from './booking-api';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    what: string,
  ) {
    super(`${what}: HTTP ${status} ${body.slice(0, 300)}`);
  }
}

export interface GehApiConfig {
  baseUrl: string;
  autocoreBaseUrl: string;
  autocoreAccessKey: string;
  autocoreSecretKey: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

// ---- Tipos crudos de la API (solo los campos que usamos) ----

interface RawProduct {
  rateId: string;
  rateDescription?: string;
  refundable?: Refundable;
  cancellationPolicy?: string;
  baseRate?: { amountBeforeTax: number; amountAfterTax: number; amountAfterTaxUSD?: number };
}
interface RawRoom {
  roomId: string;
  roomName: string;
  count: number;
  products?: RawProduct[];
}
interface RawCityHotel {
  hotel: { roomcloud_id: string | number; name: string };
  availability: { available_rooms?: RawRoom[] }[];
}

/** El plan viene como sufijo de la tarifa: "... Neto" = Solo Desayuno, "PA" = Pensión Completa, "PAM" = Media Pensión. */
export function planFromRate(rateDescription: string): PlanId {
  const tag = (rateDescription.match(/\[([^\]]*)\]\s*$/)?.[1] ?? rateDescription).trim();
  if (/\bPAM\b/i.test(tag)) return 'MEDIA_PENSION';
  if (/\bPA\b/i.test(tag)) return 'PENSION_COMPLETA';
  return 'SOLO_DESAYUNO';
}

export function mapCityAvailability(
  data: RawCityHotel[],
  filter: { hotel?: HotelId; plan?: PlanId } = {},
): RoomOption[] {
  const options: RoomOption[] = [];
  for (const entry of data) {
    const hotel = hotelByRoomcloudId(entry.hotel.roomcloud_id);
    if (!hotel) continue; // hoteles fuera del alcance del agente
    if (filter.hotel && hotel.id !== filter.hotel) continue;
    entry.availability.forEach((layout, roomIndex) => {
      for (const room of layout.available_rooms ?? []) {
        for (const product of room.products ?? []) {
          if (!product.baseRate) continue;
          const plan = planFromRate(product.rateDescription ?? '');
          if (filter.plan && plan !== filter.plan) continue;
          options.push({
            hotel: hotel.id,
            roomIndex,
            roomId: String(room.roomId),
            roomName: room.roomName,
            unitsAvailable: room.count,
            plan,
            rateId: String(product.rateId),
            refundable: product.refundable ?? 'none',
            cancellationPolicy: product.cancellationPolicy ?? '',
            priceBeforeTax: product.baseRate.amountBeforeTax,
            priceFinal: product.baseRate.amountAfterTax,
            priceUsd: product.baseRate.amountAfterTaxUSD,
          });
        }
      }
    });
  }
  return options;
}

interface RawPmsReserva {
  titular: string;
  checkIn: string;
  checkOut: string;
  canalVenta?: string;
  reservaLocator?: string;
  reservaCode?: string;
  reservaEstado: string;
  reservaCancelada?: string;
  price?: number;
  prepagada?: number;
  pagoHuesped?: number;
  acuerdos?: string;
}

export function mapPmsReservation(r: RawPmsReserva): PmsReservation {
  const status = r.reservaEstado ?? '';
  const cancelledAt = r.reservaCancelada ?? '';
  const cancelled = status.toLowerCase() === 'cancelada' || (cancelledAt !== '' && !cancelledAt.startsWith('2000-01-01'));
  return {
    code: r.reservaCode ?? '',
    locator: r.reservaLocator ?? '',
    titular: r.titular,
    status,
    cancelled,
    checkIn: r.checkIn.slice(0, 10),
    checkOut: r.checkOut.slice(0, 10),
    channel: r.canalVenta ?? '',
    price: r.price ?? 0,
    prepaid: r.prepagada ?? 0,
    guestPaid: r.pagoHuesped ?? 0,
    agreements: r.acuerdos ?? '',
  };
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export class GehBookingApi implements BookingApi {
  constructor(private readonly cfg: GehApiConfig) {}

  private get fetchFn(): typeof fetch {
    return this.cfg.fetchFn ?? fetch;
  }

  private async postJson<T>(path: string, body: unknown, what: string): Promise<T> {
    const res = await this.fetchFn(`${this.cfg.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 30_000),
    });
    const text = await res.text();
    if (!res.ok) throw new ApiError(res.status, text, what);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError(res.status, text, `${what} (respuesta no es JSON)`);
    }
  }

  async checkAvailability(query: AvailabilityQuery): Promise<AvailabilityResult> {
    const data = await this.postJson<RawCityHotel[]>(
      '/api/availability/city',
      {
        checkin: query.checkIn,
        nights: query.nights,
        city: query.city,
        layout: query.rooms.map((r) => ({ adults: String(r.adults), children_ages: r.childrenAges })),
      },
      'Consulta de disponibilidad',
    );
    return { options: mapCityAvailability(data, { hotel: query.hotel, plan: query.plan }) };
  }

  async getBooking(query: { locator: string; guestName: string; hotel?: HotelId }): Promise<BookingLookup> {
    const hotels = query.hotel ? [query.hotel] : [...HOTEL_IDS];
    const errors: Error[] = [];
    const results = await Promise.all(
      hotels.map(async (id) => {
        try {
          const res = await this.postJson<{
            encontrada?: boolean;
            data?: { result?: RawPmsReserva[] | null };
          }>(
            '/api/pms/buscar-reserva',
            { hotelId: HOTELS[id].roomcloudId, localizador: query.locator, nombre: query.guestName },
            `Consulta PMS ${HOTELS[id].name}`,
          );
          const rows = res.encontrada ? (res.data?.result ?? []) : [];
          return rows.length ? { hotel: id, reservations: rows.map(mapPmsReservation) } : null;
        } catch (err) {
          errors.push(err as Error);
          return null;
        }
      }),
    );
    const hit = results.find((r) => r !== null);
    if (hit) return { found: true, hotel: hit.hotel, reservations: hit.reservations };
    if (errors.length) throw errors[0]; // no podemos afirmar que no existe: reintentar luego
    return { found: false };
  }

  async createBooking(b: NewBooking): Promise<CreatedBooking> {
    const hotel = HOTELS[b.hotel];
    const checkout = addDays(b.checkIn, b.nights);
    const ages = b.rooms.flatMap((r) => r.childrenAges);
    const res = await this.postJson<{ success?: boolean; data?: { msg?: string; chatbot_id?: string } }>(
      '/api/booking',
      {
        reservation: {
          hotel_id: String(hotel.roomcloudId),
          firstName: b.guest.firstName,
          lastName: b.guest.lastName,
          email: b.guest.email,
          telephone: b.guest.phone,
          checkin: b.checkIn,
          checkout,
          nights: String(b.nights),
          adults: String(b.rooms.reduce((n, r) => n + r.adults, 0)),
          children: String(ages.length),
          // Autocore exige el campo: sin menores se envía 0.
          children_ages: ages.length ? ages.join(',') : '0',
          rooms: String(b.rooms.length),
          roomsData: b.rooms.map((r) => ({
            id: r.roomId,
            rateId: r.rateId,
            quantity: '1',
            adults: String(r.adults),
            children: String(r.childrenAges.length),
            checkin: b.checkIn,
            checkout,
            currency: 'COP',
          })),
          city: CITY_NAMES[hotel.city],
          country: 'CO',
          currency: 'COP',
          // Autocore exige el campo.
          notes: b.notes ?? '',
        },
        send_link: b.sendLink,
      },
      'Creación de reserva',
    );
    if (!res.success || !res.data?.chatbot_id) {
      throw new ApiError(200, JSON.stringify(res), 'Creación de reserva sin identificador');
    }
    return { locator: res.data.chatbot_id, message: res.data.msg ?? '' };
  }

  async createPaymentLink(r: PaymentLinkRequest): Promise<PaymentLink> {
    const res = await this.postJson<{ success?: boolean; link?: string; data?: { url?: string; code?: string } }>(
      '/api/availability/payment-link',
      {
        hotel_id: HOTELS[r.hotel].autocoreId,
        guest_name: r.guestName,
        email: r.guestEmail,
        ...(r.guestPhone ? { phone: r.guestPhone.replace(/\D/g, '') } : {}),
        amount: String(Math.round(r.amount)),
        booking_dates: `${r.checkIn} - ${r.checkOut}`,
        description: `Reserva ${r.reference}`,
        external_ref_id: r.reference,
        reservation_id: r.reference,
      },
      'Generación de link de pago',
    );
    const url = res.data?.url ?? res.link;
    if (!res.success || !url) throw new ApiError(200, JSON.stringify(res), 'Link de pago sin URL');
    return { url, code: res.data?.code ?? '' };
  }

  async cancelBooking(query: { locator: string }): Promise<{ cancelled: boolean; message: string }> {
    const res = await this.fetchFn(
      `${this.cfg.autocoreBaseUrl}/v2/bookings/chatbot/${encodeURIComponent(query.locator)}`,
      {
        method: 'DELETE',
        headers: { access_key: this.cfg.autocoreAccessKey, secret_key: this.cfg.autocoreSecretKey },
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 30_000),
      },
    );
    const text = await res.text();
    return res.ok
      ? { cancelled: true, message: text.slice(0, 300) }
      : { cancelled: false, message: `HTTP ${res.status}: ${text.slice(0, 300)}` };
  }
}

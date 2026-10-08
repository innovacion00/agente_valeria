import type { City, HotelId } from '../knowledge/hotels';

export type PlanId = 'SOLO_DESAYUNO' | 'MEDIA_PENSION' | 'PENSION_COMPLETA';

export interface RoomLayout {
  adults: number;
  childrenAges: number[];
}

export interface AvailabilityQuery {
  city: City;
  hotel?: HotelId;
  checkIn: string; // YYYY-MM-DD
  nights: number;
  rooms: RoomLayout[];
  plan?: PlanId;
}

export type Refundable = 'full' | 'partial' | 'none';

export interface RoomOption {
  hotel: HotelId;
  /** Índice de la habitación solicitada (posición en `rooms`) a la que corresponde esta opción. */
  roomIndex: number;
  roomId: string;
  roomName: string;
  unitsAvailable: number;
  plan: PlanId;
  rateId: string;
  refundable: Refundable;
  cancellationPolicy: string;
  /** Totales de la estadía para ESA habitación. */
  priceBeforeTax: number;
  priceFinal: number;
  priceUsd?: number;
}

export interface AvailabilityResult {
  options: RoomOption[];
}

export interface PmsReservation {
  code: string;
  locator: string;
  titular: string;
  status: string;
  cancelled: boolean;
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD
  channel: string;
  price: number;
  prepaid: number;
  guestPaid: number;
  agreements: string;
}

export type BookingLookup =
  | { found: false }
  | { found: true; hotel: HotelId; reservations: PmsReservation[] };

export interface BookingRoom {
  roomId: string;
  rateId: string;
  adults: number;
  childrenAges: number[];
}

export interface NewBooking {
  hotel: HotelId;
  checkIn: string;
  nights: number;
  rooms: BookingRoom[];
  guest: { firstName: string; lastName: string; email: string; phone: string };
  /** Si es true, Autocore envía el link de pago al correo del huésped. */
  sendLink: boolean;
  notes?: string;
}

export interface CreatedBooking {
  /** Identificador de la reserva (chatbot_id de Autocore, ej. CB3E9AE80E). */
  locator: string;
  message: string;
}

export interface PaymentLinkRequest {
  hotel: HotelId;
  guestName: string;
  guestEmail: string;
  guestPhone?: string;
  amount: number;
  checkIn: string;
  checkOut: string;
  reference: string;
}

export interface PaymentLink {
  url: string;
  code: string;
}

export interface BookingApi {
  checkAvailability(query: AvailabilityQuery): Promise<AvailabilityResult>;
  /** Busca la reserva en el PMS (sin hotel, busca en todos). Lanza si el PMS no responde. */
  getBooking(query: { locator: string; guestName: string; hotel?: HotelId }): Promise<BookingLookup>;
  createBooking(booking: NewBooking): Promise<CreatedBooking>;
  createPaymentLink(request: PaymentLinkRequest): Promise<PaymentLink>;
  cancelBooking(query: { locator: string }): Promise<{ cancelled: boolean; message: string }>;
}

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

export interface RoomOption {
  hotel: HotelId;
  roomType: string;
  unitsAvailable: number;
  plan: PlanId;
  rateCode: string;
  priceBeforeTax: number;
  priceFinal: number;
  priceUsd?: number;
  refundable: boolean;
  cancellationText: string;
}

export interface AvailabilityResult {
  options: RoomOption[];
}

export interface BookingDetails {
  locator: string;
  hotel: HotelId;
  guestName: string;
  status: string;
  checkIn: string; // YYYY-MM-DD
  checkOut: string;
  rateCode: string;
  totalPrice: number;
  deposit: number;
  formattedDetails: string;
}

export type BookingLookup = { success: true; booking: BookingDetails } | { success: false };

export interface NewBooking {
  hotel: HotelId;
  roomType: string;
  rateCode: string;
  plan: PlanId;
  checkIn: string;
  nights: number;
  rooms: RoomLayout[];
  guest: { name: string; email: string; phone: string };
  quotedPrice: number;
}

export interface CreatedBooking {
  locator: string;
  formattedDetails: string;
}

export interface PaymentLink {
  url: string;
  paymentCode: string;
  amount: number;
  /** Texto listo para enviar al cliente; se incluye sin modificar en la respuesta. */
  summary: string;
}

export interface BookingApi {
  checkAvailability(query: AvailabilityQuery): Promise<AvailabilityResult>;
  getBooking(query: { locator: string; guestName: string; hotel?: HotelId }): Promise<BookingLookup>;
  createBooking(booking: NewBooking): Promise<CreatedBooking>;
  /** Devuelve null si la reserva no existe. */
  createPaymentLink(query: {
    locator: string;
    guestName: string;
    guestEmail: string;
    guestPhone?: string;
    hotel?: HotelId;
  }): Promise<PaymentLink | null>;
  cancelBooking(query: { locator: string; hotel: HotelId }): Promise<{ cancelled: boolean; message: string }>;
}

export type City = 'CARTAGENA' | 'BOGOTA' | 'SANTA_MARTA';

export const CITY_NAMES: Record<City, string> = {
  CARTAGENA: 'Cartagena',
  BOGOTA: 'Bogotá',
  SANTA_MARTA: 'Santa Marta',
};

export const HOTEL_IDS = [
  'AZUAN',
  'AIXO',
  'AVEXI',
  'MARINA',
  'ABI',
  'WINDSOR',
  'MADISSON',
  'SANSIRAKA',
  'AXIS',
  'RODADERO',
  'BOQUILLA',
  'PLAYA_SALGUERO',
] as const;

export type HotelId = (typeof HOTEL_IDS)[number];

export interface Hotel {
  id: HotelId;
  name: string;
  city: City;
  /** Solo estos hoteles ofrecen Media Pensión / Pensión Completa. */
  multiPlan: boolean;
  /** ID del hotel en RoomCloud/PMS (disponibilidad, reservas, consulta PMS). */
  roomcloudId: number;
  /** ID del hotel en Autocore (links de pago). */
  autocoreId: number;
}

// Hoteles del catálogo de la API que el agente NO atiende (Bocagrande, El Marqués, Patio Corao,
// Zulita, 1525) se excluyen a propósito: si un cliente los menciona, el correo se escala.
export const HOTELS: Record<HotelId, Hotel> = {
  AZUAN: { id: 'AZUAN', name: 'Azuan Suites', city: 'CARTAGENA', multiPlan: false, roomcloudId: 13645, autocoreId: 1 },
  AIXO: { id: 'AIXO', name: 'Aixo Suites', city: 'CARTAGENA', multiPlan: true, roomcloudId: 13633, autocoreId: 4 },
  AVEXI: { id: 'AVEXI', name: 'Avexi Suites', city: 'CARTAGENA', multiPlan: false, roomcloudId: 13644, autocoreId: 6 },
  MARINA: { id: 'MARINA', name: 'Marina Suites', city: 'CARTAGENA', multiPlan: false, roomcloudId: 13643, autocoreId: 9 },
  ABI: { id: 'ABI', name: 'Abi Inn', city: 'CARTAGENA', multiPlan: false, roomcloudId: 17644, autocoreId: 5 },
  WINDSOR: { id: 'WINDSOR', name: 'Windsor House', city: 'BOGOTA', multiPlan: true, roomcloudId: 18004, autocoreId: 10 },
  MADISSON: { id: 'MADISSON', name: 'Madisson Inn', city: 'BOGOTA', multiPlan: true, roomcloudId: 16255, autocoreId: 3 },
  SANSIRAKA: { id: 'SANSIRAKA', name: 'Sansiraka', city: 'SANTA_MARTA', multiPlan: true, roomcloudId: 15740, autocoreId: 44 },
  AXIS: { id: 'AXIS', name: 'Axis Inn', city: 'SANTA_MARTA', multiPlan: true, roomcloudId: 19629, autocoreId: 48 },
  RODADERO: { id: 'RODADERO', name: 'Rodadero Inn', city: 'SANTA_MARTA', multiPlan: false, roomcloudId: 17491, autocoreId: 8 },
  BOQUILLA: { id: 'BOQUILLA', name: 'Boquilla Suites', city: 'CARTAGENA', multiPlan: false, roomcloudId: 13677, autocoreId: 56 },
  PLAYA_SALGUERO: { id: 'PLAYA_SALGUERO', name: 'Playa Salguero', city: 'SANTA_MARTA', multiPlan: false, roomcloudId: 21590, autocoreId: 123 },
};

export function hotelByRoomcloudId(id: number | string): Hotel | undefined {
  const n = Number(id);
  return Object.values(HOTELS).find((h) => h.roomcloudId === n);
}

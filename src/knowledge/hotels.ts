export type City = 'CARTAGENA' | 'BOGOTA' | 'SANTA_MARTA';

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
}

export const HOTELS: Record<HotelId, Hotel> = {
  AZUAN: { id: 'AZUAN', name: 'Azuan Suites', city: 'CARTAGENA', multiPlan: false },
  AIXO: { id: 'AIXO', name: 'Aixo Suites', city: 'CARTAGENA', multiPlan: true },
  AVEXI: { id: 'AVEXI', name: 'Avexi Suites', city: 'CARTAGENA', multiPlan: false },
  MARINA: { id: 'MARINA', name: 'Marina Suites', city: 'CARTAGENA', multiPlan: false },
  ABI: { id: 'ABI', name: 'Abi Inn', city: 'CARTAGENA', multiPlan: false },
  WINDSOR: { id: 'WINDSOR', name: 'Windsor House', city: 'BOGOTA', multiPlan: true },
  MADISSON: { id: 'MADISSON', name: 'Madisson Inn', city: 'BOGOTA', multiPlan: true },
  SANSIRAKA: { id: 'SANSIRAKA', name: 'Sansiraka', city: 'SANTA_MARTA', multiPlan: true },
  AXIS: { id: 'AXIS', name: 'Axis Inn', city: 'SANTA_MARTA', multiPlan: true },
  RODADERO: { id: 'RODADERO', name: 'Rodadero Inn', city: 'SANTA_MARTA', multiPlan: false },
  // Ciudad asumida (no está en el mapeo original); confirmar con el usuario.
  BOQUILLA: { id: 'BOQUILLA', name: 'Boquilla Suites', city: 'CARTAGENA', multiPlan: false },
  PLAYA_SALGUERO: { id: 'PLAYA_SALGUERO', name: 'Playa Salguero', city: 'SANTA_MARTA', multiPlan: false },
};

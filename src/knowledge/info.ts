import { HOTELS, type City, type HotelId } from './hotels';

export function parkingInfo(city: City): string {
  switch (city) {
    case 'CARTAGENA':
      return 'Ningún hotel en Cartagena cuenta con parqueadero propio. Todos ofrecen estacionamiento sujeto a disponibilidad y es totalmente gratis.';
    case 'SANTA_MARTA':
      return 'Los hoteles Sansiraka y Axis Inn cuentan con parqueadero interno y es totalmente gratis.';
    case 'BOGOTA':
      return 'Tanto el hotel Madisson como el hotel Windsor cuentan con parqueadero interno y es totalmente gratis.';
  }
}

export function eventsContact(hotel: HotelId): { email: string; text: string } {
  const email = hotel === 'WINDSOR' ? 'eventos1@gehsuites.com' : 'eventos@gehsuites.com';
  const name = HOTELS[hotel].name;
  return {
    email,
    text: `Para consultas sobre eventos y salones en ${name}, por favor comuníquese con nuestro equipo especializado: ${email}`,
  };
}

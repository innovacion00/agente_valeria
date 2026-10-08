import { CITY_NAMES, HOTELS, type City, type HotelId } from './hotels';

export function parkingInfo(city: City): string {
  switch (city) {
    case 'CARTAGENA':
      return 'Ningún hotel en Cartagena cuenta con parqueadero propio. Todos ofrecen estacionamiento sujeto a disponibilidad y es totalmente gratis.';
    case 'SANTA_MARTA':
      return 'Los hoteles Sansiraka y Axis Inn cuentan con parqueadero interno y es totalmente gratis.';
    case 'BOGOTA':
      return 'El hotel Windsor House cuenta con parqueadero interno y es totalmente gratis.';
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

/** Fuera de Bogotá todos los hoteles comparten el correo de eventos, así que no hace falta saber cuál hotel. */
export function eventsContactForCity(city: Exclude<City, 'BOGOTA'>): { email: string; text: string } {
  const email = 'eventos@gehsuites.com';
  return {
    email,
    text: `Para consultas sobre eventos y salones en ${CITY_NAMES[city]}, por favor comuníquese con nuestro equipo especializado: ${email}`,
  };
}

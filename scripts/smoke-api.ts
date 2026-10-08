// Verificación en vivo SOLO DE LECTURA contra la API de GEH. No crea reservas, links ni cancela nada.
import 'dotenv/config';
import { GehBookingApi } from '../src/api/geh-api';

const api = new GehBookingApi({
  baseUrl: process.env.GEH_API_BASE_URL ?? 'https://webhook.gehsuitesapps.com',
  autocoreBaseUrl: process.env.AUTOCORE_BASE_URL ?? 'https://api.autocore.pro',
  autocoreAccessKey: 'no-usado',
  autocoreSecretKey: 'no-usado',
});

const checkIn = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
const availability = await api.checkAvailability({
  city: 'CARTAGENA',
  checkIn,
  nights: 2,
  rooms: [{ adults: 2, childrenAges: [] }],
});
console.log(`Disponibilidad CARTAGENA ${checkIn}: ${availability.options.length} opciones`);
for (const o of availability.options.slice(0, 5)) {
  console.log(`  ${o.hotel} | ${o.roomName} | ${o.plan} | ${o.refundable} | $${o.priceFinal}`);
}

const missing = await api.getBooking({ locator: 'CB00000000', guestName: 'Prueba', hotel: 'AZUAN' });
console.log('Reserva inexistente (PMS Azuan):', JSON.stringify(missing));

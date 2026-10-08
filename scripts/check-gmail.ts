// Verifica el enlace con Gmail. SOLO LECTURA: no envía, no crea borradores, no modifica etiquetas.
import 'dotenv/config';
import { createGmailClient } from '../src/gmail/gmail-gateway';

const clientId = process.env.GMAIL_CLIENT_ID;
const clientSecret = process.env.GMAIL_CLIENT_SECRET;
const refreshToken = process.env.GMAIL_REFRESH_TOKEN;
if (!clientId || !clientSecret || !refreshToken) {
  throw new Error('Faltan GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET o GMAIL_REFRESH_TOKEN en .env');
}

const expected = (process.env.MAILBOX_ADDRESS ?? 'reservas@gehsuites.com').toLowerCase();
const gmail = createGmailClient({ clientId, clientSecret, refreshToken });

const profile = await gmail.users.getProfile({ userId: 'me' });
const address = (profile.data.emailAddress ?? '').toLowerCase();
console.log(`Cuenta enlazada: ${address}`);
console.log(`Mensajes totales en el buzón: ${profile.data.messagesTotal}`);

const unread = await gmail.users.messages.list({ userId: 'me', q: 'is:unread in:inbox', maxResults: 5 });
console.log(`No leídos en la bandeja (hasta 5 listados): ${unread.data.messages?.length ?? 0}`);

if (address !== expected) {
  console.error(`ATENCIÓN: se esperaba ${expected} pero el token pertenece a ${address}. Repite "npm run token" con la cuenta correcta.`);
  process.exit(1);
}
console.log('OK: el agente puede leer el buzón correcto.');

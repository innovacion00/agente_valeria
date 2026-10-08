// Prueba REAL de las operaciones de escritura de Gmail, con el mismo código que usa el agente.
// Envía 2 correos de prueba A UNA DIRECCIÓN QUE TÚ INDICAS (nunca a clientes) y crea+borra un borrador.
//   npx tsx scripts/test-gmail-send.ts tu-correo@gehsuites.com
import 'dotenv/config';
import { createGmailClient, GmailGateway } from '../src/gmail/gmail-gateway';
import { getHeader } from '../src/gmail/parse';
import type { InboundEmail } from '../src/types';

const to = process.argv[2];
if (!to || !to.includes('@')) throw new Error('Uso: npx tsx scripts/test-gmail-send.ts <correo-de-prueba>');

const mailbox = process.env.MAILBOX_ADDRESS ?? 'reservas@gehsuites.com';
const gmail = createGmailClient({
  clientId: process.env.GMAIL_CLIENT_ID!,
  clientSecret: process.env.GMAIL_CLIENT_SECRET!,
  refreshToken: process.env.GMAIL_REFRESH_TOKEN!,
});
const gateway = new GmailGateway(gmail, mailbox);
const stamp = new Date().toISOString().slice(11, 19);
const subject = `[PRUEBA ${stamp}] Envío del agente de reservas - acentos: ñ á é í ó ú ¿?`;
const problems: string[] = [];

// 1) Correo nuevo (mismo código que el reenvío legal)
const seed: InboundEmail = {
  id: 'prueba-1',
  threadId: 'sin-hilo',
  from: 'Prueba <prueba@example.com>',
  subject,
  body: 'Este es un correo de PRUEBA del agente de reservas. Si lo ves bien, el envío funciona.\nÁrbol, niño, camión, ¿cómo estás?',
  receivedAt: new Date().toISOString(),
};
await gateway.forward(seed, to);
console.log(`1) Enviado correo nuevo a ${to}`);

// 2) Localizar lo enviado y comprobar que Gmail lo registró como enviado
await new Promise((r) => setTimeout(r, 4000));
const sent = await gmail.users.messages.list({ userId: 'me', q: `in:sent subject:"PRUEBA ${stamp}"`, maxResults: 1 });
const sentId = sent.data.messages?.[0]?.id;
if (!sentId) throw new Error('No se encontró el correo enviado en la carpeta Enviados');
const sentMsg = await gmail.users.messages.get({ userId: 'me', id: sentId, format: 'full' });
const toHeader = getHeader(sentMsg.data.payload, 'To');
const subjectHeader = getHeader(sentMsg.data.payload, 'Subject');
console.log(`   En Enviados: To=${toHeader} | Subject=${subjectHeader}`);
if (!sentMsg.data.labelIds?.includes('SENT')) problems.push('el correo no tiene la etiqueta SENT');
if (!toHeader.includes(to)) problems.push(`destinatario inesperado: ${toHeader}`);

// 3) Respuesta dentro del mismo hilo (mismo código que la respuesta a clientes)
const threaded: InboundEmail = {
  id: sentId,
  threadId: sentMsg.data.threadId!,
  from: `Prueba <${to}>`,
  subject,
  body: 'mensaje original',
  receivedAt: new Date().toISOString(),
  rfcMessageId: getHeader(sentMsg.data.payload, 'Message-ID') || undefined,
};
await gateway.reply(threaded, 'Estimado cliente,\n\nEsta es una RESPUESTA de prueba dentro del mismo hilo.\n\nAtentamente,\nValeria Romi');
console.log('2) Enviada respuesta de prueba dentro del hilo');

await new Promise((r) => setTimeout(r, 4000));
const thread = await gmail.users.threads.get({ userId: 'me', id: threaded.threadId, format: 'full' });
const inThread = (thread.data.messages ?? []).length;
console.log(`   Mensajes en el hilo: ${inThread}`);
if (inThread < 2) problems.push('la respuesta no quedó dentro del mismo hilo');
const last = thread.data.messages!.at(-1)!;
if (!getHeader(last.payload, 'In-Reply-To')) problems.push('la respuesta no trae In-Reply-To');

// 4) Borrador (modo draft) y limpieza inmediata
await gateway.createReplyDraft(threaded, 'Borrador de prueba (se borra enseguida)');
const drafts = await gmail.users.drafts.list({ userId: 'me', maxResults: 10 });
let deleted = 0;
for (const d of drafts.data.drafts ?? []) {
  const full = await gmail.users.drafts.get({ userId: 'me', id: d.id!, format: 'metadata' });
  if (full.data.message?.threadId === threaded.threadId) {
    await gmail.users.drafts.delete({ userId: 'me', id: d.id! });
    deleted++;
  }
}
console.log(`3) Borrador creado y borrado (${deleted})`);
if (deleted !== 1) problems.push(`se esperaba borrar 1 borrador y se borraron ${deleted}`);

console.log(problems.length ? `\nPROBLEMAS:\n- ${problems.join('\n- ')}` : '\nOK: envío, hilo y borradores funcionan.');
process.exit(problems.length ? 1 : 0);

import 'dotenv/config';
import { createServer } from 'node:http';
import { google } from 'googleapis';

const clientId = process.env.GMAIL_CLIENT_ID;
const clientSecret = process.env.GMAIL_CLIENT_SECRET;
if (!clientId || !clientSecret) throw new Error('Define GMAIL_CLIENT_ID y GMAIL_CLIENT_SECRET en .env');

const port = 53682;
const redirect = `http://localhost:${port}/callback`;
const auth = new google.auth.OAuth2(clientId, clientSecret, redirect);
const url = auth.generateAuthUrl({
  access_type: 'offline',
  prompt: 'consent',
  scope: ['https://www.googleapis.com/auth/gmail.modify'],
});

console.log('Abre esta URL e inicia sesión con reservas@gehsuites.com:\n\n' + url + '\n');

const server = createServer(async (req, res) => {
  const code = new URL(req.url ?? '', redirect).searchParams.get('code');
  if (!code) {
    res.end('Falta el parámetro code');
    return;
  }
  const { tokens } = await auth.getToken(code);
  res.end('Listo. Puedes cerrar esta pestaña.');
  console.log('\nGMAIL_REFRESH_TOKEN=' + tokens.refresh_token);
  server.close();
});
server.listen(port);

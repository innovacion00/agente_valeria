import { z } from 'zod';

const schema = z.object({
  MODE: z.enum(['dry-run', 'draft', 'auto']).default('dry-run'),
  POLL_INTERVAL_SECONDS: z.coerce.number().int().positive().default(90),
  OPENAI_API_KEY: z.string().min(1),
  OPENAI_MODEL: z.string().default('gpt-4.1'),
  MAX_AGENT_ITERATIONS: z.coerce.number().int().positive().default(8),
  MAX_EMAIL_ATTEMPTS: z.coerce.number().int().positive().default(3),
  DB_PATH: z.string().default('./data/agent.db'),
  MAILBOX_ADDRESS: z.string().default('reservas@gehsuites.com'),
  /** Solo se atienden hilos con actividad en los últimos N días, para no responder casos viejos ya resueltos por otro medio. */
  LOOKBACK_DAYS: z.coerce.number().int().positive().default(3),
  /** Freno de emergencia en modo auto: máximo de respuestas automáticas por hora (total) y por hilo cada 24 h. */
  MAX_REPLIES_PER_HOUR: z.coerce.number().int().positive().default(20),
  MAX_REPLIES_PER_THREAD_PER_DAY: z.coerce.number().int().positive().default(3),
  /** Minutos que se espera antes de responder un correo nuevo, para que una persona pueda atenderlo primero. */
  MIN_EMAIL_AGE_MINUTES: z.coerce.number().int().nonnegative().default(5),
  /** Un hilo con más mensajes previos que esto (sin contar el actual) lo atiende una persona, no el agente. */
  MAX_THREAD_PREVIOUS_MESSAGES: z.coerce.number().int().nonnegative().default(2),
  MAX_THREADS_PER_CYCLE: z.coerce.number().int().positive().default(100),
  LEGAL_FORWARD_TO: z.string().default('alejandrodussan@gmail.com'),
  /** Reporte de cada ciclo a la API OpenClaw. Sin clave, el reporte queda desactivado. */
  OPENCLAW_API_KEY: z.string().optional(),
  OPENCLAW_BASE_URL: z.string().url().default('http://146.190.165.39/api/v1/openclaw'),
  OPENCLAW_AGENT_NAME: z.string().default('Agente correos reservas'),
  GMAIL_CLIENT_ID: z.string().min(1),
  GMAIL_CLIENT_SECRET: z.string().min(1),
  GMAIL_REFRESH_TOKEN: z.string().min(1),
  GEH_API_BASE_URL: z.string().url().default('https://webhook.gehsuitesapps.com'),
  AUTOCORE_BASE_URL: z.string().url().default('https://api.autocore.pro'),
  AUTOCORE_ACCESS_KEY: z.string().min(1),
  AUTOCORE_SECRET_KEY: z.string().min(1),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  return schema.parse(source);
}

import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Mode } from '../types';

export type EmailStatus =
  | 'ignored'
  | 'escalated'
  | 'forwarded'
  | 'replied'
  | 'drafted'
  | 'dry_run'
  | 'suppressed'
  | 'error';

export interface EmailRef {
  emailId: string;
  threadId: string;
  from: string;
  subject: string;
}

interface Row {
  status: EmailStatus;
  reason: string;
  attempts: number;
  mode: string;
}

export class Store {
  private db: Database.Database;

  constructor(path: string, private readonly mode: Mode) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS emails (
        id TEXT PRIMARY KEY,
        thread_id TEXT,
        from_addr TEXT,
        subject TEXT,
        status TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        attempts INTEGER NOT NULL DEFAULT 0,
        mode TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email_id TEXT NOT NULL,
        tool TEXT NOT NULL,
        args TEXT NOT NULL,
        result TEXT NOT NULL,
        at TEXT NOT NULL
      );
    `);
  }

  statusOf(emailId: string): Row | undefined {
    return this.db
      .prepare('SELECT status, reason, attempts, mode FROM emails WHERE id = ?')
      .get(emailId) as Row | undefined;
  }

  isFinal(emailId: string): boolean {
    return this.isFinalFor(emailId, this.mode);
  }

  /** Final salvo errores, y salvo dry_run registrado bajo otro modo (se re-evalúa al promover el modo). */
  isFinalFor(emailId: string, mode: Mode): boolean {
    const row = this.statusOf(emailId);
    if (!row || row.status === 'error') return false;
    if (row.status === 'dry_run' && row.mode !== mode) return false;
    return true;
  }

  recordOutcome(ref: EmailRef, status: EmailStatus, reason = ''): void {
    this.db
      .prepare(
        `INSERT INTO emails (id, thread_id, from_addr, subject, status, reason, attempts, mode, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, reason = excluded.reason,
           mode = excluded.mode, updated_at = excluded.updated_at`,
      )
      .run(ref.emailId, ref.threadId, ref.from, ref.subject, status, reason, this.mode, new Date().toISOString());
  }

  recordError(ref: EmailRef, error: string, maxAttempts: number): EmailStatus {
    this.db
      .prepare(
        `INSERT INTO emails (id, thread_id, from_addr, subject, status, reason, attempts, mode, updated_at)
         VALUES (?, ?, ?, ?, 'error', ?, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET attempts = attempts + 1, status = 'error',
           reason = excluded.reason, mode = excluded.mode, updated_at = excluded.updated_at`,
      )
      .run(ref.emailId, ref.threadId, ref.from, ref.subject, error, this.mode, new Date().toISOString());
    const attempts = this.statusOf(ref.emailId)!.attempts;
    if (attempts >= maxAttempts) {
      this.recordOutcome(ref, 'escalated', `Máximo de reintentos (${attempts}): ${error}`);
      return 'escalated';
    }
    return 'error';
  }

  /** Respuestas enviadas desde `sinceIso`; opcionalmente solo las de un hilo. Base de los frenos de emergencia. */
  repliesSince(sinceIso: string, threadId?: string): number {
    const sql = `SELECT COUNT(*) AS n FROM emails WHERE status = 'replied' AND updated_at >= ?${threadId ? ' AND thread_id = ?' : ''}`;
    const row = (threadId
      ? this.db.prepare(sql).get(sinceIso, threadId)
      : this.db.prepare(sql).get(sinceIso)) as { n: number };
    return row.n;
  }

  logAction(emailId: string, tool: string, args: unknown, result: unknown): void {
    this.db
      .prepare('INSERT INTO actions (email_id, tool, args, result, at) VALUES (?, ?, ?, ?, ?)')
      // Los argumentos del modelo ya llegan como texto JSON: se guardan tal cual para no codificarlos dos veces.
      .run(emailId, tool, typeof args === 'string' ? args : JSON.stringify(args), JSON.stringify(result), new Date().toISOString());
  }

  actionsFor(emailId: string): { tool: string; args: string; result: string }[] {
    return this.db
      .prepare('SELECT tool, args, result FROM actions WHERE email_id = ? ORDER BY id')
      .all(emailId) as { tool: string; args: string; result: string }[];
  }

  recent(limit = 20): { id: string; from_addr: string; subject: string; status: string; reason: string; updated_at: string }[] {
    return this.db
      .prepare('SELECT id, from_addr, subject, status, reason, updated_at FROM emails ORDER BY updated_at DESC LIMIT ?')
      .all(limit) as never;
  }

  close(): void {
    this.db.close();
  }
}

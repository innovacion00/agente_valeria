export type Mode = 'dry-run' | 'draft' | 'auto';

export interface ThreadMessage {
  id: string;
  from: string;
  date: string;
  body: string;
  fromUs: boolean;
}

export interface InboundEmail {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
  rfcMessageId?: string;
  references?: string;
  /**
   * Detectado por las cabeceras del correo, sin usar el modelo:
   * - 'auto-reply': respuesta automática real (fuera de oficina, rebote). Se ignora.
   * - 'bulk': boletín, promoción o envío masivo. Se escala a un humano.
   */
  automation?: 'auto-reply' | 'bulk';
}

export function normalize(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export function extractAddress(from: string): string {
  const match = from.match(/<([^>]+)>/);
  return (match ? match[1] : from).trim().toLowerCase();
}

const QUOTE_MARKERS: RegExp[] = [
  /^>/,
  /^-{2,}\s*(original message|mensaje original|forwarded message|mensaje reenviado)/i,
  /^(el|on)\b.{0,200}\b(escribi[oó]|wrote)\s*:?\s*$/i,
  /^(de|from)\s*:\s*.+@.+/i,
];

// Limitación conocida: una línea "El ... escribió:" partida en dos líneas por el cliente de correo
// no se detecta; las líneas citadas con ">" sí.
export function stripQuoted(body: string): string {
  const lines = body.split(/\r?\n/);
  const idx = lines.findIndex((line) => QUOTE_MARKERS.some((re) => re.test(line.trim())));
  return (idx === -1 ? lines : lines.slice(0, idx)).join('\n').trim();
}

const BOILERPLATE_MARKERS: RegExp[] = [
  /^(aviso|nota|advertencia)\s+(importante|legal|de confidencialidad)\b/i,
  /^(disclaimer|confidencialidad|confidentiality notice)\b/i,
  /^(este|the)\s+(mensaje|correo|e-?mail|message)\b.*(confidencial|destinatario|intended recipient)/i,
  /^(por favor|please)\s+(considere|consider)\b.*(medio ambiente|environment)/i,
];

/** Corta los avisos legales y pies de correo que no son parte de lo que escribió la persona. */
export function stripBoilerplate(body: string): string {
  const lines = body.split(/\r?\n/);
  const idx = lines.findIndex((line) => BOILERPLATE_MARKERS.some((re) => re.test(line.trim())));
  return (idx === -1 ? lines : lines.slice(0, idx)).join('\n').trim();
}

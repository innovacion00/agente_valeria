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

import { describe, it, expect } from 'vitest';
import { buildTools } from '../src/tools';

// Regresión: con target openApi3, `.positive()` generaba `exclusiveMinimum: true` y OpenAI
// rechazaba la herramienta con "True is not of type 'number'".
function collectInvalid(node: unknown, path: string, out: string[]) {
  if (Array.isArray(node)) {
    node.forEach((x, i) => collectInvalid(x, `${path}[${i}]`, out));
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if ((key === 'exclusiveMinimum' || key === 'exclusiveMaximum') && typeof value !== 'number') {
        out.push(`${path}.${key}=${String(value)}`);
      }
      if (key === 'nullable') out.push(`${path}.nullable (palabra clave de OpenAPI, no de JSON Schema)`);
      collectInvalid(value, `${path}.${key}`, out);
    }
  }
}

describe('tool JSON schemas (compatibles con OpenAI)', () => {
  const tools = buildTools();

  it('define todas las herramientas con parámetros de tipo objeto', () => {
    expect(tools.map((t) => t.name).sort()).toEqual([
      'cancel_booking', 'check_availability', 'confirm_or_check_booking', 'create_booking',
      'escalate_to_human', 'generate_payment_link', 'get_hotel_info', 'reply_to_email',
    ]);
    for (const t of tools) expect(t.parameters.type, t.name).toBe('object');
  });

  it('no usa palabras clave de OpenAPI 3.0 que OpenAI rechaza', () => {
    for (const t of tools) {
      const invalid: string[] = [];
      collectInvalid(t.parameters, '', invalid);
      expect(invalid, t.name).toEqual([]);
    }
  });

  it('expresa los mínimos exclusivos como números', () => {
    const create = tools.find((t) => t.name === 'create_booking')!;
    const price = (create.parameters.properties as Record<string, Record<string, unknown>>).quotedPrice;
    expect(price.exclusiveMinimum).toBe(0);
  });
});

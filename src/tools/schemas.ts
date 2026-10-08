import { z } from 'zod';

/** Códigos reales: CB236E3B9A, 4QLUAX, RES003773-21365, 5336792195. Nunca contienen espacios. */
export const locatorSchema = z
  .string()
  .trim()
  .regex(
    /^(?=.*\d)[A-Za-z0-9][A-Za-z0-9-]{3,29}$/,
    'Código de reserva inválido: debe ser un código sin espacios que contenga al menos un número (ej. CB236E3B9A). No uses el nombre del huésped. Si el correo no trae el código, pídeselo al cliente.',
  );

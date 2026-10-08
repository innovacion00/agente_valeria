import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { HOTEL_IDS } from '../knowledge/hotels';

const ruleSchema = z
  .object({
    refundable: z.boolean(),
    freeCancellationHoursBeforeCheckIn: z.number().nonnegative().optional(),
  })
  .refine((r) => !r.refundable || r.freeCancellationHoursBeforeCheckIn !== undefined, {
    message: 'Una regla reembolsable requiere freeCancellationHoursBeforeCheckIn',
  });

const hotelPolicySchema = z.object({
  default: ruleSchema.optional(),
  rates: z.record(z.string(), ruleSchema).default({}),
});

const policiesSchema = z.record(z.enum(HOTEL_IDS), hotelPolicySchema);

export type CancellationPolicies = z.input<typeof policiesSchema>;
type ParsedPolicies = z.output<typeof policiesSchema>;

export function parsePolicies(raw: unknown): ParsedPolicies {
  return policiesSchema.parse(raw);
}

export function loadPolicies(path: string): ParsedPolicies {
  return parsePolicies(JSON.parse(readFileSync(path, 'utf8')));
}

export interface CancellationInput {
  hotel: string;
  rateCode: string;
  checkIn: string; // YYYY-MM-DD
  now: Date;
}

export function evaluateCancellation(
  policies: CancellationPolicies,
  input: CancellationInput,
): { allowed: boolean; reason: string } {
  const hotelPolicy = (policies as Record<string, z.input<typeof hotelPolicySchema> | undefined>)[input.hotel];
  const rule = hotelPolicy?.rates?.[input.rateCode] ?? hotelPolicy?.default;
  if (!rule) {
    return { allowed: false, reason: `Sin política definida para ${input.hotel} / tarifa ${input.rateCode}` };
  }
  if (!rule.refundable) {
    return { allowed: false, reason: `Tarifa ${input.rateCode} no reembolsable` };
  }
  // Colombia no tiene horario de verano: UTC-5 fijo.
  const checkInStart = new Date(`${input.checkIn}T00:00:00-05:00`);
  const deadline = new Date(checkInStart.getTime() - (rule.freeCancellationHoursBeforeCheckIn ?? 0) * 3_600_000);
  if (input.now.getTime() > deadline.getTime()) {
    return { allowed: false, reason: `Fuera del plazo de cancelación gratuita (límite ${deadline.toISOString()})` };
  }
  return { allowed: true, reason: 'Dentro del plazo de cancelación gratuita' };
}

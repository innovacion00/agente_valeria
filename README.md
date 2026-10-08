# Agente de correos de reservas (reservas@gehsuites.com)

Diseño: `docs/superpowers/specs/2026-10-08-agente-correos-reservas-design.md`
Plan: `docs/superpowers/plans/2026-10-08-agente-correos-reservas.md`

## Puesta en marcha
1. `npm install`
2. Copia `.env.example` a `.env` y complétalo. Obtén `GMAIL_REFRESH_TOKEN` con `npm run token`.
3. Copia `config/signature.example.txt` a `config/signature.txt` (firma real).
4. Copia `config/cancellation-policies.example.json` a `config/cancellation-policies.json` (políticas reales por hotel y tarifa).
5. `npm test` y `npm run typecheck`.
6. `npm start` (requiere el adaptador HTTP de la API de reservas, pendiente del Swagger).

## Modos (`MODE`)
- `dry-run` (por defecto): lee y razona, pero no envía, no crea borradores, no marca como leído y no crea/cancela reservas.
- `draft`: deja la respuesta como borrador en Gmail; reservas y cancelaciones se simulan (el borrador lleva un aviso).
- `auto`: responde, marca como leído y ejecuta reservas/cancelaciones reales.

Promoción recomendada: `dry-run` -> `draft` -> `auto`. Los correos registrados como `dry_run` se re-evalúan al cambiar de modo.

## Auditoría
`npm run audit` lista los últimos 30 correos procesados con su estado y motivo.

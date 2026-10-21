# Agente de correos de reservas (reservas@gehsuites.com)

Diseño: `docs/superpowers/specs/2026-10-08-agente-correos-reservas-design.md`
Plan: `docs/superpowers/plans/2026-10-08-agente-correos-reservas.md`

## Puesta en marcha
1. `npm install`
2. Copia `.env.example` a `.env` y complétalo (`OPENAI_API_KEY`, credenciales de Gmail y de Autocore). Obtén `GMAIL_REFRESH_TOKEN` con `npm run token`.
3. Copia `config/signature.example.txt` a `config/signature.txt` (firma real).
4. Copia `config/cancellation-policies.example.json` a `config/cancellation-policies.json` (política real por hotel).
5. `npm test` y `npm run typecheck`.
6. `npx tsx scripts/smoke-api.ts` verifica en vivo, solo lectura, la API de GEH.
7. `npm start`.

## APIs que usa
- API de GEH (`https://webhook.gehsuitesapps.com`, Swagger en `/api-docs`, copia en `api-spec/openapi.json`): disponibilidad por ciudad, crear reserva, link de pago y consulta en el PMS.
- Autocore (`DELETE /v2/bookings/chatbot/{CB...}`): cancelación. Requiere `AUTOCORE_ACCESS_KEY` y `AUTOCORE_SECRET_KEY`.

## Modos (`MODE`)
- `dry-run` (por defecto): lee y razona, pero no envía, no crea borradores, no marca como leído y no crea ni cancela reservas.
- `draft`: deja la respuesta como borrador en Gmail; reservas y cancelaciones se simulan (el borrador lleva un aviso).
- `auto`: responde, marca como leído y ejecuta reservas y cancelaciones reales.

Promoción recomendada: `dry-run` -> `draft` -> `auto`. Los correos registrados como `dry_run` se re-evalúan al cambiar de modo.
Nota: el link de pago de una reserva existente se crea de verdad en `draft` y `auto`; en `dry-run` se simula (sin efectos en Autocore).

## Reglas de negocio importantes
- **Cancelación automática** solo si: la solicitud es explícita, el código es de reserva directa (`CB` + 8 caracteres), el PMS confirma código + nombre, el estado es Garantizada o Confirmada, no hay pagos registrados y se cumple la política del hotel (`config/cancellation-policies.json`). Si algo falla, se escala a un humano. El PMS no informa la tarifa, así que se usa la regla por defecto del hotel; una tarifa no reembolsable no se detecta.
- **Link de pago** para una reserva existente: el monto debe venir en el correo del cliente (o en el hilo); si no, el agente lo pregunta.
- **Hoteles excluidos**: Bocagrande, El Marqués, Patio Corao, Zulita, Hotel 1525, **Abi Inn y Madisson Inn**. Se filtran de las cotizaciones y de la búsqueda de reservas en el PMS, y si el cliente los pide, el correo se escala. El agente atiende 10 hoteles: Azuan, Aixo, Avexi, Marina y Boquilla (Cartagena); Windsor House (Bogotá); Sansiraka, Axis Inn, Rodadero Inn y Playa Salguero (Santa Marta).
- **Planes**: el sufijo de la tarifa define el plan (`Neto` = Solo Desayuno, `PA` = Pensión Completa, `PAM` = Media Pensión).

## Qué correos atiende
El agente no mira solo los "no leídos". Cada ciclo revisa los hilos de la bandeja con actividad en los últimos `LOOKBACK_DAYS` días (3 por defecto) y atiende aquellos cuyo **último mensaje no es nuestro**, estén leídos o no:
- Si el último mensaje del hilo es de reservas@gehsuites.com, el hilo ya está respondido y se salta.
- Si hay un **borrador** posterior al último mensaje (de una persona o del propio agente en modo `draft`), el hilo se salta: alguien ya está preparando la respuesta y el agente no escribe encima. Los borradores tampoco se ven como mensajes enviados en el contexto del agente.
- Si el cliente vuelve a escribir después de una respuesta nuestra, el hilo vuelve a estar pendiente.
- Solo atiende hilos cortos: hasta `MAX_THREAD_PREVIOUS_MESSAGES` mensajes previos al actual (2 por defecto: la solicitud y nuestra respuesta). Un hilo más largo se escala a una persona. El agente lee el hilo completo para no volver a pedir datos que ya solicitó o que el cliente ya dio.
- Cada mensaje se procesa una sola vez (queda registrado en la base de datos), así que no se responde dos veces.
- Si alguien respondió por otro medio (teléfono, WhatsApp) o desde otra cuenta, el agente no lo sabe y puede responder igual: por eso conviene empezar en `draft` y mantener `LOOKBACK_DAYS` bajo.

### Correos que se resuelven sin usar el modelo
Antes de llamar a OpenAI, el prefiltro decide por reglas y por las cabeceras del correo:
- **Se ignoran** (y en `auto` se marcan como leídos): OTAs, notificaciones automáticas, remitentes bloqueados, rebotes y respuestas automáticas reales (cabecera `Auto-Submitted: auto-replied`).
- **Se escalan** a un humano (quedan sin responder y sin marcar): temas de cambios, reembolsos, pagos, no-show, alianzas comerciales y los **boletines o envíos masivos** (cabeceras `List-Unsubscribe`, `List-Id` o `Precedence: bulk`). Los masivos se escalan en vez de ignorarse a propósito: una agencia legítima podría usar una herramienta de envío masivo.
- **Se reenvían** a alejandrodussan@gmail.com: derecho de petición y tutelas.

## Auditoría
`npm run audit` lista los últimos 30 correos procesados con su estado y motivo.

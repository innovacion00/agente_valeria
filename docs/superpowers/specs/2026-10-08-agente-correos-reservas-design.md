# Agente de correos de reservas (reservas@gehsuites.com) - Diseño

Fecha: 2026-10-08

## Objetivo

Agente que gestiona el buzón reservas@gehsuites.com y responde correos de clientes para:

1. Confirmar o consultar el estado de reservas.
2. Cotizar y consultar disponibilidad.
3. Crear reservas.
4. Generar links de pago.
5. Dar información general de los hoteles.
6. Cancelar reservas (automáticamente, según reglas).

Ignora o escala los correos que no debe atender (OTAs, automáticos, legales, quejas, reembolsos, cambios).

## Decisiones tomadas

- Stack: TypeScript / Node, OpenAI API con tool use, Gmail API.
- Datos y acciones: endpoints internos de la organización, descritos en un OpenAPI/Swagger (clientes tipados generados desde ahí).
- Arquitectura: agente único con tool use, con prefiltro determinista antes del modelo y guardas en código sobre las acciones.
- Ejecución: polling cada 1-2 minutos en un servidor, con estado en SQLite.
- Autonomía: modo configurable `dry-run` -> `draft` -> `auto` (variable de entorno).
- Cancelación: automática si se cumplen las reglas; si no, se escala a humano.
- Política de cancelación: reglas fijas por hotel y tarifa en un archivo de configuración definido por el usuario.

## Arquitectura y flujo

```
Scheduler (cada 1-2 min)
  -> GmailClient: lista no leídos de reservas@gehsuites.com
  -> Prefiltro determinista (sin LLM)
       - legal ("derecho de petición", "acción de tutela") -> reenviar a alejandrodussan@gmail.com
       - OTAs / noreply / remitentes bloqueados / asunto automático -> ignorar
       - escalación humana (cambio de fechas, cambio de habitación, reembolso, quejas) -> dejar sin responder
  -> Carga del hilo completo si hay threadId (en código)
  -> Agente OpenAI (tool use)
  -> Guardas en código sobre cada acción
  -> Salida según modo: dry-run | draft | auto
  -> Auditoría + marca de correo procesado (SQLite)
```

- El prefiltro y la carga del hilo son código, no instrucciones al modelo, para que "ignorar" y "reenviar lo legal" sean fiables.
- Un correo escalado se deja sin responder y queda registrado para el humano.
- Correo sin `threadId` = solicitud independiente; no se busca historial del remitente.
- Con `threadId` se carga el hilo completo y no se vuelven a pedir datos ya presentes.

### Filtros (portados del prompt original)

- Ignorar remitentes: `@booking.com`, `@expedia.com`, `@despegar.com`, `@airbnb.com`, `@hotels.com`, `@agoda.com`, `@trivago.com`, `@kayak.com`.
- Ignorar patrones: `noreply`, `no-reply`, `donotreply`, `notifications`, `notificaciones`.
- Ignorar remitentes específicos: alibanquezm@gmail.com, ventas1@sansirakahotel.com, johannacaviedes7@gmail.com, iveth.gomez@sansirakahotel.com.
- Ignorar asuntos: "confirmación automática", "nueva reserva", "modificación de reserva".
- Escalar siempre: cambios de habitación, cambios de fechas, reembolsos/devoluciones, quejas y reclamos.
- Cambio respecto al prompt original: "cancelación" ya no escala automáticamente; la maneja el agente con las reglas de abajo.

## Herramientas

Clientes tipados generados desde el Swagger, más herramientas propias de Gmail y conocimiento.

| Herramienta | Uso |
|---|---|
| `check_availability` | Cotizar y disponibilidad (ciudad u hotel, fechas, habitaciones, plan) |
| `confirm_or_check_booking` | Estado de reserva (código + primer nombre o primer apellido, hotel opcional) |
| `create_booking` | Crear reserva con datos del huésped |
| `generate_payment_link` | Link de pago Autocore para una reserva existente |
| `cancel_booking` | Cancelar, sujeta a reglas |
| `get_hotel_info` | Info general, parqueadero, cuentas bancarias, SWIFT, eventos (archivos de conocimiento versionados) |
| `reply_to_email` / `forward_email` | Salida, condicionada por el modo |

## Guardas en código

- Cuentas bancarias: solo desde una tabla por hotel; el texto se entrega exacto y el modelo no lo reescribe. Si el hotel no está claro, se pregunta antes.
- `create_booking`: exige habitación y precio ya cotizados en el hilo y datos completos del huésped.
- Reserva no encontrada (`success: false`): no se responde; queda para revisión manual.
- Link de pago: solo para reservas existentes; el `summary` de la herramienta se envía sin modificar.
- Eventos y salones: no se cotiza; se deriva a eventos1@gehsuites.com (Windsor House) o eventos@gehsuites.com (otros hoteles). Si no se menciona hotel, se pregunta.
- Formato: sin emojis, tono formal, firma estándar añadida por código.
- Planes tarifarios: Solo Desayuno / Media Pensión / Pensión Completa solo para Aixo Suites, Axis Inn, Windsor House, Madisson Inn y Sansiraka; los demás hoteles solo Solo Desayuno. Para Aixo Suites sin plan indicado, se pregunta el plan.

### Reglas de cancelación automática

`cancel_booking` solo procede si se cumple todo lo siguiente:

1. Identidad verificada: el código y el nombre del titular coinciden con la reserva.
2. La tarifa es reembolsable y estamos dentro del plazo sin penalidad, según el archivo de configuración por hotel y tarifa.
3. La solicitud es explícita e inequívoca.

Si falla cualquier condición, no se cancela y el correo se escala a humano. Frases ambiguas (por ejemplo "no podré llegar") no cancelan por sí solas: se escalan o se pide confirmación explícita. Reembolsos, devoluciones y quejas siempre escalan.

## Estructura del proyecto

```
src/
  config/        env, modo (dry-run|draft|auto), políticas de cancelación por hotel/tarifa
  knowledge/     hoteles, cuentas bancarias, SWIFT, parqueadero, eventos
  gmail/         auth OAuth, listar no leídos, hilo, responder, borrador, reenviar
  filters/       prefiltro determinista
  api/           clientes tipados generados desde el Swagger
  tools/         definiciones de herramientas OpenAI + guardas
  agent/         prompt, bucle de tool use, límite de iteraciones
  store/         SQLite: correos procesados, auditoría
  scheduler.ts   polling sin solapar ejecuciones
```

## Estado y auditoría

Cada correo se registra con su decisión (ignorado, escalado, reenviado, respondido), las herramientas llamadas y su resultado. Esto evita responder dos veces el mismo correo y permite revisar lo que hizo el agente.

## Manejo de errores

- Fallo de un endpoint: no se responde; el correo se reintenta en el siguiente ciclo, con un máximo de reintentos, y luego se escala.
- El modelo excede las iteraciones o devuelve algo inválido: se escala a humano.
- No se inventan datos: sin dato de una herramienta, no hay respuesta.

## Seguridad

- Credenciales en variables de entorno.
- El contenido de los correos se trata como datos, nunca como instrucciones (mitigación de inyección de prompts).

## Pruebas

- Unitarias del prefiltro con correos reales anonimizados (OTAs, legales, quejas, cancelaciones).
- Unitarias de las guardas (cuentas bancarias, política de cancelación, reserva sin cotización previa).
- Del agente con APIs y Gmail simulados.
- Modo `dry-run` para validar contra el buzón real sin enviar nada.

## Entradas pendientes del usuario

- Archivo OpenAPI/Swagger de los endpoints.
- Archivo de políticas de cancelación por hotel y tarifa.
- Firma estándar de correo (`EMAIL_SIGNATURE`).
- Credenciales OAuth de Gmail para reservas@gehsuites.com y clave de OpenAI.

## Actualización (2026-10-08): ajustes tras integrar la API real

El Swagger real (`api-spec/openapi.json`) cambió varias decisiones del diseño original:

- **API de reservas**: 7 endpoints en `https://webhook.gehsuitesapps.com`, sin autenticación. Disponibilidad siempre por ciudad (`/api/availability/city`), crear reserva (`/api/booking`), link de pago (`/api/availability/payment-link`) y consulta en el PMS (`/api/pms/buscar-reserva`). Hay dos catálogos de IDs de hotel (RoomCloud y Autocore), ambos en `src/knowledge/hotels.ts`.
- **Cancelación**: la API no la ofrece; se usa `DELETE https://api.autocore.pro/v2/bookings/chatbot/{CB...}` con `access_key` y `secret_key`. Solo para códigos de reserva directa `CB` + 8 caracteres. La verificación de identidad, el estado y los pagos salen del PMS. La política es por hotel (el PMS no devuelve la tarifa).
- **Link de pago**: el monto lo indica el cliente en el correo; si falta, el agente lo pregunta. El resto de datos (titular, fechas, hotel) sale del PMS.
- **Reserva nueva**: usa `roomId` y `rateId` de la disponibilidad, revalida habitación y precio antes de crear y pide a Autocore enviar el link de pago al huésped (`send_link`).
- **Planes**: no hay campo; el sufijo de la tarifa lo indica (`Neto` = Solo Desayuno, `PA` = Pensión Completa, `PAM` = Media Pensión).
- **Hoteles excluidos del agente**: Bocagrande, El Marqués, Patio Corao, Zulita y Hotel 1525. Boquilla Suites (Cartagena) y Playa Salguero (Santa Marta) sí se atienden, con las cuentas bancarias actualizadas.

- **Actualización posterior**: Abi Inn y Madisson Inn también salieron del catálogo del agente. Quedan 10 hoteles, Bogotá solo tiene Windsor House, y los grupos bancarios de Sansiraka y Marina Suites quedaron de un solo hotel.

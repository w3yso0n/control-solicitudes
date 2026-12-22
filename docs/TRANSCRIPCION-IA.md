# Transcripción automática (Claude por lotes)

Lee las fotos de la Bandeja y deja el texto como sugerencia en la pantalla de captura. Nunca guarda una captura por sí sola.

## Flujo

1. **Clasificación** (Haiku 5.5, **API normal** `POST /v1/messages`, al instante): impreso, manuscrito, mixto, ilegible o no es documento. Concurrencia acotada, límite de tiempo por llamada, 429/retry-after y reintentos.
2. **Transcripción** (**Message Batches API** `POST /v1/messages/batches`, 50 % más barato): por defecto **Sonnet 5.6** para todo: impresos con razonamiento bajo y manuscritos y mixtos con razonamiento medio (ver variables). Los anexos (credenciales, fotos, mapas) ya no llegan aquí: Haiku los descarta.
3. **Conciliación**: cada resultado se aplica a su documento por `custom_id` (= id del documento). Ilegibles, rechazados o sin lectura suficiente quedan "A mano".

Un documento clasificado sale a transcripción **en el mismo ciclo**: solo hay una espera de batch (normalmente menos de 1 h, máximo 24 h).

### Un ciclo (sincronización), máximo ~240 s

0. Solo con `TRANSCRIPCION_AUTOMATICA=true`: **barrido** que encola todos los pendientes elegibles sin fila (ver "Barrido automático").
1. Recupera envíos interrumpidos (ver "Lotes por resolver").
2. Concilia batches terminados (hasta 90 s; si no alcanza, sigue el siguiente ciclo sin repetir lo aplicado).
3. Envía a batch lo que ya estaba clasificado (hasta 60 s), para que esa cola no crezca.
4. Clasifica con Haiku en tandas de 40, hasta 120 s, con 4 llamadas simultáneas (configurable).
5. Envía a batch lo recién clasificado con el tiempo que quede.

Estados por documento (`transcripciones_documento.estado`): `en_cola`, `clasificando`, `por_transcribir`, `transcribiendo`, `lista`, `manual`, `error`, `omitida`.

## Garantías

- Una fila por documento (índice único): repetir la generación no duplica envíos.
- Cada tanda de Haiku y cada batch reclaman sus filas con un UPDATE condicionado antes de llamar a la API; cada resultado solo se aplica si la fila sigue apuntando a ese envío.
- 429/529/5xx/red en Haiku: hasta 4 intentos dentro del ciclo con espera exponencial; si el servidor manda `retry-after`, se respeta y **todas** las llamadas del ciclo esperan (compuerta compartida). Si la espera no cabe en el ciclo, el documento vuelve a la cola **sin contar intento**.
- Fallas que persisten cuentan un intento; con 3 intentos en una etapa el documento pasa a `error` (un admin puede reintentarlo). Clasificar bien reinicia el contador: la transcripción tiene sus propios 3 intentos.
- Clave inválida, sin permiso o modelo inexistente en Haiku (401/403/404): el ciclo se detiene, los documentos regresan a la cola sin contar intento y el panel muestra el error.
- **Crear un batch: solo se libera lo que está demostrado que no se creó.**
  - Rechazo demostrado: respuesta 4xx de Anthropic (salvo 408), o falla de nuestro lado al armar el cuerpo (archivo que cambió o no se pudo leer: la API recibió un cuerpo incompleto). Las filas regresan a la cola sin contar intento y ese ciclo deja de crear batches (con 429 también respeta `retry-after`).
  - Todo lo demás (red, tiempo agotado, 408, 5xx, respuesta ilegible, error inesperado) **no demuestra nada**: el envío pasa a **revisión manual** sin `batchId` y sus filas siguen tomadas. Nunca se reenvía.
  - Si el batch **sí se creó** pero falla guardar su id en la base, las filas nunca se liberan: el envío pasa a revisión con el id del lote en el motivo. Si tampoco eso se puede guardar, queda "preparando" y a los 30 min la recuperación lo pasa a revisión (nunca a la cola).
- **Sin asociación automática.** El `custom_id` es el id del documento, así que otro batch (otro intento, otro sistema) puede contener los mismos ids: no identifica un intento. Por eso nunca se busca ni se asocia un batch por coincidencia.
- **404 aislado:** si Anthropic responde 404 al consultar un batch (borrado o resultados vencidos), solo ese envío pasa a revisión; los demás y la clasificación siguen.
- Las ya capturadas no se envían. Si un documento se captura mientras está en cola, queda `omitida`. Nunca se escribe en `peticiones`.
- No se envían: HEIC, archivos de más de 7.5 MB (imagen) o 20 MB (PDF). Quedan "A mano" con el motivo.

## Lotes por resolver (revisión manual)

Aparecen en el panel de la Bandeja ("Lotes por resolver") con su motivo, modelo, número de documentos y, si se conoce, el id del lote (`msgbatch_...`), que se puede revisar en la consola de Anthropic. El administrador decide, con confirmación:

- **Pasar a captura manual:** sus documentos quedan "A mano". Sin costo adicional.
- **Reenviar:** sus documentos regresan a la cola. Si el lote original sí se procesó, **se paga dos veces**.

La decisión queda en Auditoría. Un envío en revisión no cuenta como actividad (no dispara sincronizaciones automáticas).

## Barrido automático (pendientes sin cola)

Con `TRANSCRIPCION_AUTOMATICA=true`, **cada ciclo** encola, de forma idempotente (índice único, `on conflict do nothing`), **todos** los documentos elegibles sin fila: pendientes de captura, en lotes cerrados, fuera del portal ciudadano. Esto recupera los que no se encolaron al subir (falla o caída), pero **también incluye los pendientes históricos** que nunca se generaron: activar la operación automática equivale a iniciar la generación completa de la cola existente, con su costo. Revisar el contador "pendientes aún sin transcribir" del panel antes de activarla.

Con la operación automática apagada (estado actual), el ciclo no encola nada: solo "Iniciar generación completa" lo hace.

## Tamaño de los batches

- Límite real de la API: 256 MB o 100,000 solicitudes por batch.
- El cuerpo se arma **en streaming** con Content-Length exacto: se lee y codifica un archivo a la vez, así que la memoria no crece con el tamaño del batch.
- Tope por defecto: **120 MB** por batch (`TRANSCRIPCION_MAX_MB_POR_LOTE`, de 16 a 240) y 2,000 solicitudes. Además, cada batch se ajusta al tiempo que queda en el ciclo según la velocidad de subida medida (empieza suponiendo 1 MB/s).
- Las fotos se reducen antes de enviarse (ver "Fotos reducidas"); el tamaño de cada solicitud se calcula sobre la versión reducida.

## Fotos reducidas (ahorro de tokens)

Antes de mandar una foto a Haiku o al batch se reduce a **1600 px en el lado largo**, en JPEG calidad 85, y se **endereza según su orientación EXIF** (la API no lee esos metadatos, así que una foto tomada de lado llegaba de lado). Implementación: `lib/transcripcion/reducir-imagen.ts`.

- Una foto de celular completa cuesta hasta ~4,800 tokens de entrada; a 1600 px, ~2,400. Las hojas de prueba (1060 a 1600 px) se leyeron bien a ese tamaño.
- Usa `sharp`, que viene con Next como dependencia opcional: no se instala nada aparte. Si en el servidor no está disponible, o una imagen no se puede procesar, se manda la original (como antes) y queda un aviso en el log del servidor.
- El límite de 7.5 MB se aplica a lo que de verdad se envía: fotos originales más grandes ahora sí se pueden leer.
- Los PDF no se reducen.
- La versión reducida se guarda en una caché temporal (`<carpeta temporal del sistema>/cuantiva-transcripcion`) para no reducir dos veces la misma foto entre clasificación y transcripción. Se limpia sola (archivos de más de 2 días, revisión como mucho una vez por hora). Borrarla no pierde nada: se regenera.

## Variables de entorno (solo servidor)

| Variable | Uso | Por defecto |
|---|---|---|
| `ANTHROPIC_API_KEY` | Clave de la API. Nunca se envía al cliente ni se registra. | (requerida) |
| `TRANSCRIPCION_MODELO_CLASIFICACION` | Etapa 1 | `claude-haiku-5-5` |
| `TRANSCRIPCION_MODELO_IMPRESO` | Etapa 2, impresos | `claude-sonnet-5-6` |
| `TRANSCRIPCION_MODELO_MANUSCRITO` | Etapa 2, manuscritos y mixtos | `claude-sonnet-5-6` |
| `TRANSCRIPCION_EFFORT_IMPRESO` | Razonamiento en impresos: `low`, `medium` o `high` | `low` |
| `TRANSCRIPCION_EFFORT_MANUSCRITO` | Razonamiento en manuscritos y mixtos | `medium` |
| `TRANSCRIPCION_CLASIFICACION_CONCURRENCIA` | Llamadas simultáneas a Haiku (1–16) | `4` |
| `TRANSCRIPCION_MAX_MB_POR_LOTE` | Tope de cada batch de transcripción (16–240 MB) | `120` |
| `TRANSCRIPCION_AUTOMATICA` | `true` activa la operación automática | apagada |
| `CRON_SECRET` | Secreto del endpoint de cron | (requerido para cron) |

La variable anterior `TRANSCRIPCION_EFFORT` ya no se usa: quitarla del servidor. La configuración por defecto (Haiku clasifica; Sonnet 5.6 lee impresos en `low` y manuscritos en `medium`) sale de la prueba con 29 hojas (`pruebatranscript/resultados/PRUEBA2-COMPARACION.md`): ~105 USD por 10,000 fotos. Para máxima calidad en letra a mano: `TRANSCRIPCION_MODELO_MANUSCRITO=claude-opus-5-6` (Opus actual, el doble de caro).

Sonnet 5.6 puede terminar una respuesta con `schema_enforcement_failed` (no logró ajustarse al formato JSON). Se trata como falla temporal: cuenta un intento y se reintenta; con 3 intentos pasa a error. El JSON siempre se lee del último bloque de texto.

## Operación

- **Ahora (manual, solo admin):** Bandeja de captura, control "Transcripción" del encabezado, "Iniciar generación completa". Luego "Actualizar avance" o dejar la pantalla abierta (revisa cada 2 min).
- **Automática (preparada, apagada):**
  1. `TRANSCRIPCION_AUTOMATICA=true`: cada lote nuevo encola sus documentos al subirse, y cada ciclo hace el barrido de pendientes sin cola (incluidos los históricos).
  2. Un cron externo cada 5–10 min: `GET` o `POST /api/cron/transcripciones` con `Authorization: Bearer $CRON_SECRET`. No necesita ninguna página abierta. Un ciclo sin trabajo no llama a la API de pago (solo consulta el estado de los batches activos). Con colas grandes, un intervalo corto es lo que más acelera.
  3. Respuestas del cron: `200` si el ciclo corrió o no hacía falta (con `avisos` informativos: lotes por resolver, límite de velocidad...); `502` solo ante un error que merece alerta (clave inválida, base de datos); `401` secreto incorrecto; `403` operación automática apagada.

## Captura: sugerencia que se actualiza sola

La sugerencia de la pantalla de captura se consulta al abrir el documento y se mantiene al día sin recargar: cada 30 s mientras está en proceso; si aún no hay fila o la consulta falla, con espera creciente (30 s, 1 min, 2 min... hasta 5 min); con la pestaña oculta no consulta y retoma al volver. Se detiene al quedar lista, manual, error u omitida. Nunca escribe en el formulario: cada dato se pasa con "Usar" y solo si el campo está vacío (se evalúa con el valor actual del campo al hacer clic).

## Endpoints

- `GET /api/cuantiva/transcripciones`: resumen (admin).
- `POST /api/cuantiva/transcripciones` con `{ accion: "generar", confirmar: true }`, `{ accion: "sincronizar" }`, `{ accion: "reintentar" }` o `{ accion: "resolver", envioId, decision: "manual" | "reenviar", confirmar: true }` (admin). La respuesta separa `error` (alerta) de `avisos` (informativos).
- `GET /api/cuantiva/documentos/{docId}/transcripcion`: resultado de un documento (capturista y admin).
- `GET` o `POST /api/cron/transcripciones`: un ciclo automático (cron).

## Pruebas

`tests/transcripcion/` (con `fetch`, reloj y archivos simulados; sin red, sin base de datos y sin clave real):

```
pnpm test
```

Cubren:

- **Motor** (`motor.test.ts`, repositorio en memoria con la misma semántica condicionada que el de Postgres, API simulada que consume el cuerpo en streaming, reloj controlado): flag apagado/encendido, barrido idempotente y recuperación de encolados fallidos, flujo completo con enrutamiento, concurrencia de Haiku y candado con dos ciclos simultáneos, 429/retry-after, 401, caídas a media tanda y a medio envío, 404 aislado, 5xx/red al crear (revisión, sin reenvío), varios lotes con los mismos ids (sin asociación ni reenvío), lote creado con falla al guardar su id (sin reenvío en ciclos posteriores), respuesta ilegible, falla local del cuerpo, resolución manual, resultados expirados o rechazados.
- **Sugerencia** (`sugerencia.test.ts`): refresco en proceso, error inicial, pestaña oculta/visible, fila que aparece después de null, espera creciente con tope, detener; vista renderizada con campos vacíos y escritos (nunca se ofrece reemplazar).
- **Reducción de fotos** (`reducir-imagen.test.ts`, con `sharp` real sobre imágenes generadas): tamaño final, orientación EXIF, no agranda, caché, fallas (sin sharp o imagen dañada) y limpieza; en el motor, que Haiku y el batch reciben la versión reducida y que sin reducción se manda la original.
- **Piezas**: reintentos y retry-after, compuerta compartida, pool con presupuesto, cuerpo en streaming (Content-Length exacto, base64, cambio de tamaño), empaquetado FIFO, cliente HTTP (endpoints, cabeceras, 429/529/5xx/401/404, red, la clave nunca aparece en errores) y enrutamiento por tipo.

No cubren: las sentencias SQL reales de `lib/services/transcripciones-repo.ts` (el repositorio en memoria reproduce su semántica, no su SQL), las rutas de API, el panel de administración y la API real de Anthropic.

## Base de datos

Tablas nuevas `transcripcion_envios` (con `modo` batch/sincrono y estatus `revision` para resolución manual) y `transcripciones_documento` en `lib/db/schema.ts`. Aplicar con `pnpm db:push`.

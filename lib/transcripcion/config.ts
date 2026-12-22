/**
 * Configuración de la transcripción automática. Todo se puede cambiar por
 * variable de entorno sin tocar código. Solo servidor.
 *
 * Etapa 1 (clasificación): Haiku por la API normal (/v1/messages), en el
 * mismo ciclo, con concurrencia acotada. Etapa 2 (transcripción): Sonnet u
 * Opus por la Message Batches API (50 % más barato).
 */

/** Etapa 1: distingue impreso / manuscrito. Barato. */
export function modeloClasificacion(): string {
  return process.env.TRANSCRIPCION_MODELO_CLASIFICACION?.trim() || "claude-haiku-5-5";
}

/**
 * Etapa 2 para hojas impresas. Sonnet 5.6: mismo precio que 5.5 y mejor. En
 * la prueba con 29 hojas, Sonnet leyó casi igual que Opus a la mitad de costo.
 */
export function modeloImpreso(): string {
  return process.env.TRANSCRIPCION_MODELO_IMPRESO?.trim() || "claude-sonnet-5-6";
}

/** Etapa 2 para manuscritas o mixtas (las difíciles). */
export function modeloManuscrito(): string {
  return process.env.TRANSCRIPCION_MODELO_MANUSCRITO?.trim() || "claude-sonnet-5-6";
}

export type Esfuerzo = "low" | "medium" | "high";

function esfuerzo(nombre: string, porDefecto: Esfuerzo): Esfuerzo {
  const v = process.env[nombre]?.trim();
  return v === "low" || v === "medium" || v === "high" ? v : porDefecto;
}

/**
 * Razonamiento por tipo de hoja. En la prueba, en impresas todas las
 * combinaciones leyeron igual (el razonamiento medio no aportaba); en
 * manuscritas el medio sí acertó más dígitos. Reemplaza a TRANSCRIPCION_EFFORT.
 */
export function esfuerzoImpreso(): Esfuerzo {
  return esfuerzo("TRANSCRIPCION_EFFORT_IMPRESO", "low");
}
export function esfuerzoManuscrito(): Esfuerzo {
  return esfuerzo("TRANSCRIPCION_EFFORT_MANUSCRITO", "medium");
}

/**
 * Operación automática futura: encolar cada documento nuevo al subirlo y
 * permitir el endpoint de cron. Apagada salvo TRANSCRIPCION_AUTOMATICA=true.
 */
export function automaticaActiva(): boolean {
  return process.env.TRANSCRIPCION_AUTOMATICA?.trim() === "true";
}

function entero(nombre: string, porDefecto: number, min: number, max: number): number {
  const n = Number(process.env[nombre]?.trim());
  if (!Number.isFinite(n) || n <= 0) return porDefecto;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

/* --------------------------- Reintentos por documento --------------------- */

/** Intentos por documento y etapa ante fallas transitorias. */
export const MAX_INTENTOS = 3;

/* ------------------------------ Archivos ---------------------------------- */

/**
 * Tamaño máximo del archivo original. La API acepta 10 MB por imagen en
 * base64, que equivale a ~7.5 MB del archivo.
 */
export const MAX_BYTES_IMAGEN = 7_500_000;
export const MAX_BYTES_PDF = 20_000_000;

/** Mime types que la API lee directamente. HEIC no. */
export const MIME_IMAGEN_SOPORTADO = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

/* -------------------------- Clasificación (API normal) -------------------- */

/** Llamadas simultáneas a Haiku. Bajo para no topar el límite por minuto. */
export function concurrenciaClasificacion(): number {
  return entero("TRANSCRIPCION_CLASIFICACION_CONCURRENCIA", 4, 1, 16);
}

/** Tiempo máximo de una llamada de clasificación. */
export const TIMEOUT_CLASIFICACION_MS = 60_000;

/** Intentos dentro de la misma sincronización ante 429/5xx/red. */
export const INTENTOS_LLAMADA = 4;

/** Espera máxima que se respeta de un retry-after antes de dejarlo para el siguiente ciclo. */
export const MAX_ESPERA_REINTENTO_MS = 60_000;

/** Documentos que se reclaman por tanda de clasificación. */
export const TANDA_CLASIFICACION = 40;

/* --------------------------- Transcripción (Batch) ------------------------ */

/**
 * Límite real de la API: 256 MB o 100,000 solicitudes por batch. El cuerpo se
 * envía en streaming (un archivo en memoria a la vez), así que el tope no lo
 * pone la RAM sino el tiempo de subida dentro del ciclo. Por defecto 120 MB;
 * configurable hasta 240 MB (margen bajo los 256 MB).
 */
export const LIMITE_API_BYTES_BATCH = 256 * 1024 * 1024;
export function maxBytesPorBatch(): number {
  return entero("TRANSCRIPCION_MAX_MB_POR_LOTE", 120, 16, 240) * 1024 * 1024;
}
export const MAX_SOLICITUDES_POR_BATCH = 2_000;

/** Tiempo máximo para subir un batch. Si se corta, el envío pasa a revisión manual. */
export const TIMEOUT_CREAR_BATCH_MS = 200_000;

/* ------------------------------ Ciclo ------------------------------------- */

/**
 * Presupuesto de tiempo de una sincronización (las rutas permiten 300 s).
 * No se empieza trabajo nuevo pasado este tiempo; lo pendiente queda en cola.
 */
export const PRESUPUESTO_CICLO_MS = 240_000;
/** Parte del presupuesto que puede usar la clasificación si hay transcripciones en cola. */
export const PRESUPUESTO_CLASIFICACION_MS = 120_000;

/* --------------------------- Recuperación --------------------------------- */

/** Un envío "preparando" más viejo que esto se dio por interrumpido. */
export const PREPARANDO_VENCIDO_MS = 30 * 60 * 1000;
/** Las sincronizaciones pedidas desde la pantalla no corren más seguido que esto. */
export const INTERVALO_MIN_MS = 45 * 1000;

/** Configuración completa del motor (lib/transcripcion/motor.ts). */
export function configMotorDesdeEntorno() {
  return {
    automatica: automaticaActiva(),
    modeloClasificacion: modeloClasificacion(),
    modeloImpreso: modeloImpreso(),
    modeloManuscrito: modeloManuscrito(),
    esfuerzoImpreso: esfuerzoImpreso(),
    esfuerzoManuscrito: esfuerzoManuscrito(),
    concurrencia: concurrenciaClasificacion(),
    tandaClasificacion: TANDA_CLASIFICACION,
    intentosLlamada: INTENTOS_LLAMADA,
    maxEsperaReintentoMs: MAX_ESPERA_REINTENTO_MS,
    maxIntentos: MAX_INTENTOS,
    timeoutClasificacionMs: TIMEOUT_CLASIFICACION_MS,
    timeoutCrearBatchMs: TIMEOUT_CREAR_BATCH_MS,
    maxBytesLote: maxBytesPorBatch(),
    maxSolicitudesLote: MAX_SOLICITUDES_POR_BATCH,
    candidatosPorVuelta: 500,
    maxBytesImagen: MAX_BYTES_IMAGEN,
    maxBytesPdf: MAX_BYTES_PDF,
    mimeImagen: MIME_IMAGEN_SOPORTADO,
    presupuestoCicloMs: PRESUPUESTO_CICLO_MS,
    presupuestoConciliacionMs: 90_000,
    presupuestoPendientesMs: 60_000,
    presupuestoClasificacionMs: PRESUPUESTO_CLASIFICACION_MS,
    intervaloMinMs: INTERVALO_MIN_MS,
    preparandoVencidoMs: PREPARANDO_VENCIDO_MS,
    // Subida supuesta (~1 MB/s) hasta medir la real.
    velocidadInicial: 1_000,
  };
}

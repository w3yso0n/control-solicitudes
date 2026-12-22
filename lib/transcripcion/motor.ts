/**
 * Motor de la transcripción automática: un ciclo completo con dependencias
 * inyectadas (base de datos, API, archivos, reloj). El servicio lo usa con
 * Drizzle y la API real; las pruebas, con implementaciones en memoria.
 *
 * Etapa 1, clasificación: Haiku por la API normal, en el mismo ciclo.
 * Etapa 2, transcripción: Sonnet u Opus por la Message Batches API.
 *
 * Reglas de seguridad de costo:
 * - Cada tanda o batch "reclama" sus filas con un cambio condicionado antes
 *   de llamar a la API; cada resultado solo se aplica a filas de su envío.
 * - Un batch cuya creación no se puede demostrar fallida (red, tiempo
 *   agotado, 408, 5xx o caída a medio envío) nunca se reenvía ni se asocia
 *   solo a un batch de Anthropic: pasa a "revision" sin batchId para que un
 *   administrador decida. (El custom_id es el id del documento, así que
 *   otro batch puede contener los mismos ids: no identifica un intento.)
 * - Un 404 de un batch se aísla: ese envío pasa a "revision" y el ciclo sigue
 *   con los demás.
 */

import {
  AnthropicError,
  clasificarError,
  type BatchInfo,
  type BatchResultLine,
  type MensajeRespuesta,
} from "@/lib/transcripcion/anthropic";
import {
  bytesCuerpo,
  cuerpoBatch,
  empaquetar,
  MARCA_DATOS,
  preparar,
  type SolicitudPreparada,
} from "@/lib/transcripcion/cuerpo-batch";
import {
  decidirClasificacion,
  decidirErrorLlamada,
  decidirFalloBatch,
  decidirTranscripcion,
  type DecisionClasificacion,
} from "@/lib/transcripcion/interpretar";
import { ejecutarConLimite } from "@/lib/transcripcion/pool";
import {
  ESQUEMA_CLASIFICACION,
  ESQUEMA_TRANSCRIPCION,
  SISTEMA_CLASIFICACION,
  SISTEMA_TRANSCRIPCION,
} from "@/lib/transcripcion/prompts";
import { Compuerta, conReintentos, dormir } from "@/lib/transcripcion/reintentos";

/* -------------------------------------------------------------------------- */
/* Tipos y contratos                                                          */
/* -------------------------------------------------------------------------- */

export type Etapa = "clasificacion" | "transcripcion";
export type EstadoCola = "en_cola" | "por_transcribir";

export const COLA: Record<Etapa, EstadoCola> = {
  clasificacion: "en_cola",
  transcripcion: "por_transcribir",
};
export const EN_PROCESO: Record<Etapa, "clasificando" | "transcribiendo"> = {
  clasificacion: "clasificando",
  transcripcion: "transcribiendo",
};

export type EstatusEnvio =
  | "preparando"
  | "en_proceso"
  | "revision"
  | "conciliado"
  | "fallido";

export type Envio = {
  id: string;
  etapa: Etapa;
  modo: "batch" | "sincrono";
  modelo: string;
  batchId: string | null;
  estatus: EstatusEnvio;
  solicitudes: number;
  exitosas: number;
  fallidas: number;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type Candidato = {
  filaId: string;
  documentoId: string;
  storageKey: string;
  mimeType: string;
  estatusDocumento: "pendiente" | "capturado";
  modelo: string | null;
  /** Lo que decidió la clasificación (para elegir el razonamiento). */
  tipoDocumento: "impreso" | "manuscrito" | "mixto" | null;
};

type Confianza = "alta" | "media" | "baja";

/** Cambio de estado de una fila. El repositorio lo traduce a un UPDATE. */
export type Cambio =
  /** Regresa a la cola de su etapa sin contar intento. */
  | { tipo: "devolver" }
  /** Falla temporal: cuenta intento; con `maxIntentos` pasa a error. */
  | { tipo: "transitorio"; motivo: string; maxIntentos: number }
  | {
      tipo: "manual";
      motivo: string;
      texto?: string | null;
      confianza?: Confianza | null;
      resultado?: unknown;
    }
  | { tipo: "omitida" }
  /**
   * Problema del servidor, no del documento (p. ej. el archivo no está en el
   * disco donde corre el ciclo): pasa a error para reintentarlo con el botón.
   */
  | { tipo: "error"; motivo: string }
  | {
      tipo: "clasificada";
      tipoDocumento: "impreso" | "manuscrito" | "mixto";
      modelo: string;
    }
  | { tipo: "lista"; texto: string; confianza: Confianza; resultado: unknown };

export type CambiosEnvio = Partial<
  Pick<Envio, "batchId" | "estatus" | "solicitudes" | "exitosas" | "fallidas" | "error">
> & { terminado?: boolean };

/**
 * Acceso a datos. Cada método es una sola operación condicionada (atómica en
 * la base): así se mantiene la garantía de "sin duplicados".
 */
export interface RepoTranscripcion {
  tomarCandado(minIntervaloMs: number): Promise<boolean>;
  soltarCandado(): Promise<void>;
  /** Encola (idempotente) los pendientes elegibles que no tienen fila. */
  encolarPendientesSinCola(origen: "inicial" | "automatico"): Promise<number>;
  candidatos(etapa: Etapa, modelo: string | null, limite: number): Promise<Candidato[]>;
  modelosPorTranscribir(): Promise<string[]>;
  crearEnvio(d: {
    etapa: Etapa;
    modo: "batch" | "sincrono";
    modelo: string;
    solicitudes: number;
    creadoPor: string | null;
  }): Promise<string>;
  actualizarEnvio(id: string, cambios: CambiosEnvio): Promise<void>;
  borrarEnvio(id: string): Promise<void>;
  envios(filtro: { estatus: EstatusEnvio[]; modo?: "batch" | "sincrono" }): Promise<Envio[]>;
  batchRegistrado(batchId: string): Promise<boolean>;
  /** Pasa de la cola al estado "en proceso" de este envío solo las que siguen en cola. */
  reclamar(etapa: Etapa, envioId: string, filaIds: string[]): Promise<Set<string>>;
  /** Cambia una fila solo si sigue en la cola de su etapa. */
  cambiarEnCola(etapa: Etapa, filaId: string, cambio: Cambio): Promise<boolean>;
  /** Cambia filas reclamadas por este envío (todas, o por fila o documento). */
  cambiarReclamadas(
    etapa: Etapa,
    envioId: string,
    cambio: Cambio,
    filtro?: { filaIds?: string[]; documentoId?: string },
  ): Promise<number>;
  documentosReclamados(etapa: Etapa, envioId: string): Promise<string[]>;
}

export interface ApiTranscripcion {
  crearMensaje(params: Record<string, unknown>, opts: { timeoutMs: number }): Promise<MensajeRespuesta>;
  crearBatch(
    cuerpo: { contentLength: number; stream: ReadableStream<Uint8Array> },
    opts: { timeoutMs: number },
  ): Promise<BatchInfo>;
  obtenerBatch(batchId: string, limite: number): Promise<BatchInfo>;
  leerResultados(batchId: string): AsyncIterable<BatchResultLine>;
}

export interface ArchivosTranscripcion {
  ruta(storageKey: string): string | null;
  /** Tamaño en bytes, o null si no existe. */
  tamano(ruta: string): Promise<number | null>;
  leer(ruta: string): Promise<Buffer>;
  /**
   * Opcional: versión reducida de una imagen (lado largo limitado, JPEG,
   * orientación corregida) para gastar menos tokens. null = usar la original.
   */
  reducir?(ruta: string, mime: string): Promise<{ ruta: string; tamano: number; mime: string } | null>;
}

export type ConfigMotor = {
  automatica: boolean;
  modeloClasificacion: string;
  modeloImpreso: string;
  modeloManuscrito: string;
  /** Razonamiento para impresas (en la prueba, bajo bastó). */
  esfuerzoImpreso: "low" | "medium" | "high";
  /** Razonamiento para manuscritas y mixtas (las difíciles). */
  esfuerzoManuscrito: "low" | "medium" | "high";
  concurrencia: number;
  tandaClasificacion: number;
  intentosLlamada: number;
  maxEsperaReintentoMs: number;
  maxIntentos: number;
  timeoutClasificacionMs: number;
  timeoutCrearBatchMs: number;
  maxBytesLote: number;
  maxSolicitudesLote: number;
  candidatosPorVuelta: number;
  maxBytesImagen: number;
  maxBytesPdf: number;
  mimeImagen: Set<string>;
  presupuestoCicloMs: number;
  presupuestoConciliacionMs: number;
  presupuestoPendientesMs: number;
  presupuestoClasificacionMs: number;
  intervaloMinMs: number;
  preparandoVencidoMs: number;
  velocidadInicial: number;
};

export type DepsMotor = {
  repo: RepoTranscripcion;
  api: ApiTranscripcion;
  archivos: ArchivosTranscripcion;
  config: ConfigMotor;
  reloj?: () => number;
  esperar?: (ms: number) => Promise<void>;
  log?: (mensaje: string) => void;
};

export type ResultadoCiclo = {
  ejecutada: boolean;
  /** Error que detuvo el ciclo (configuración, base de datos). Merece alerta. */
  error: string | null;
  /** Situaciones informativas (lotes por resolver, límite de velocidad...). */
  avisos: string[];
  encolados: number;
};

/* -------------------------------------------------------------------------- */
/* Ciclo                                                                      */
/* -------------------------------------------------------------------------- */

type Ciclo = {
  d: DepsMotor;
  cfg: ConfigMotor;
  ahora: () => number;
  actorId: string | null;
  fin: number;
  compuerta: Compuerta;
  error: string | null;
  avisos: string[];
  /** Deja de crear batches en este ciclo (429, lote sin confirmar...). */
  sinMasBatches: boolean;
  velocidad: number;
};

export function mensajeSeguro(error: unknown): string {
  if (error instanceof AnthropicError) return error.message.slice(0, 400);
  if (error instanceof Error) return error.message.slice(0, 400);
  return "Error desconocido";
}

function avisar(c: Ciclo, mensaje: string) {
  if (!c.avisos.includes(mensaje)) c.avisos.push(mensaje);
}

/**
 * Un ciclo: encola pendientes sin cola (si la operación automática está
 * activa), recupera envíos interrumpidos, concilia batches terminados, envía
 * lo ya clasificado, clasifica con Haiku y envía lo recién clasificado.
 * Si otro ciclo tiene el candado, no hace nada.
 */
export async function ejecutarCiclo(
  d: DepsMotor,
  opts: { actorId: string | null; respetarIntervalo?: boolean },
): Promise<ResultadoCiclo> {
  const cfg = d.config;
  const ahora = d.reloj ?? Date.now;
  const tomado = await d.repo.tomarCandado(opts.respetarIntervalo ? cfg.intervaloMinMs : 0);
  if (!tomado) return { ejecutada: false, error: null, avisos: [], encolados: 0 };

  const inicio = ahora();
  const c: Ciclo = {
    d,
    cfg,
    ahora,
    actorId: opts.actorId,
    fin: inicio + cfg.presupuestoCicloMs,
    compuerta: new Compuerta(ahora),
    error: null,
    avisos: [],
    sinMasBatches: false,
    velocidad: cfg.velocidadInicial,
  };
  let encolados = 0;

  try {
    if (cfg.automatica) {
      // Recupera lo que no se encoló al subir (falla o caída): idempotente.
      encolados = await d.repo.encolarPendientesSinCola("automatico");
    }
    await recuperarEnvios(c);
    if (!c.error) await conciliarEnvios(c, Math.min(c.fin, inicio + cfg.presupuestoConciliacionMs));
    if (!c.error) {
      await enviarTranscripciones(c, Math.min(c.fin, ahora() + cfg.presupuestoPendientesMs));
    }
    if (!c.error) {
      await clasificarAlInstante(
        c,
        Math.min(c.fin - 60_000, ahora() + cfg.presupuestoClasificacionMs),
      );
    }
    if (!c.error) await enviarTranscripciones(c, c.fin);
    return { ejecutada: true, error: c.error, avisos: c.avisos, encolados };
  } catch (error) {
    d.log?.(`[transcripcion] ciclo: ${mensajeSeguro(error)}`);
    return { ejecutada: true, error: mensajeSeguro(error), avisos: c.avisos, encolados };
  } finally {
    await d.repo.soltarCandado();
  }
}

/* -------------------------------------------------------------------------- */
/* Archivos y parámetros                                                      */
/* -------------------------------------------------------------------------- */

type ArchivoValido = { ruta: string; tamano: number; mime: string; esPdf: boolean };

async function revisarArchivo(
  c: Ciclo,
  cand: Candidato,
): Promise<ArchivoValido | { motivo: string; reintentable?: boolean }> {
  const esPdf = cand.mimeType === "application/pdf";
  if (!esPdf && !c.cfg.mimeImagen.has(cand.mimeType)) {
    return {
      motivo:
        cand.mimeType === "image/heic" || cand.mimeType === "image/heif"
          ? "Formato HEIC: la lectura automática no lo admite."
          : "Formato de archivo no admitido para lectura automática.",
    };
  }
  const ruta = c.d.archivos.ruta(cand.storageKey);
  if (!ruta) return { motivo: "Ruta de archivo inválida." };
  const tamano = await c.d.archivos.tamano(ruta);
  if (tamano === null) {
    // Puede ser temporal (carpeta equivocada, disco sin montar, ciclo corrido
    // en otra máquina): error reintentable, no captura manual.
    return { motivo: "No se encontró el archivo en el servidor.", reintentable: true };
  }
  if (tamano === 0) return { motivo: "El archivo está vacío." };

  // Imágenes: se manda una versión reducida si se puede (menos tokens).
  // El límite de tamaño se aplica a lo que de verdad se envía.
  let final = { ruta, tamano, mime: cand.mimeType };
  if (!esPdf && c.d.archivos.reducir) {
    const reducida = await c.d.archivos.reducir(ruta, cand.mimeType);
    if (reducida) final = reducida;
  }
  const limite = esPdf ? c.cfg.maxBytesPdf : c.cfg.maxBytesImagen;
  if (final.tamano > limite) {
    return {
      motivo: `Archivo demasiado grande para lectura automática (más de ${Math.round(limite / 1_000_000)} MB).`,
    };
  }
  return { ...final, esPdf };
}

function bloqueArchivo(a: ArchivoValido, data: string): Record<string, unknown> {
  return a.esPdf
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
    : { type: "image", source: { type: "base64", media_type: a.mime, data } };
}

export function paramsClasificacion(bloque: Record<string, unknown>, cfg: ConfigMotor) {
  const modelo = cfg.modeloClasificacion;
  return {
    model: modelo,
    max_tokens: 400,
    system: SISTEMA_CLASIFICACION,
    // Haiku permite apagar el razonamiento: esta etapa solo decide una etiqueta.
    ...(modelo.startsWith("claude-haiku") ? { thinking: { type: "disabled" } } : {}),
    output_config: {
      effort: "low",
      format: { type: "json_schema", schema: ESQUEMA_CLASIFICACION },
    },
    messages: [
      { role: "user", content: [bloque, { type: "text", text: "Clasifica este documento." }] },
    ],
  };
}

/** Razonamiento según el tipo; si no se sabe, el de manuscritas (el seguro). */
export function esfuerzoPara(
  tipo: Candidato["tipoDocumento"],
  cfg: ConfigMotor,
): ConfigMotor["esfuerzoImpreso"] {
  return tipo === "impreso" ? cfg.esfuerzoImpreso : cfg.esfuerzoManuscrito;
}

export function paramsTranscripcion(
  bloque: Record<string, unknown>,
  modelo: string,
  esfuerzo: ConfigMotor["esfuerzoImpreso"],
) {
  return {
    model: modelo,
    max_tokens: 16000,
    system: SISTEMA_TRANSCRIPCION,
    output_config: {
      effort: esfuerzo,
      format: { type: "json_schema", schema: ESQUEMA_TRANSCRIPCION },
    },
    messages: [
      { role: "user", content: [bloque, { type: "text", text: "Transcribe este documento." }] },
    ],
  };
}

/* -------------------------------------------------------------------------- */
/* Etapa 1: clasificación con Haiku (API normal)                              */
/* -------------------------------------------------------------------------- */

type ResultadoUno = "ok" | "fallo" | "devuelto";

async function clasificarUno(
  c: Ciclo,
  cand: Candidato,
  envioId: string,
  fin: number,
): Promise<ResultadoUno> {
  const { repo } = c.d;
  const aplicar = (cambio: Cambio) =>
    repo.cambiarReclamadas("clasificacion", envioId, cambio, { filaIds: [cand.filaId] });

  if (cand.estatusDocumento === "capturado") {
    await aplicar({ tipo: "omitida" });
    return "ok";
  }
  const archivo = await revisarArchivo(c, cand);
  if ("motivo" in archivo) {
    await aplicar(
      archivo.reintentable
        ? { tipo: "error", motivo: archivo.motivo }
        : { tipo: "manual", motivo: archivo.motivo },
    );
    return "ok";
  }

  try {
    const buffer = await c.d.archivos.leer(archivo.ruta);
    const params = paramsClasificacion(bloqueArchivo(archivo, buffer.toString("base64")), c.cfg);
    const msg = await conReintentos(
      () => c.d.api.crearMensaje(params, { timeoutMs: c.cfg.timeoutClasificacionMs }),
      clasificarError,
      {
        intentos: c.cfg.intentosLlamada,
        limite: fin,
        maxEsperaMs: c.cfg.maxEsperaReintentoMs,
        compuerta: c.compuerta,
        reloj: c.ahora,
        esperar: c.d.esperar ?? dormir,
      },
    );
    const decision = decidirClasificacion(msg, {
      impreso: c.cfg.modeloImpreso,
      manuscrito: c.cfg.modeloManuscrito,
    });
    const cambio = cambioDeClasificacion(decision, c.cfg);
    await aplicar(cambio);
    return cambio.tipo === "transitorio" ? "fallo" : "ok";
  } catch (error) {
    const dec = decidirErrorLlamada(error);
    if (dec.tipo === "config") {
      c.error = dec.motivo;
      await aplicar({ tipo: "devolver" });
      return "devuelto";
    }
    if (dec.tipo === "sin_tiempo") {
      avisar(c, "Límite de velocidad de la API: la clasificación sigue en el siguiente ciclo.");
      await aplicar({ tipo: "devolver" });
      return "devuelto";
    }
    if (dec.tipo === "manual") {
      await aplicar({ tipo: "manual", motivo: dec.motivo });
      return "fallo";
    }
    await aplicar({ tipo: "transitorio", motivo: dec.motivo, maxIntentos: c.cfg.maxIntentos });
    return "fallo";
  }
}

async function clasificarAlInstante(c: Ciclo, fin: number) {
  const { repo } = c.d;
  while (c.ahora() < fin && !c.error) {
    const lista = await repo.candidatos("clasificacion", null, c.cfg.tandaClasificacion);
    if (lista.length === 0) return;

    const envioId = await repo.crearEnvio({
      etapa: "clasificacion",
      modo: "sincrono",
      modelo: c.cfg.modeloClasificacion,
      solicitudes: lista.length,
      creadoPor: c.actorId,
    });
    const reclamadas = await repo.reclamar(
      "clasificacion",
      envioId,
      lista.map((x) => x.filaId),
    );
    const items = lista.filter((x) => reclamadas.has(x.filaId));

    const { hechos, sinIniciar } = await ejecutarConLimite(
      items,
      c.cfg.concurrencia,
      (x) => clasificarUno(c, x, envioId, fin),
      { fin, detener: () => Boolean(c.error), reloj: c.ahora },
    );
    if (sinIniciar.length > 0) {
      await repo.cambiarReclamadas(
        "clasificacion",
        envioId,
        { tipo: "devolver" },
        { filaIds: sinIniciar.map((x) => x.filaId) },
      );
    }
    const exitosas = hechos.filter((h) => h.resultado === "ok").length;
    const fallidas = hechos.filter((h) => h.resultado === "fallo").length;
    await repo.actualizarEnvio(envioId, {
      estatus: "conciliado",
      solicitudes: items.length,
      exitosas,
      fallidas,
      error: c.error,
      terminado: true,
    });
    if (exitosas + fallidas === 0) return; // nada avanzó: no insistir
  }
}

/* -------------------------------------------------------------------------- */
/* Etapa 2: transcripción por batch                                           */
/* -------------------------------------------------------------------------- */

type Preparada = SolicitudPreparada & { filaId: string };

async function prepararTranscripciones(
  c: Ciclo,
  lista: Candidato[],
  modelo: string,
): Promise<Preparada[]> {
  const listas: Preparada[] = [];
  for (const cand of lista) {
    if (cand.estatusDocumento === "capturado") {
      await c.d.repo.cambiarEnCola("transcripcion", cand.filaId, { tipo: "omitida" });
      continue;
    }
    const archivo = await revisarArchivo(c, cand);
    if ("motivo" in archivo) {
      await c.d.repo.cambiarEnCola(
        "transcripcion",
        cand.filaId,
        archivo.reintentable
          ? { tipo: "error", motivo: archivo.motivo }
          : { tipo: "manual", motivo: archivo.motivo },
      );
      continue;
    }
    listas.push({
      filaId: cand.filaId,
      ...preparar({
        custom_id: cand.documentoId,
        params: paramsTranscripcion(
          bloqueArchivo(archivo, MARCA_DATOS),
          modelo,
          esfuerzoPara(cand.tipoDocumento, c.cfg),
        ),
        archivo: { ruta: archivo.ruta, tamano: archivo.tamano },
      }),
    });
  }
  return listas;
}

/** Crea un batch para un modelo. Devuelve false si ya no debe seguir. */
async function enviarUnBatch(c: Ciclo, modelo: string, fin: number): Promise<boolean> {
  const { repo, api } = c.d;
  const restante = fin - c.ahora();
  if (restante < 30_000 || c.sinMasBatches) return false;

  const lista = await repo.candidatos("transcripcion", modelo, c.cfg.candidatosPorVuelta);
  if (lista.length === 0) return false;
  const preparadas = await prepararTranscripciones(c, lista, modelo);
  if (preparadas.length === 0) return true; // todo pasó a manual u omitida

  const porTiempo = Math.max(0, Math.floor((restante - 20_000) * c.velocidad));
  const { lote } = empaquetar(
    preparadas,
    Math.min(c.cfg.maxBytesLote, porTiempo),
    c.cfg.maxSolicitudesLote,
  );
  if (lote.length === 0) return false;
  if (lote.length === 1 && bytesCuerpo(lote) > porTiempo) return false;

  const envioId = await repo.crearEnvio({
    etapa: "transcripcion",
    modo: "batch",
    modelo,
    solicitudes: lote.length,
    creadoPor: c.actorId,
  });
  const reclamadas = await repo.reclamar(
    "transcripcion",
    envioId,
    lote.map((p) => p.filaId),
  );
  const enviar = lote.filter((p) => reclamadas.has(p.filaId));
  if (enviar.length === 0) {
    await repo.borrarEnvio(envioId);
    return true;
  }
  if (enviar.length !== lote.length) {
    await repo.actualizarEnvio(envioId, { solicitudes: enviar.length });
  }

  let fallaLocal: unknown = null;
  const inicio = c.ahora();
  const bytes = bytesCuerpo(enviar);
  const filaIds = enviar.map((p) => p.filaId);

  // 1) Crear el batch. Solo este bloque puede terminar en "no se creó".
  let batch: BatchInfo;
  try {
    batch = await api.crearBatch(
      cuerpoBatch(enviar, (ruta) => c.d.archivos.leer(ruta), (e) => {
        fallaLocal = e;
      }),
      { timeoutMs: Math.min(c.cfg.timeoutCrearBatchMs, Math.max(fin - c.ahora(), 10_000)) },
    );
  } catch (error) {
    const mensaje = mensajeSeguro(error);
    c.sinMasBatches = true;

    if (rechazoDemostrado(error, fallaLocal)) {
      // Demostrado que no se creó: las filas regresan sin contar intento.
      await repo.cambiarReclamadas("transcripcion", envioId, { tipo: "devolver" }, { filaIds });
      await repo.actualizarEnvio(envioId, {
        estatus: "fallido",
        error: fallaLocal ? `No se envió: ${mensajeSeguro(fallaLocal)}` : mensaje,
        terminado: true,
      });
      if (fallaLocal) {
        avisar(c, "Un archivo cambió o no se pudo leer al enviarlo; se reintentará en el siguiente ciclo.");
      } else if (error instanceof AnthropicError && error.status === 429) {
        if (error.esperaMs) c.compuerta.pausarHasta(c.ahora() + error.esperaMs);
        avisar(c, "Límite de velocidad al crear un lote; se reintentará en el siguiente ciclo.");
      } else {
        c.error = mensaje;
      }
      return false;
    }

    // No se puede demostrar que no se creó: ni se reenvía ni se asocia solo.
    await repo.actualizarEnvio(envioId, {
      estatus: "revision",
      error: `No se pudo confirmar si el lote se creó (${mensaje}). Resolver manualmente: reenviar puede duplicar el costo.`,
    });
    avisar(c, "Hay lotes por resolver manualmente en el panel.");
    return false;
  }

  // 2) El batch existe en Anthropic. Si guardar su id falla, nunca se liberan
  //    ni se reenvían las filas: se intenta dejarlo en revisión con el id; si
  //    eso también falla, el envío queda "preparando" con sus filas tomadas y
  //    la recuperación lo pasa a revisión (nunca a la cola).
  c.velocidad = Math.max(100, bytes / Math.max(1, c.ahora() - inicio));
  try {
    await repo.actualizarEnvio(envioId, { batchId: batch.id, estatus: "en_proceso" });
    return true;
  } catch (error) {
    c.sinMasBatches = true;
    d_log(c, `lote ${batch.id} creado pero no se pudo registrar: ${mensajeSeguro(error)}`);
    try {
      await repo.actualizarEnvio(envioId, {
        estatus: "revision",
        error: `El lote ${batch.id} se creó pero no se pudo registrar. Resolver manualmente: reenviar duplicaría el costo.`,
      });
    } catch {
      // Queda "preparando": la recuperación lo manda a revisión.
    }
    avisar(c, "Hay lotes por resolver manualmente en el panel.");
    return false;
  }
}

/**
 * ¿Está demostrado que el batch NO se creó?
 * - Falla local del cuerpo: la API recibió un cuerpo incompleto.
 * - Respuesta 4xx de Anthropic (salvo 408): la API la rechazó explícitamente.
 * Todo lo demás (red, tiempo agotado, 408, 5xx, respuesta ilegible, errores
 * inesperados) no lo demuestra.
 */
export function rechazoDemostrado(error: unknown, fallaLocal: unknown): boolean {
  if (fallaLocal) return true;
  return (
    error instanceof AnthropicError &&
    !error.incierto &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408
  );
}

async function enviarTranscripciones(c: Ciclo, fin: number) {
  const modelos = Array.from(new Set([c.cfg.modeloImpreso, c.cfg.modeloManuscrito]));
  for (const m of await c.d.repo.modelosPorTranscribir()) {
    if (!modelos.includes(m)) modelos.push(m);
  }
  for (const modelo of modelos) {
    while (!c.error && !c.sinMasBatches && (await enviarUnBatch(c, modelo, fin))) {
      // sigue mientras haya cola, tiempo y sin errores
    }
    if (c.error || c.sinMasBatches) return;
  }
}

/* -------------------------------------------------------------------------- */
/* Recuperación de envíos interrumpidos                                       */
/* -------------------------------------------------------------------------- */

/**
 * Envíos que se quedaron "preparando" (el proceso se cayó a medio camino):
 * - Tanda de Haiku: no hay batch que duplicar; sus filas regresan a la cola.
 * - Batch: pudo haberse creado. No se busca ni se reenvía: pasa a revisión
 *   manual con sus filas reclamadas.
 */
async function recuperarEnvios(c: Ciclo) {
  const { repo } = c.d;
  const ahora = c.ahora();
  for (const e of await repo.envios({ estatus: ["preparando"] })) {
    if (ahora - e.createdAt.getTime() < c.cfg.preparandoVencidoMs) continue;
    if (e.modo === "sincrono") {
      await repo.cambiarReclamadas(e.etapa, e.id, { tipo: "devolver" });
      await repo.actualizarEnvio(e.id, {
        estatus: "fallido",
        error: "Tanda interrumpida; sus documentos regresaron a la cola.",
        terminado: true,
      });
    } else {
      await repo.actualizarEnvio(e.id, {
        estatus: "revision",
        error:
          "Envío interrumpido: no se sabe si el lote se creó. Resolver manualmente: reenviar puede duplicar el costo.",
      });
      avisar(c, "Hay lotes por resolver manualmente en el panel.");
    }
  }
}

function d_log(c: Ciclo, mensaje: string) {
  c.d.log?.(`[transcripcion] ${mensaje}`);
}

/* -------------------------------------------------------------------------- */
/* Conciliación                                                               */
/* -------------------------------------------------------------------------- */

function cambioDeResultado(c: Ciclo, etapa: Etapa, linea: BatchResultLine): Cambio {
  const r = linea.result;
  if (r.type !== "succeeded") {
    const dec = decidirFalloBatch(r);
    return dec.tipo === "manual"
      ? { tipo: "manual", motivo: dec.motivo }
      : { tipo: "transitorio", motivo: dec.motivo, maxIntentos: c.cfg.maxIntentos };
  }
  if (etapa === "clasificacion") {
    return cambioDeClasificacion(
      decidirClasificacion(r.message, {
        impreso: c.cfg.modeloImpreso,
        manuscrito: c.cfg.modeloManuscrito,
      }),
      c.cfg,
    );
  }
  const dec = decidirTranscripcion(r.message);
  if (dec.tipo === "transitorio") {
    return { tipo: "transitorio", motivo: dec.motivo, maxIntentos: c.cfg.maxIntentos };
  }
  return dec.tipo === "lista"
    ? { tipo: "lista", texto: dec.texto, confianza: dec.confianza, resultado: dec.resultado }
    : {
        tipo: "manual",
        motivo: dec.motivo,
        texto: dec.texto ?? null,
        confianza: dec.confianza ?? null,
        resultado: dec.resultado ?? null,
      };
}

function cambioDeClasificacion(dec: DecisionClasificacion, cfg: ConfigMotor): Cambio {
  if (dec.tipo === "manual") return { tipo: "manual", motivo: dec.motivo };
  if (dec.tipo === "transitorio") {
    return { tipo: "transitorio", motivo: dec.motivo, maxIntentos: cfg.maxIntentos };
  }
  return { tipo: "clasificada", tipoDocumento: dec.tipoDocumento, modelo: dec.modelo };
}

/**
 * Concilia los batches terminados. Cada envío se procesa aislado: un 404 o
 * una falla de red en uno no detiene a los demás. Si se acaba el tiempo a
 * media lectura, el envío sigue "en proceso" y el siguiente ciclo lo relee
 * sin repetir lo aplicado.
 */
async function conciliarEnvios(c: Ciclo, fin: number) {
  const { repo, api } = c.d;
  const activos = await repo.envios({ estatus: ["en_proceso"], modo: "batch" });

  for (const e of activos) {
    if (!e.batchId) continue;
    if (c.ahora() >= fin) return;
    let exitosas = 0;
    let fallidas = 0;
    let completo = true;
    try {
      const info = await api.obtenerBatch(e.batchId, fin);
      if (info.processing_status !== "ended") continue;
      for await (const linea of api.leerResultados(e.batchId)) {
        const n = await repo.cambiarReclamadas(e.etapa, e.id, cambioDeResultado(c, e.etapa, linea), {
          documentoId: linea.custom_id,
        });
        if (n > 0) {
          if (linea.result.type === "succeeded") exitosas++;
          else fallidas++;
        }
        if (c.ahora() >= fin) {
          completo = false;
          break;
        }
      }
    } catch (error) {
      if (error instanceof AnthropicError && error.status === 404) {
        // Aislado: este lote ya no existe en Anthropic (borrado o resultados vencidos).
        await repo.actualizarEnvio(e.id, {
          estatus: "revision",
          error:
            "Anthropic no encuentra este lote o sus resultados (404). Resolver manualmente: reenviar puede duplicar el costo.",
        });
        avisar(c, "Hay lotes por resolver manualmente en el panel.");
        continue;
      }
      if (error instanceof AnthropicError && error.config) {
        c.error = mensajeSeguro(error);
        return;
      }
      d_log(c, `conciliar ${e.batchId}: ${mensajeSeguro(error)}`);
      avisar(c, "No se pudieron leer algunos resultados; se reintentará en el siguiente ciclo.");
      continue;
    }
    if (!completo) return;

    // Filas sin resultado (no debería pasar): regresan a la cola.
    await repo.cambiarReclamadas(e.etapa, e.id, {
      tipo: "transitorio",
      motivo: "Sin resultado en el lote.",
      maxIntentos: c.cfg.maxIntentos,
    });
    await repo.actualizarEnvio(e.id, {
      estatus: "conciliado",
      exitosas: e.exitosas + exitosas,
      fallidas: e.fallidas + fallidas,
      terminado: true,
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Resolución manual                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Un administrador resuelve un envío en revisión (creación sin confirmar o 404):
 * - reenviar: sus documentos regresan a la cola (puede duplicar el costo si
 *   el lote sí se procesó).
 * - manual: sus documentos pasan a captura manual (sin costo adicional).
 */
export async function resolverEnvioEnRevision(
  repo: RepoTranscripcion,
  envioId: string,
  decision: "reenviar" | "manual",
): Promise<{ ok: true; documentos: number } | { ok: false; error: string }> {
  const e = (await repo.envios({ estatus: ["revision"] })).find((x) => x.id === envioId);
  if (!e) return { ok: false, error: "El envío no está pendiente de resolución." };
  const documentos = await repo.cambiarReclamadas(
    e.etapa,
    e.id,
    decision === "reenviar"
      ? { tipo: "devolver" }
      : { tipo: "manual", motivo: "El lote no se pudo confirmar; capturar a mano." },
  );
  await repo.actualizarEnvio(e.id, {
    estatus: "fallido",
    error:
      decision === "reenviar"
        ? "Reenviado por un administrador (puede duplicar el costo)."
        : "Pasado a captura manual por un administrador.",
    terminado: true,
  });
  return { ok: true, documentos };
}

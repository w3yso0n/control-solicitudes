/**
 * Dobles de prueba del motor: repositorio en memoria con la misma semántica
 * condicionada que el de Postgres, API de Anthropic simulada (consume de
 * verdad el cuerpo en streaming), archivos en memoria y reloj controlado.
 * Ninguno sale a la red ni toca la base de datos.
 */
import { AnthropicError, type BatchInfo, type BatchResultLine, type MensajeRespuesta } from "@/lib/transcripcion/anthropic";
import {
  COLA,
  EN_PROCESO,
  type ApiTranscripcion,
  type ArchivosTranscripcion,
  type Cambio,
  type Candidato,
  type CambiosEnvio,
  type ConfigMotor,
  type DepsMotor,
  type Envio,
  type EstatusEnvio,
  type Etapa,
  type RepoTranscripcion,
} from "@/lib/transcripcion/motor";
import type { EstadoTranscripcion } from "@/lib/types";

export const INICIO = Date.parse("2026-12-20T12:00:00Z");

export class Reloj {
  ahora = INICIO;
  esperas: number[] = [];
  leer = () => this.ahora;
  avanzar(ms: number) {
    this.ahora += ms;
  }
  esperar = async (ms: number) => {
    this.esperas.push(ms);
    this.ahora += ms;
  };
}

/* ------------------------------- Repositorio ------------------------------ */

export type Doc = {
  id: string;
  storageKey: string;
  mimeType: string;
  estatus: "pendiente" | "capturado";
  loteCerrado: boolean;
  portal: boolean;
};

export type Fila = {
  id: string;
  documentoId: string;
  estado: EstadoTranscripcion;
  origen: "inicial" | "automatico";
  tipoDocumento: "impreso" | "manuscrito" | "mixto" | null;
  modelo: string | null;
  envioClasificacionId: string | null;
  envioTranscripcionId: string | null;
  intentos: number;
  texto: string | null;
  confianza: string | null;
  resultado: unknown;
  motivoManual: string | null;
  ultimoError: string | null;
  orden: number;
};

let secuencia = 0;
export const uuid = () => {
  secuencia++;
  return `00000000-0000-4000-8000-${String(secuencia).padStart(12, "0")}`;
};

export class RepoMemoria implements RepoTranscripcion {
  docs = new Map<string, Doc>();
  filas = new Map<string, Fila>();
  envs = new Map<string, Envio>();
  candado = { hasta: 0, ultima: null as number | null };
  /** Simula una falla de la base al actualizar un envío. */
  fallarActualizarEnvio: (cambios: CambiosEnvio) => boolean = () => false;

  constructor(private reloj: Reloj) {}

  agregarDoc(d: Partial<Doc> & { contenido?: string } = {}): Doc {
    const id = d.id ?? uuid();
    const doc: Doc = {
      id,
      storageKey: d.storageKey ?? `lotes/x/${id}.jpg`,
      mimeType: d.mimeType ?? "image/jpeg",
      estatus: d.estatus ?? "pendiente",
      loteCerrado: d.loteCerrado ?? true,
      portal: d.portal ?? false,
    };
    this.docs.set(id, doc);
    return doc;
  }

  encolar(documentoId: string, estado: EstadoTranscripcion = "en_cola", extra: Partial<Fila> = {}) {
    const f: Fila = {
      id: uuid(),
      documentoId,
      estado,
      origen: "inicial",
      tipoDocumento: null,
      modelo: null,
      envioClasificacionId: null,
      envioTranscripcionId: null,
      intentos: 0,
      texto: null,
      confianza: null,
      resultado: null,
      motivoManual: null,
      ultimoError: null,
      orden: secuencia,
      ...extra,
    };
    this.filas.set(f.id, f);
    return f;
  }

  filaDe(documentoId: string) {
    return [...this.filas.values()].find((f) => f.documentoId === documentoId);
  }

  async tomarCandado(minIntervaloMs: number) {
    const ahora = this.reloj.leer();
    if (this.candado.hasta >= ahora) return false;
    if (this.candado.ultima !== null && this.candado.ultima >= ahora - minIntervaloMs) return false;
    this.candado.hasta = ahora + 10 * 60_000;
    return true;
  }
  async soltarCandado() {
    const ahora = this.reloj.leer();
    this.candado = { hasta: ahora - 1, ultima: ahora };
  }

  async encolarPendientesSinCola(origen: "inicial" | "automatico") {
    let n = 0;
    for (const d of this.docs.values()) {
      if (d.estatus !== "pendiente" || !d.loteCerrado || d.portal) continue;
      if (this.filaDe(d.id)) continue;
      this.encolar(d.id, "en_cola", { origen });
      n++;
    }
    return n;
  }

  async candidatos(etapa: Etapa, modelo: string | null, limite: number): Promise<Candidato[]> {
    return [...this.filas.values()]
      .filter((f) => f.estado === COLA[etapa] && (!modelo || f.modelo === modelo))
      .sort((a, b) => a.orden - b.orden)
      .slice(0, limite)
      .map((f) => {
        const d = this.docs.get(f.documentoId)!;
        return {
          filaId: f.id,
          documentoId: f.documentoId,
          storageKey: d.storageKey,
          mimeType: d.mimeType,
          estatusDocumento: d.estatus,
          modelo: f.modelo,
          tipoDocumento: f.tipoDocumento,
        };
      });
  }

  async modelosPorTranscribir() {
    return [
      ...new Set(
        [...this.filas.values()]
          .filter((f) => f.estado === "por_transcribir" && f.modelo)
          .map((f) => f.modelo as string),
      ),
    ];
  }

  async crearEnvio(d: {
    etapa: Etapa;
    modo: "batch" | "sincrono";
    modelo: string;
    solicitudes: number;
    creadoPor: string | null;
  }) {
    const id = uuid();
    const t = new Date(this.reloj.leer());
    this.envs.set(id, {
      id,
      etapa: d.etapa,
      modo: d.modo,
      modelo: d.modelo,
      batchId: null,
      estatus: "preparando",
      solicitudes: d.solicitudes,
      exitosas: 0,
      fallidas: 0,
      error: null,
      createdAt: t,
      updatedAt: t,
    });
    return id;
  }

  async actualizarEnvio(id: string, cambios: CambiosEnvio) {
    if (this.fallarActualizarEnvio(cambios)) throw new Error("falla simulada de la base");
    const e = this.envs.get(id);
    if (!e) return;
    const { terminado: _t, ...resto } = cambios;
    void _t;
    if (resto.batchId) {
      for (const o of this.envs.values()) {
        if (o.id !== id && o.batchId === resto.batchId) throw new Error("batch_id duplicado (índice único)");
      }
    }
    Object.assign(e, resto, { updatedAt: new Date(this.reloj.leer()) });
  }

  async borrarEnvio(id: string) {
    this.envs.delete(id);
  }

  async envios(filtro: { estatus: EstatusEnvio[]; modo?: "batch" | "sincrono" }) {
    return [...this.envs.values()]
      .filter((e) => filtro.estatus.includes(e.estatus) && (!filtro.modo || e.modo === filtro.modo))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async batchRegistrado(batchId: string) {
    return [...this.envs.values()].some((e) => e.batchId === batchId);
  }

  private columna(etapa: Etapa): "envioClasificacionId" | "envioTranscripcionId" {
    return etapa === "clasificacion" ? "envioClasificacionId" : "envioTranscripcionId";
  }

  private aplicar(etapa: Etapa, f: Fila, cambio: Cambio) {
    const col = this.columna(etapa);
    switch (cambio.tipo) {
      case "devolver":
        f.estado = COLA[etapa];
        f[col] = null;
        break;
      case "transitorio":
        f.intentos++;
        f.estado = f.intentos >= cambio.maxIntentos ? "error" : COLA[etapa];
        f.ultimoError = cambio.motivo;
        f[col] = null;
        break;
      case "manual":
        f.estado = "manual";
        f.motivoManual = cambio.motivo;
        if (cambio.texto !== undefined) f.texto = cambio.texto;
        if (cambio.confianza !== undefined) f.confianza = cambio.confianza;
        if (cambio.resultado !== undefined) f.resultado = cambio.resultado;
        break;
      case "omitida":
        f.estado = "omitida";
        break;
      case "error":
        f.estado = "error";
        f.ultimoError = cambio.motivo;
        f[col] = null;
        break;
      case "clasificada":
        f.estado = "por_transcribir";
        f.tipoDocumento = cambio.tipoDocumento;
        f.modelo = cambio.modelo;
        f.intentos = 0;
        f.ultimoError = null;
        break;
      case "lista":
        f.estado = "lista";
        f.texto = cambio.texto;
        f.confianza = cambio.confianza;
        f.resultado = cambio.resultado;
        break;
    }
  }

  async reclamar(etapa: Etapa, envioId: string, filaIds: string[]) {
    const tomadas = new Set<string>();
    for (const id of filaIds) {
      const f = this.filas.get(id);
      if (!f || f.estado !== COLA[etapa]) continue;
      f.estado = EN_PROCESO[etapa];
      f[this.columna(etapa)] = envioId;
      tomadas.add(id);
    }
    return tomadas;
  }

  async cambiarEnCola(etapa: Etapa, filaId: string, cambio: Cambio) {
    const f = this.filas.get(filaId);
    if (!f || f.estado !== COLA[etapa]) return false;
    this.aplicar(etapa, f, cambio);
    return true;
  }

  async cambiarReclamadas(
    etapa: Etapa,
    envioId: string,
    cambio: Cambio,
    filtro?: { filaIds?: string[]; documentoId?: string },
  ) {
    let n = 0;
    for (const f of this.filas.values()) {
      if (f[this.columna(etapa)] !== envioId || f.estado !== EN_PROCESO[etapa]) continue;
      if (filtro?.filaIds && !filtro.filaIds.includes(f.id)) continue;
      if (filtro?.documentoId && f.documentoId !== filtro.documentoId) continue;
      this.aplicar(etapa, f, cambio);
      n++;
    }
    return n;
  }

  async documentosReclamados(etapa: Etapa, envioId: string) {
    return [...this.filas.values()]
      .filter((f) => f[this.columna(etapa)] === envioId && f.estado === EN_PROCESO[etapa])
      .map((f) => f.documentoId);
  }
}

/* --------------------------------- Archivos -------------------------------- */

export class ArchivosMemoria implements ArchivosTranscripcion {
  datos = new Map<string, Buffer>();
  /** Si se define, `leer` devuelve otro contenido (simula archivo cambiado). */
  alterarAlLeer: ((ruta: string, b: Buffer) => Buffer) | null = null;

  poner(storageKey: string, contenido: string | Buffer) {
    this.datos.set(`/up/${storageKey}`, Buffer.isBuffer(contenido) ? contenido : Buffer.from(contenido));
  }
  ruta(storageKey: string) {
    return storageKey.includes("..") ? null : `/up/${storageKey}`;
  }
  async tamano(ruta: string) {
    return this.datos.get(ruta)?.length ?? null;
  }
  /** Si se define, simula la reducción de imágenes (devuelve otra ruta). */
  reducir?: (ruta: string, mime: string) => Promise<{ ruta: string; tamano: number; mime: string } | null>;

  async leer(ruta: string) {
    const b = this.datos.get(ruta);
    if (!b) throw new Error("no existe");
    return this.alterarAlLeer ? this.alterarAlLeer(ruta, b) : b;
  }
}

/* ----------------------------------- API ----------------------------------- */

export const respuestaTexto = (text: string, model = "claude-haiku-5-5"): MensajeRespuesta => ({
  content: [{ type: "text", text }],
  stop_reason: "end_turn",
  model,
});

export const clasificacion = (tipo: string) =>
  respuestaTexto(JSON.stringify({ tipo, motivo: "prueba" }));

export const transcripcionOk = (texto: string, model: string) =>
  respuestaTexto(
    JSON.stringify({
      legible: true,
      confianza: "alta",
      texto,
      campos: {
        nombre: "",
        telefono: "",
        telefono_alterno: "",
        domicilio: "",
        municipio: "",
        quien_entrega: "",
        peticion_resumen: "",
      },
      dudas: [],
    }),
    model,
  );

type BatchFalso = {
  info: BatchInfo;
  /** Solicitudes recibidas (lo que el motor mandó). */
  requests: { custom_id: string; params: { model: string } }[];
  resultados: BatchResultLine[];
  noEncontrado?: boolean;
};

export const error404 = () =>
  new AnthropicError("La API respondió 404: not found", 404, "not_found_error", { config: true });
export const error503 = () =>
  new AnthropicError("La API respondió 503", 503, "api_error", { reintentable: true });
export const error429 = (esperaMs = 5000) =>
  new AnthropicError("La API respondió 429", 429, "rate_limit_error", {
    reintentable: true,
    esperaMs,
  });
export const error401 = () =>
  new AnthropicError("La API respondió 401", 401, "authentication_error", { config: true });
export const errorRed = () =>
  new AnthropicError("No se pudo conectar con la API", 0, "red", {
    reintentable: true,
    incierto: true,
  });

export class ApiFalsa implements ApiTranscripcion {
  batches = new Map<string, BatchFalso>();
  llamadasMensaje = 0;
  activas = 0;
  maxActivas = 0;
  llamadasCrearBatch = 0;
  /** Decide la respuesta de Haiku a partir del contenido del archivo. */
  responderMensaje: (contenido: string, n: number) => Promise<MensajeRespuesta> = async (contenido) =>
    clasificacion(contenido.split(":")[0]);
  /** Error que debe lanzar crearBatch en la llamada n (1-based), tras leer el cuerpo. */
  falloCrear: (n: number) => Error | null = () => null;
  /** Si es true, crea el batch y luego "pierde" la respuesta (lanza error de red). */
  perderRespuesta: (n: number) => boolean = () => false;

  constructor(private reloj: Reloj) {}

  async crearMensaje(params: Record<string, unknown>): Promise<MensajeRespuesta> {
    this.llamadasMensaje++;
    this.activas++;
    this.maxActivas = Math.max(this.maxActivas, this.activas);
    try {
      await new Promise((r) => setImmediate(r));
      const msgs = params.messages as { content: { source?: { data: string } }[] }[];
      const data = msgs[0].content[0].source?.data ?? "";
      return await this.responderMensaje(Buffer.from(data, "base64").toString("utf8"), this.llamadasMensaje);
    } finally {
      this.activas--;
    }
  }

  async crearBatch(cuerpo: { contentLength: number; stream: ReadableStream<Uint8Array> }): Promise<BatchInfo> {
    this.llamadasCrearBatch++;
    const n = this.llamadasCrearBatch;
    // Consumir el cuerpo como lo haría fetch; si el stream falla, fetch falla.
    const partes: Buffer[] = [];
    try {
      const reader = cuerpo.stream.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        partes.push(Buffer.from(value));
      }
    } catch {
      throw errorRed();
    }
    const total = Buffer.concat(partes);
    if (total.length !== cuerpo.contentLength) throw new Error("Content-Length incorrecto");
    const fallo = this.falloCrear(n);
    if (fallo) throw fallo;
    const json = JSON.parse(total.toString("utf8")) as { requests: BatchFalso["requests"] };
    const id = `msgbatch_${String(n).padStart(4, "0")}`;
    const info = this.info(id, json.requests.length, "in_progress");
    this.batches.set(id, { info, requests: json.requests, resultados: [] });
    if (this.perderRespuesta(n)) throw errorRed();
    return info;
  }

  info(id: string, total: number, estado: BatchInfo["processing_status"], creado = this.reloj.leer()): BatchInfo {
    return {
      id,
      processing_status: estado,
      request_counts: { processing: total, succeeded: 0, errored: 0, canceled: 0, expired: 0 },
      created_at: new Date(creado).toISOString(),
      ended_at: null,
      expires_at: new Date(creado + 86_400_000).toISOString(),
      results_url: null,
    };
  }

  /** Termina un batch con los resultados que diga `resultado` por custom_id. */
  terminar(id: string, resultado: (customId: string, model: string) => BatchResultLine["result"]) {
    const b = this.batches.get(id)!;
    b.info = { ...b.info, processing_status: "ended" };
    b.resultados = b.requests.map((r) => ({ custom_id: r.custom_id, result: resultado(r.custom_id, r.params.model) }));
  }

  /** Agrega otro batch en Anthropic (por ejemplo, con los mismos ids de documento). */
  agregarExterno(id: string, customIds: string[], estado: BatchInfo["processing_status"], creado: number) {
    this.batches.set(id, {
      info: this.info(id, customIds.length, estado, creado),
      requests: customIds.map((c) => ({ custom_id: c, params: { model: "otro" } })),
      resultados:
        estado === "ended"
          ? customIds.map((c) => ({ custom_id: c, result: { type: "expired" as const } }))
          : [],
    });
  }

  async obtenerBatch(id: string): Promise<BatchInfo> {
    const b = this.batches.get(id);
    if (!b || b.noEncontrado) throw error404();
    return b.info;
  }

  async *leerResultados(id: string): AsyncGenerator<BatchResultLine> {
    const b = this.batches.get(id);
    if (!b || b.noEncontrado) throw error404();
    for (const r of b.resultados) yield r;
  }
}

/* ---------------------------------- Armado --------------------------------- */

export function configPrueba(extra: Partial<ConfigMotor> = {}): ConfigMotor {
  return {
    automatica: false,
    modeloClasificacion: "claude-haiku-5-5",
    modeloImpreso: "claude-sonnet-5-5",
    modeloManuscrito: "claude-opus-5-5",
    esfuerzoImpreso: "low",
    esfuerzoManuscrito: "medium",
    concurrencia: 4,
    tandaClasificacion: 40,
    intentosLlamada: 4,
    maxEsperaReintentoMs: 60_000,
    maxIntentos: 3,
    timeoutClasificacionMs: 60_000,
    timeoutCrearBatchMs: 200_000,
    maxBytesLote: 120 * 1024 * 1024,
    maxSolicitudesLote: 2000,
    candidatosPorVuelta: 500,
    maxBytesImagen: 7_500_000,
    maxBytesPdf: 20_000_000,
    mimeImagen: new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]),
    presupuestoCicloMs: 240_000,
    presupuestoConciliacionMs: 90_000,
    presupuestoPendientesMs: 60_000,
    presupuestoClasificacionMs: 120_000,
    intervaloMinMs: 45_000,
    preparandoVencidoMs: 30 * 60_000,
    velocidadInicial: 1_000_000, // simulado: subida instantánea
    ...extra,
  };
}

export function armar(extra: Partial<ConfigMotor> = {}) {
  const reloj = new Reloj();
  const repo = new RepoMemoria(reloj);
  const api = new ApiFalsa(reloj);
  const archivos = new ArchivosMemoria();
  const deps: DepsMotor = {
    repo,
    api,
    archivos,
    config: configPrueba(extra),
    reloj: reloj.leer,
    esperar: reloj.esperar,
  };
  /** Documento pendiente con contenido "tipo:nombre" (Haiku lo "lee"). */
  const doc = (contenido: string, d: Partial<Doc> = {}) => {
    const documento = repo.agregarDoc(d);
    archivos.poner(documento.storageKey, contenido);
    return documento;
  };
  return { reloj, repo, api, archivos, deps, doc };
}

/**
 * Implementación con Drizzle/Postgres del repositorio del motor de
 * transcripción. Cada método es una sola sentencia condicionada.
 */

import { db } from "@/lib/db";
import {
  configApp,
  loteDocumentos,
  transcripcionEnvios,
  transcripcionesDocumento,
} from "@/lib/db/schema";
import {
  COLA,
  EN_PROCESO,
  type Cambio,
  type Candidato,
  type Envio,
  type Etapa,
  type RepoTranscripcion,
} from "@/lib/transcripcion/motor";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

const CLAVE_CANDADO = "transcripcion_candado";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Mayor que la duración máxima de la ruta (300 s): no expira con un ciclo vivo. */
const CANDADO_MS = 10 * 60 * 1000;

export type ValorCandado = { hasta: string; ultima: string | null };

function columnaEnvio(etapa: Etapa) {
  return etapa === "clasificacion"
    ? transcripcionesDocumento.envioClasificacionId
    : transcripcionesDocumento.envioTranscripcionId;
}

function setEnvio(etapa: Etapa, envioId: string | null) {
  return etapa === "clasificacion"
    ? { envioClasificacionId: envioId }
    : { envioTranscripcionId: envioId };
}

/** Traduce un cambio del motor a columnas. */
function setDeCambio(etapa: Etapa, cambio: Cambio): Record<string, unknown> {
  const ahora = new Date();
  switch (cambio.tipo) {
    case "devolver":
      return { estado: COLA[etapa], ...setEnvio(etapa, null), updatedAt: ahora };
    case "transitorio":
      return {
        estado: sql`case when ${transcripcionesDocumento.intentos} + 1 >= ${cambio.maxIntentos} then 'error' else ${COLA[etapa]} end`,
        intentos: sql`${transcripcionesDocumento.intentos} + 1`,
        ultimoError: cambio.motivo,
        ...setEnvio(etapa, null),
        updatedAt: ahora,
      };
    case "manual":
      return {
        estado: "manual",
        motivoManual: cambio.motivo,
        ...(cambio.texto !== undefined ? { texto: cambio.texto } : {}),
        ...(cambio.confianza !== undefined ? { confianza: cambio.confianza } : {}),
        ...(cambio.resultado !== undefined ? { resultado: cambio.resultado } : {}),
        ultimoError: null,
        updatedAt: ahora,
        terminadoEn: ahora,
      };
    case "error":
      return {
        estado: "error",
        ultimoError: cambio.motivo,
        ...setEnvio(etapa, null),
        updatedAt: ahora,
      };
    case "omitida":
      return {
        estado: "omitida",
        motivoManual: "Ya estaba capturado; no se envió.",
        updatedAt: ahora,
        terminadoEn: ahora,
      };
    case "clasificada":
      return {
        estado: "por_transcribir",
        tipoDocumento: cambio.tipoDocumento,
        modeloTranscripcion: cambio.modelo,
        // La transcripción tiene sus propios intentos.
        intentos: 0,
        ultimoError: null,
        updatedAt: ahora,
      };
    case "lista":
      return {
        estado: "lista",
        motivoManual: null,
        texto: cambio.texto,
        confianza: cambio.confianza,
        resultado: cambio.resultado,
        ultimoError: null,
        updatedAt: ahora,
        terminadoEn: ahora,
      };
  }
}

function aEnvio(row: typeof transcripcionEnvios.$inferSelect): Envio {
  return {
    id: row.id,
    etapa: row.etapa,
    modo: row.modo,
    modelo: row.modelo,
    batchId: row.batchId,
    estatus: row.estatus,
    solicitudes: row.solicitudes,
    exitosas: row.exitosas,
    fallidas: row.fallidas,
    error: row.error,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const repoDrizzle: RepoTranscripcion = {
  async tomarCandado(minIntervaloMs) {
    const ahora = new Date();
    const hasta = new Date(ahora.getTime() + CANDADO_MS).toISOString();
    const minimo = new Date(ahora.getTime() - minIntervaloMs).toISOString();
    const valor = JSON.stringify({ hasta, ultima: null });
    const filas = await db.execute(sql`
      insert into config_app (clave, valor, updated_at)
      values (${CLAVE_CANDADO}, ${valor}::jsonb, now())
      on conflict (clave) do update
        set valor = jsonb_set(config_app.valor, '{hasta}', to_jsonb(${hasta}::text)),
            updated_at = now()
        where (config_app.valor->>'hasta')::timestamptz < now()
          and coalesce((config_app.valor->>'ultima')::timestamptz, 'epoch'::timestamptz) < ${minimo}::timestamptz
      returning clave
    `);
    return filas.length > 0;
  },

  async soltarCandado() {
    const ahora = new Date().toISOString();
    const valor: ValorCandado = { hasta: ahora, ultima: ahora };
    await db
      .update(configApp)
      .set({ valor, updatedAt: new Date() })
      .where(eq(configApp.clave, CLAVE_CANDADO));
  },

  async encolarPendientesSinCola(origen) {
    // Una sola sentencia: elegibles sin fila; el índice único evita duplicados
    // aunque otra subida encole al mismo tiempo.
    const filas = await db.execute(sql`
      insert into transcripciones_documento (documento_id, estado, origen)
      select d.id, 'en_cola', ${origen}
      from lote_documentos d
      join lotes l on l.id = d.lote_id
      where d.estatus = 'pendiente'
        and l.estatus = 'cerrado'
        and l.evento_origen <> 'Portal ciudadano'
        and not exists (
          select 1 from transcripciones_documento t where t.documento_id = d.id
        )
      on conflict (documento_id) do nothing
      returning id
    `);
    return filas.length;
  },

  async candidatos(etapa, modelo, limite): Promise<Candidato[]> {
    const condiciones = [eq(transcripcionesDocumento.estado, COLA[etapa])];
    if (modelo) condiciones.push(eq(transcripcionesDocumento.modeloTranscripcion, modelo));
    return db
      .select({
        filaId: transcripcionesDocumento.id,
        documentoId: transcripcionesDocumento.documentoId,
        storageKey: loteDocumentos.storageKey,
        mimeType: loteDocumentos.mimeType,
        estatusDocumento: loteDocumentos.estatus,
        modelo: transcripcionesDocumento.modeloTranscripcion,
        tipoDocumento: transcripcionesDocumento.tipoDocumento,
      })
      .from(transcripcionesDocumento)
      .innerJoin(loteDocumentos, eq(transcripcionesDocumento.documentoId, loteDocumentos.id))
      .where(and(...condiciones))
      .orderBy(asc(transcripcionesDocumento.createdAt))
      .limit(limite);
  },

  async modelosPorTranscribir() {
    const rows = await db
      .selectDistinct({ m: transcripcionesDocumento.modeloTranscripcion })
      .from(transcripcionesDocumento)
      .where(eq(transcripcionesDocumento.estado, "por_transcribir"));
    return rows.map((r) => r.m).filter((m): m is string => Boolean(m));
  },

  async crearEnvio(d) {
    const [row] = await db
      .insert(transcripcionEnvios)
      .values({
        etapa: d.etapa,
        modo: d.modo,
        modelo: d.modelo,
        estatus: "preparando",
        solicitudes: d.solicitudes,
        creadoPor: d.creadoPor,
      })
      .returning({ id: transcripcionEnvios.id });
    return row.id;
  },

  async actualizarEnvio(id, cambios) {
    const { terminado, ...resto } = cambios;
    await db
      .update(transcripcionEnvios)
      .set({ ...resto, updatedAt: new Date(), ...(terminado ? { terminadoEn: new Date() } : {}) })
      .where(eq(transcripcionEnvios.id, id));
  },

  async borrarEnvio(id) {
    await db.delete(transcripcionEnvios).where(eq(transcripcionEnvios.id, id));
  },

  async envios(filtro) {
    const condiciones = [inArray(transcripcionEnvios.estatus, filtro.estatus)];
    if (filtro.modo) condiciones.push(eq(transcripcionEnvios.modo, filtro.modo));
    const rows = await db
      .select()
      .from(transcripcionEnvios)
      .where(and(...condiciones))
      .orderBy(asc(transcripcionEnvios.createdAt));
    return rows.map(aEnvio);
  },

  async batchRegistrado(batchId) {
    const rows = await db
      .select({ id: transcripcionEnvios.id })
      .from(transcripcionEnvios)
      .where(eq(transcripcionEnvios.batchId, batchId))
      .limit(1);
    return rows.length > 0;
  },

  async reclamar(etapa, envioId, filaIds) {
    if (filaIds.length === 0) return new Set();
    const filas = await db
      .update(transcripcionesDocumento)
      .set({ estado: EN_PROCESO[etapa], ...setEnvio(etapa, envioId), updatedAt: new Date() })
      .where(
        and(
          inArray(transcripcionesDocumento.id, filaIds),
          eq(transcripcionesDocumento.estado, COLA[etapa]),
        ),
      )
      .returning({ id: transcripcionesDocumento.id });
    return new Set(filas.map((f) => f.id));
  },

  async cambiarEnCola(etapa, filaId, cambio) {
    const filas = await db
      .update(transcripcionesDocumento)
      .set(setDeCambio(etapa, cambio))
      .where(
        and(
          eq(transcripcionesDocumento.id, filaId),
          eq(transcripcionesDocumento.estado, COLA[etapa]),
        ),
      )
      .returning({ id: transcripcionesDocumento.id });
    return filas.length > 0;
  },

  async cambiarReclamadas(etapa, envioId, cambio, filtro) {
    const condiciones = [
      eq(columnaEnvio(etapa), envioId),
      eq(transcripcionesDocumento.estado, EN_PROCESO[etapa]),
    ];
    if (filtro?.filaIds) {
      if (filtro.filaIds.length === 0) return 0;
      condiciones.push(inArray(transcripcionesDocumento.id, filtro.filaIds));
    }
    if (filtro?.documentoId) {
      // Un custom_id que no es UUID no puede ser de este envío (y rompería el cast).
      if (!UUID_RE.test(filtro.documentoId)) return 0;
      condiciones.push(eq(transcripcionesDocumento.documentoId, filtro.documentoId));
    }
    const filas = await db
      .update(transcripcionesDocumento)
      .set(setDeCambio(etapa, cambio))
      .where(and(...condiciones))
      .returning({ id: transcripcionesDocumento.id });
    return filas.length;
  },

  async documentosReclamados(etapa, envioId) {
    const rows = await db
      .select({ documentoId: transcripcionesDocumento.documentoId })
      .from(transcripcionesDocumento)
      .where(
        and(
          eq(columnaEnvio(etapa), envioId),
          eq(transcripcionesDocumento.estado, EN_PROCESO[etapa]),
        ),
      );
    return rows.map((r) => r.documentoId);
  },
};

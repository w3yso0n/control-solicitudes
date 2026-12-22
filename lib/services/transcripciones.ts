/**
 * Transcripción automática de documentos de la Bandeja con Claude.
 *
 * Fachada del servicio: conecta el motor (lib/transcripcion/motor.ts) con
 * Postgres (transcripciones-repo.ts), la API real y el disco, y agrega las
 * lecturas para la pantalla. Reglas del flujo: ver el motor y
 * docs/TRANSCRIPCION-IA.md.
 *
 * - Clasificación: Haiku por la API normal, en el mismo ciclo.
 * - Transcripción: Sonnet (impresos) u Opus (manuscritos y mixtos) por batch.
 * - Nunca escribe en peticiones ni cambia el estatus del documento.
 */

import { readFile, stat } from "node:fs/promises";
import { db } from "@/lib/db";
import {
  configApp,
  loteDocumentos,
  lotes,
  transcripcionEnvios,
  transcripcionesDocumento,
} from "@/lib/db/schema";
import { registrarAuditoria, type ActorAudit } from "@/lib/services/auditoria";
import { repoDrizzle, type ValorCandado } from "@/lib/services/transcripciones-repo";
import {
  apiConfigurada,
  crearBatch,
  crearMensaje,
  leerResultados,
  obtenerBatch,
} from "@/lib/transcripcion/anthropic";
import { automaticaActiva, configMotorDesdeEntorno } from "@/lib/transcripcion/config";
import { crearReductor } from "@/lib/transcripcion/reducir-imagen";
import {
  ejecutarCiclo,
  resolverEnvioEnRevision,
  type DepsMotor,
  type ResultadoCiclo,
} from "@/lib/transcripcion/motor";
import type {
  EnvioPorResolverDto,
  EstadoTranscripcion,
  ProblemaTranscripcionDto,
  ResumenTranscripcionDto,
  TranscripcionDocumentoDto,
} from "@/lib/types";
import { absolutePathForStorageKey } from "@/lib/uploads";
import { and, asc, count, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";

const ESTADOS: EstadoTranscripcion[] = [
  "en_cola",
  "clasificando",
  "por_transcribir",
  "transcribiendo",
  "lista",
  "manual",
  "error",
  "omitida",
];

/** Reduce fotos a 1600 px (caché temporal en disco, compartida por el proceso). */
const reductor = crearReductor();
let ultimaLimpieza = 0;

function depsReales(): DepsMotor {
  return {
    repo: repoDrizzle,
    api: { crearMensaje, crearBatch, obtenerBatch, leerResultados },
    archivos: {
      ruta: absolutePathForStorageKey,
      tamano: async (ruta) => {
        try {
          return (await stat(ruta)).size;
        } catch {
          return null;
        }
      },
      leer: (ruta) => readFile(ruta),
      reducir: (ruta) => reductor.reducir(ruta),
    },
    config: configMotorDesdeEntorno(),
    log: (m) => console.error(m),
  };
}

/* -------------------------------------------------------------------------- */
/* Acciones                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Generación completa de la cola existente (control de administrador).
 * Las ya capturadas quedan fuera. Repetirla no duplica nada.
 */
export async function generarColaCompleta(actor: ActorAudit) {
  const encolados = await repoDrizzle.encolarPendientesSinCola("inicial");
  await registrarAuditoria({
    actor,
    accion: "transcripcion",
    entidad: "transcripcion",
    detalle: `Inició la transcripción automática de la cola existente: ${encolados} documentos encolados.`,
    despues: { encolados },
  });
  return { encolados };
}

/**
 * Al subir un lote (solo con TRANSCRIPCION_AUTOMATICA=true). Nunca lanza: si
 * falla o el servidor se cae antes de llegar aquí, el siguiente ciclo con la
 * operación automática activa encola los pendientes que quedaron sin cola.
 */
export async function encolarDocumentosNuevos(documentoIds: string[]) {
  if (!automaticaActiva() || documentoIds.length === 0) return;
  try {
    await db
      .insert(transcripcionesDocumento)
      .values(
        documentoIds.map((id) => ({
          documentoId: id,
          estado: "en_cola" as const,
          origen: "automatico" as const,
        })),
      )
      .onConflictDoNothing({ target: transcripcionesDocumento.documentoId });
  } catch (error) {
    console.error(
      "[transcripcion] no se pudieron encolar documentos nuevos (el siguiente ciclo los recupera):",
      error instanceof Error ? error.message : error,
    );
  }
}

/** Los que terminaron en error vuelven a su etapa, con intentos en cero. */
export async function reintentarErrores(actor: ActorAudit) {
  const filas = await db
    .update(transcripcionesDocumento)
    .set({
      estado: sql`case when ${transcripcionesDocumento.tipoDocumento} is not null and ${transcripcionesDocumento.modeloTranscripcion} is not null then 'por_transcribir' else 'en_cola' end`,
      intentos: 0,
      ultimoError: null,
      envioClasificacionId: sql`case when ${transcripcionesDocumento.tipoDocumento} is not null then ${transcripcionesDocumento.envioClasificacionId} else null end`,
      envioTranscripcionId: null,
      updatedAt: new Date(),
    })
    .where(eq(transcripcionesDocumento.estado, "error"))
    .returning({ id: transcripcionesDocumento.id });

  if (filas.length > 0) {
    await registrarAuditoria({
      actor,
      accion: "transcripcion",
      entidad: "transcripcion",
      detalle: `Reintentó ${filas.length} transcripciones con error.`,
      despues: { reintentos: filas.length },
    });
  }
  return { reintentos: filas.length };
}

/** Resolución manual de un envío en revisión (lote sin confirmar o 404). */
export async function resolverEnvio(
  actor: ActorAudit,
  envioId: string,
  decision: "reenviar" | "manual",
) {
  const r = await resolverEnvioEnRevision(repoDrizzle, envioId, decision);
  if (r.ok) {
    await registrarAuditoria({
      actor,
      accion: "transcripcion",
      entidad: "transcripcion_envio",
      entidadId: envioId,
      detalle:
        decision === "reenviar"
          ? `Reenvió ${r.documentos} documentos de un lote sin confirmar (puede duplicar el costo).`
          : `Pasó a captura manual ${r.documentos} documentos de un lote sin confirmar.`,
      despues: { decision, documentos: r.documentos },
    });
  }
  return r;
}

/**
 * Un ciclo del motor. Seguro de llamar seguido: si otro está corriendo, no
 * hace nada. `error` merece alerta; `avisos` son informativos.
 */
export async function sincronizarTranscripciones(opts: {
  actorId: string | null;
  respetarIntervalo?: boolean;
}): Promise<ResultadoCiclo> {
  if (!apiConfigurada()) {
    return {
      ejecutada: false,
      error: "Falta configurar ANTHROPIC_API_KEY en el servidor.",
      avisos: [],
      encolados: 0,
    };
  }
  // Limpieza de la caché de fotos reducidas, como mucho una vez por hora.
  if (Date.now() - ultimaLimpieza > 60 * 60 * 1000) {
    ultimaLimpieza = Date.now();
    void reductor.limpiar();
  }
  return ejecutarCiclo(depsReales(), opts);
}

/* -------------------------------------------------------------------------- */
/* Lecturas                                                                   */
/* -------------------------------------------------------------------------- */

async function ultimaSincronizacion(): Promise<string | null> {
  const rows = await db
    .select({ valor: configApp.valor })
    .from(configApp)
    .where(eq(configApp.clave, "transcripcion_candado"))
    .limit(1);
  const v = rows[0]?.valor as Partial<ValorCandado> | undefined;
  return typeof v?.ultima === "string" ? v.ultima : null;
}

export async function resumenTranscripciones(): Promise<ResumenTranscripcionDto> {
  const conteosRows = await db
    .select({ estado: transcripcionesDocumento.estado, n: count() })
    .from(transcripcionesDocumento)
    .groupBy(transcripcionesDocumento.estado);
  const conteos = Object.fromEntries(ESTADOS.map((e) => [e, 0])) as Record<
    EstadoTranscripcion,
    number
  >;
  for (const r of conteosRows) conteos[r.estado] = Number(r.n);

  const sinFila = await db
    .select({ estatus: loteDocumentos.estatus, n: count() })
    .from(loteDocumentos)
    .innerJoin(lotes, eq(loteDocumentos.loteId, lotes.id))
    .leftJoin(
      transcripcionesDocumento,
      eq(transcripcionesDocumento.documentoId, loteDocumentos.id),
    )
    .where(
      and(
        eq(lotes.estatus, "cerrado"),
        ne(lotes.eventoOrigen, "Portal ciudadano"),
        isNull(transcripcionesDocumento.id),
      ),
    )
    .groupBy(loteDocumentos.estatus);
  const porGenerar = Number(sinFila.find((r) => r.estatus === "pendiente")?.n ?? 0);
  const capturadasExcluidas = Number(
    sinFila.find((r) => r.estatus === "capturado")?.n ?? 0,
  );

  // Los "en revisión" no cuentan como actividad: no se resuelven solos.
  const [activos] = await db
    .select({ n: count() })
    .from(transcripcionEnvios)
    .where(inArray(transcripcionEnvios.estatus, ["en_proceso", "preparando"]));

  const revision = await db
    .select()
    .from(transcripcionEnvios)
    .where(eq(transcripcionEnvios.estatus, "revision"))
    .orderBy(asc(transcripcionEnvios.createdAt))
    .limit(20);
  const docsRevision = revision.length
    ? await db
        .select({ envio: transcripcionesDocumento.envioTranscripcionId, n: count() })
        .from(transcripcionesDocumento)
        .where(
          and(
            inArray(
              transcripcionesDocumento.envioTranscripcionId,
              revision.map((r) => r.id),
            ),
            eq(transcripcionesDocumento.estado, "transcribiendo"),
          ),
        )
        .groupBy(transcripcionesDocumento.envioTranscripcionId)
    : [];
  const porResolver: EnvioPorResolverDto[] = revision.map((r) => ({
    id: r.id,
    modelo: r.modelo,
    documentos: Number(docsRevision.find((d) => d.envio === r.id)?.n ?? 0),
    batchId: r.batchId,
    motivo: r.error ?? "Lote sin confirmar.",
    creadoEn: r.createdAt.toISOString(),
  }));

  const problemasRows = await db
    .select({
      documentoId: transcripcionesDocumento.documentoId,
      loteId: loteDocumentos.loteId,
      nombreArchivo: loteDocumentos.nombreArchivo,
      estado: transcripcionesDocumento.estado,
      motivoManual: transcripcionesDocumento.motivoManual,
      ultimoError: transcripcionesDocumento.ultimoError,
    })
    .from(transcripcionesDocumento)
    .innerJoin(loteDocumentos, eq(transcripcionesDocumento.documentoId, loteDocumentos.id))
    .where(
      and(
        inArray(transcripcionesDocumento.estado, ["manual", "error"]),
        eq(loteDocumentos.estatus, "pendiente"),
      ),
    )
    .orderBy(desc(transcripcionesDocumento.updatedAt))
    .limit(8);

  const problemas: ProblemaTranscripcionDto[] = problemasRows.map((p) => ({
    documentoId: p.documentoId,
    loteId: p.loteId,
    nombreArchivo: p.nombreArchivo,
    estado: p.estado === "error" ? "error" : "manual",
    motivo:
      (p.estado === "error" ? p.ultimoError : p.motivoManual) ??
      (p.estado === "error" ? "Falló varias veces." : "Capturar a mano."),
  }));

  return {
    configurada: apiConfigurada(),
    automatica: automaticaActiva(),
    conteos,
    porGenerar,
    capturadasExcluidas,
    enviosActivos: Number(activos?.n ?? 0),
    ultimaSincronizacion: await ultimaSincronizacion(),
    problemas,
    porResolver,
  };
}

export async function transcripcionDeDocumento(
  documentoId: string,
): Promise<TranscripcionDocumentoDto | null> {
  const rows = await db
    .select()
    .from(transcripcionesDocumento)
    .where(eq(transcripcionesDocumento.documentoId, documentoId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const resultado = (row.resultado ?? null) as {
    campos?: Record<string, string>;
    dudas?: string[];
  } | null;
  const c = resultado?.campos;
  return {
    documentoId: row.documentoId,
    estado: row.estado,
    tipoDocumento: row.tipoDocumento,
    confianza: row.confianza,
    texto: row.texto,
    campos: c
      ? {
          nombre: c.nombre ?? "",
          telefono: c.telefono ?? "",
          telefonoAlterno: c.telefono_alterno ?? "",
          domicilio: c.domicilio ?? "",
          municipio: c.municipio ?? "",
          quienEntrega: c.quien_entrega ?? "",
          peticionResumen: c.peticion_resumen ?? "",
        }
      : null,
    dudas: Array.isArray(resultado?.dudas) ? resultado.dudas : [],
    motivoManual: row.motivoManual,
    actualizadoEn: row.updatedAt.toISOString(),
  };
}

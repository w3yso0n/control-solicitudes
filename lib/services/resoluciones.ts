import { db } from "@/lib/db";
import { auditoria, peticiones } from "@/lib/db/schema";
import {
  esGestionable,
  puedeEditarEvidencia,
  puedeMarcarCumplida,
} from "@/lib/cumplimiento";
import { hoyIso } from "@/lib/fechas-caso";
import { registrarAuditoria } from "@/lib/services/auditoria";
import { actorDe } from "@/lib/services/cumplimientos";
import { getPeticionConsultaById } from "@/lib/services/peticiones";
import type { PeticionConsultaDto } from "@/lib/types";
import {
  claveEvidencia,
  publicUploadUrl,
  removeUploadByStorageKey,
} from "@/lib/uploads";
import { validarCumplida } from "@/lib/validar-cumplida";
import { and, asc, eq } from "drizzle-orm";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Falla = { error: string; status: 400 | 404 | 409 };

export type MovimientoDto = {
  id: string;
  fecha: string;
  accion: string;
  detalle: string;
  actor: string | null;
};

/** Movimientos de una petición (Auditoría), del más viejo al más nuevo. */
export async function historialPeticion(
  peticionId: string,
): Promise<MovimientoDto[] | null> {
  if (!UUID_RE.test(peticionId)) return null;
  const rows = await db
    .select()
    .from(auditoria)
    .where(
      and(eq(auditoria.entidad, "peticion"), eq(auditoria.entidadId, peticionId)),
    )
    .orderBy(asc(auditoria.createdAt))
    .limit(200);
  return rows.map((r) => ({
    id: r.id,
    fecha: r.createdAt.toISOString(),
    accion: r.accion,
    detalle: r.detalle,
    actor: r.actorNombre?.trim() || r.actorEmail || null,
  }));
}

async function peticionPorId(peticionId: string) {
  if (!UUID_RE.test(peticionId)) return null;
  const rows = await db
    .select()
    .from(peticiones)
    .where(eq(peticiones.id, peticionId))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Marca una petición pendiente como cumplida, en un solo paso.
 * La evidencia se sube antes, aparte (un archivo por petición HTTP).
 */
export async function marcarCumplida(
  userId: string,
  peticionId: string,
  input: { fecha: string; descripcion: string; resueltoPor: string },
): Promise<Falla | { peticion: PeticionConsultaDto }> {
  const row = await peticionPorId(peticionId);
  if (!row) return { error: "Petición no encontrada", status: 404 };
  if (!esGestionable(row)) {
    return {
      error: "Las estructurales no entran al pipeline de campaña",
      status: 400,
    };
  }
  if (!puedeMarcarCumplida(row)) {
    return { error: "Esta petición ya está cerrada", status: 409 };
  }

  const validacion = validarCumplida(input, hoyIso());
  if ("error" in validacion) return { error: validacion.error, status: 400 };
  const { fecha, descripcion, resueltoPor } = validacion.datos;

  // Condiciona al estatus leído: si alguien la cerró en paralelo, no se pisa.
  const actualizadas = await db
    .update(peticiones)
    .set({
      estatus: "cumplida",
      fechaCumplimiento: fecha,
      descripcionCumplimiento: descripcion,
      resueltoPor,
      cerradoPor: userId,
      updatedAt: new Date(),
    })
    .where(and(eq(peticiones.id, peticionId), eq(peticiones.estatus, row.estatus)))
    .returning({ id: peticiones.id });
  if (actualizadas.length === 0) {
    return {
      error: "Alguien más actualizó esta petición. Recarga e intenta de nuevo.",
      status: 409,
    };
  }

  const actualizada = await getPeticionConsultaById(peticionId);
  if (!actualizada) return { error: "Petición no encontrada", status: 404 };

  await registrarAuditoria({
    actor: await actorDe(userId),
    accion: "estatus",
    entidad: "peticion",
    entidadId: peticionId,
    folio: actualizada.folio,
    detalle: `Marcó como cumplida (resolvió: ${resueltoPor})`,
    antes: { estatus: row.estatus },
    despues: { estatus: "cumplida", resueltoPor },
  });
  return { peticion: actualizada };
}

export async function agregarEvidenciaResolucion(
  userId: string,
  peticionId: string,
  storageKey: string,
): Promise<Falla | { urls: string[] }> {
  const row = await peticionPorId(peticionId);
  if (!row) return { error: "Petición no encontrada", status: 404 };
  if (!puedeEditarEvidencia(row)) {
    return { error: "Esta petición no admite evidencia", status: 400 };
  }
  const actuales = Array.isArray(row.evidenciaUrls) ? row.evidenciaUrls : [];
  const siguiente = [...actuales, storageKey];
  await db
    .update(peticiones)
    .set({ evidenciaUrls: siguiente, updatedAt: new Date() })
    .where(eq(peticiones.id, peticionId));
  await registrarAuditoria({
    actor: await actorDe(userId),
    accion: "evidencia",
    entidad: "peticion",
    entidadId: peticionId,
    folio: row.folio,
    detalle: `Adjuntó evidencia (${siguiente.length})`,
  });
  return { urls: siguiente.map((item) => publicUploadUrl(claveEvidencia(item))) };
}

export async function quitarEvidenciaResolucion(
  userId: string,
  peticionId: string,
  url: string,
): Promise<Falla | { urls: string[] }> {
  const objetivo = claveEvidencia(url);
  if (!objetivo) return { error: "Evidencia inválida", status: 400 };
  const row = await peticionPorId(peticionId);
  if (!row) return { error: "Petición no encontrada", status: 404 };
  if (!puedeEditarEvidencia(row)) {
    return { error: "Esta petición no admite cambios de evidencia", status: 400 };
  }

  const actuales = Array.isArray(row.evidenciaUrls) ? row.evidenciaUrls : [];
  const quitada = actuales.find((item) => claveEvidencia(item) === objetivo);
  if (!quitada) return { error: "Esa evidencia ya no está adjunta", status: 404 };

  const siguiente = actuales.filter((item) => claveEvidencia(item) !== objetivo);
  await db
    .update(peticiones)
    .set({ evidenciaUrls: siguiente, updatedAt: new Date() })
    .where(eq(peticiones.id, peticionId));

  const storageKey = claveEvidencia(quitada);
  if (storageKey.startsWith("cumplimientos/")) {
    await removeUploadByStorageKey(storageKey);
  }

  await registrarAuditoria({
    actor: await actorDe(userId),
    accion: "evidencia",
    entidad: "peticion",
    entidadId: peticionId,
    folio: row.folio,
    detalle: `Quitó evidencia (${siguiente.length})`,
  });
  return { urls: siguiente.map((item) => publicUploadUrl(claveEvidencia(item))) };
}

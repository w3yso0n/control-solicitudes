import { db } from "@/lib/db";
import { peticiones, users } from "@/lib/db/schema";
import { registrarAuditoria } from "@/lib/services/auditoria";
import { getPeticionConsultaById } from "@/lib/services/peticiones";
import type { Complejidad, EstatusPeticion, PeticionConsultaDto } from "@/lib/types";
import { and, eq, inArray } from "drizzle-orm";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;



export async function listarOperadores() {
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
    })
    .from(users)
    .where(eq(users.activo, true));
  return rows
    .filter((u) => u.role === "operador" || u.role === "admin")
    .map((u) => ({
      id: u.id,
      email: u.email,
      displayName: u.displayName,
    }));
}

export async function actorDe(userId: string) {
  const rows = await db
    .select({ email: users.email, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return {
    id: userId,
    email: rows[0]?.email ?? null,
    displayName: rows[0]?.displayName ?? null,
  };
}

export async function asignarOperador(
  actorId: string,
  peticionIds: string[],
  operadorId: string,
): Promise<{ error: string; status: 400 } | { actualizadas: number }> {
  const ids = peticionIds.filter((id) => UUID_RE.test(id));
  if (ids.length === 0) return { error: "Selecciona al menos una petición", status: 400 };
  if (!UUID_RE.test(operadorId)) return { error: "Operador inválido", status: 400 };

  const ops = await db.select({ id: users.id, role: users.role, activo: users.activo }).from(users).where(eq(users.id, operadorId)).limit(1);
  if (!ops[0] || (ops[0].role !== "operador" && ops[0].role !== "admin")) {
    return { error: "El usuario no es operador", status: 400 };
  }
  if (!ops[0].activo) {
    return { error: "El operador está inactivo", status: 400 };
  }

  await db
    .update(peticiones)
    .set({ responsableAsignado: operadorId, updatedAt: new Date() })
    .where(
      and(
        inArray(peticiones.id, ids),
        inArray(peticiones.complejidad, ["simple", "media"]),
      ),
    );
  await registrarAuditoria({
    actor: await actorDe(actorId),
    accion: "asignacion",
    entidad: "peticion",
    detalle: `Asignó ${ids.length} petición(es) al operador ${operadorId}`,
    despues: { peticionIds: ids, operadorId },
  });
  return { actualizadas: ids.length };
}

export async function reclasificarComplejidad(
  userId: string,
  peticionId: string,
  complejidad: Complejidad,
): Promise<{ error: string; status: 400 | 404 } | { peticion: PeticionConsultaDto }> {
  if (!UUID_RE.test(peticionId)) return { error: "ID inválido", status: 400 };
  if (!["simple", "media", "estructural"].includes(complejidad)) {
    return { error: "Complejidad inválida", status: 400 };
  }
  const rows = await db.select().from(peticiones).where(eq(peticiones.id, peticionId)).limit(1);
  const row = rows[0];
  if (!row) return { error: "Petición no encontrada", status: 404 };

  const estatus: EstatusPeticion =
    complejidad === "estructural"
      ? "compromiso_gobierno"
      : row.estatus === "compromiso_gobierno"
        ? "recibida"
        : row.estatus;

  await db
    .update(peticiones)
    .set({ complejidad, estatus, updatedAt: new Date() })
    .where(eq(peticiones.id, peticionId));

  const actualizada = await getPeticionConsultaById(peticionId);
  if (!actualizada) return { error: "Petición no encontrada", status: 404 };
  await registrarAuditoria({
    actor: await actorDe(userId),
    accion: "complejidad",
    entidad: "peticion",
    entidadId: peticionId,
    folio: actualizada.folio,
    detalle: `Reclasificó de ${row.complejidad} a ${complejidad}`,
    antes: { complejidad: row.complejidad, estatus: row.estatus },
    despues: { complejidad, estatus },
  });
  return { peticion: actualizada };
}

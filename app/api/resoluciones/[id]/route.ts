import {
  getCurrentUser,
  puedeConsultar,
  puedeResolver,
  requireResolucion,
} from "@/lib/auth";
import { getPeticionConsultaById } from "@/lib/services/peticiones";
import { historialPeticion, marcarCumplida } from "@/lib/services/resoluciones";
import { NextRequest, NextResponse } from "next/server";

/**
 * Caso completo para el panel: petición + movimientos (Auditoría).
 * Lectura: roles de consulta (la candidata también ve el avance) y quien
 * puede resolver (Territorio lo abre desde la app para subir evidencia).
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 });
    }
    if (!puedeConsultar(user.role) && !puedeResolver(user.role)) {
      return NextResponse.json({ error: "No autorizado" }, { status: 403 });
    }
    const id = (await params).id;
    const [peticion, historial] = await Promise.all([
      getPeticionConsultaById(id),
      historialPeticion(id),
    ]);
    if (!peticion) {
      return NextResponse.json({ error: "Petición no encontrada" }, { status: 404 });
    }
    return NextResponse.json({ peticion, historial: historial ?? [] });
  } catch (error) {
    console.error("[API] GET /api/resoluciones/[id]:", error);
    return NextResponse.json(
      { error: "Error al obtener el caso" },
      { status: 500 },
    );
  }
}

/** Marca la petición como cumplida, en un solo paso. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const authz = await requireResolucion();
    if ("error" in authz) {
      return NextResponse.json({ error: authz.error }, { status: authz.status });
    }
    const id = (await params).id;
    const body = (await request.json()) as Record<string, unknown>;
    const texto = (v: unknown) => (typeof v === "string" ? v : "");

    const result = await marcarCumplida(authz.user.id, id, {
      fecha: texto(body.fecha),
      descripcion: texto(body.descripcion),
      resueltoPor: texto(body.resueltoPor),
    });
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ success: true, peticion: result.peticion });
  } catch (error) {
    console.error("[API] POST /api/resoluciones/[id]:", error);
    return NextResponse.json(
      { error: "Error al marcar como cumplida" },
      { status: 500 },
    );
  }
}

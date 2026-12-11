import { requireOperador } from "@/lib/auth";
import { reclasificarComplejidad } from "@/lib/services/cumplimientos";
import type { Complejidad } from "@/lib/types";
import { NextRequest, NextResponse } from "next/server";

/**
 * Acciones de operador sobre una petición. Marcar cumplida y la evidencia
 * viven en /api/resoluciones/[id].
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const authz = await requireOperador();
    if ("error" in authz) {
      return NextResponse.json({ error: authz.error }, { status: authz.status });
    }

    const id = (await params).id;
    const body = (await request.json()) as Record<string, unknown>;
    const accion = typeof body.accion === "string" ? body.accion : "";

    if (accion !== "reclasificar") {
      return NextResponse.json({ error: "Acción no válida" }, { status: 400 });
    }

    const result = await reclasificarComplejidad(
      authz.user.id,
      id,
      (typeof body.complejidad === "string" ? body.complejidad : "") as Complejidad,
    );
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ success: true, peticion: result.peticion });
  } catch (error) {
    console.error("[API] POST /api/cumplimientos/[id]:", error);
    return NextResponse.json(
      { error: "Error al actualizar la petición" },
      { status: 500 },
    );
  }
}

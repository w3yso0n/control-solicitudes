import { getCurrentUser, puedeConsultar, puedeResolver } from "@/lib/auth";
import { listPeticiones } from "@/lib/services/peticiones";
import { NextResponse } from "next/server";

export async function GET() {
  try {
    // También la usa la pantalla Resoluciones (Territorio incluido) para buscar.
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 });
    }
    if (!puedeConsultar(user.role) && !puedeResolver(user.role)) {
      return NextResponse.json({ error: "No autorizado" }, { status: 403 });
    }

    const rows = await listPeticiones();
    return NextResponse.json(rows);
  } catch (error) {
    console.error("[API] GET /api/peticiones:", error);
    return NextResponse.json(
      { error: "Error al obtener peticiones" },
      { status: 500 },
    );
  }
}

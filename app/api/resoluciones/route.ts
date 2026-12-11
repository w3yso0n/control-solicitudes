import { requireResolucion } from "@/lib/auth";
import { buscarPeticiones, indexarPeticiones } from "@/lib/busqueda-peticion";
import { CATEGORIA_POR_ID } from "@/lib/catalogos";
import { esPendientePipeline } from "@/lib/cumplimiento";
import { nombreMunicipio } from "@/lib/lote-titulo";
import { listPeticiones } from "@/lib/services/peticiones";
import { NextRequest, NextResponse } from "next/server";

/** Máximo de resultados por búsqueda (el teléfono no necesita más). */
const LIMITE = 50;

/**
 * Búsqueda ligera de casos para la app móvil (Resoluciones): solo lo que
 * pinta la lista. El detalle se pide a /api/resoluciones/[id].
 * ?q=texto&vista=todas|pendientes|cumplidas
 */
export async function GET(request: NextRequest) {
  try {
    const authz = await requireResolucion();
    if ("error" in authz) {
      return NextResponse.json({ error: authz.error }, { status: authz.status });
    }

    const q = request.nextUrl.searchParams.get("q") ?? "";
    const vista = request.nextUrl.searchParams.get("vista") ?? "todas";

    const todas = await listPeticiones();
    let encontradas = buscarPeticiones(indexarPeticiones(todas), q);
    if (vista === "pendientes") {
      encontradas = encontradas
        .filter((p) => esPendientePipeline(p))
        .sort((a, b) => a.fechaCaptura.localeCompare(b.fechaCaptura));
    } else if (vista === "cumplidas") {
      encontradas = encontradas.filter((p) => p.estatus === "cumplida");
    }

    return NextResponse.json({
      total: encontradas.length,
      items: encontradas.slice(0, LIMITE).map((p) => ({
        id: p.id,
        folio: p.folio,
        ciudadanoNombre: p.ciudadanoNombre,
        municipio: nombreMunicipio(p.cveMun),
        categoria: CATEGORIA_POR_ID[p.categoriaId]?.nombre ?? "",
        descripcion: p.descripcion.slice(0, 160),
        estatus: p.estatus,
        pendiente: esPendientePipeline(p),
        fechaCaptura: p.fechaCaptura,
        fechaCumplimiento: p.fechaCumplimiento,
      })),
    });
  } catch (error) {
    console.error("[API] GET /api/resoluciones:", error);
    return NextResponse.json({ error: "Error al buscar casos" }, { status: 500 });
  }
}

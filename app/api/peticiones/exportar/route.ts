import { requireConsulta } from "@/lib/auth";
import {
  ALCANCES,
  CATEGORIA_POR_ID,
  COLONIA_POR_ID,
  COMPLEJIDADES,
  ESTATUS_PETICION,
  ORIGENES_CAPTURA,
  RELACIONES_REMITENTE,
  TIPOS_PETICION,
  URGENCIAS,
} from "@/lib/catalogos";
import { db } from "@/lib/db";
import { peticiones } from "@/lib/db/schema";
import { nombreZona } from "@/lib/geo";
import { nombreMunicipio } from "@/lib/lote-titulo";
import { listPeticiones } from "@/lib/services/peticiones";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import * as XLSX from "xlsx";

/** Límite de caracteres por celda en Excel. */
const MAX_CELDA = 32_000;

function etiqueta(
  lista: ReadonlyArray<{ id: string; nombre: string }>,
  id: string | null | undefined,
): string {
  if (!id) return "";
  return lista.find((x) => x.id === id)?.nombre ?? id;
}

function texto(value: string | null | undefined): string {
  const v = (value ?? "").trim();
  return v.length > MAX_CELDA ? `${v.slice(0, MAX_CELDA)}…` : v;
}

function numero(value: string | null | undefined): number | string {
  if (!value) return "";
  const n = Number(value);
  return Number.isFinite(n) ? n : value;
}

const fmtFecha = new Intl.DateTimeFormat("es-MX", {
  timeZone: "America/Mexico_City",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export async function GET() {
  try {
    const authz = await requireConsulta();
    if ("error" in authz) {
      return NextResponse.json({ error: authz.error }, { status: authz.status });
    }

    const [rows, duplicados] = await Promise.all([
      listPeticiones(),
      db
        .select({ id: peticiones.id })
        .from(peticiones)
        .where(eq(peticiones.marcaDuplicado, true)),
    ]);
    const idsDuplicados = new Set(duplicados.map((d) => d.id));

    const filas = rows.map((p) => ({
      Folio: p.folio,
      "Fecha captura": fmtFecha.format(new Date(p.fechaCaptura)),
      "Fecha entrega": p.fechaEntrega,
      "Evento origen": texto(p.eventoOrigen),
      "Origen captura": etiqueta(ORIGENES_CAPTURA, p.origenCaptura),
      "CVE municipio": p.cveMun,
      Municipio: nombreMunicipio(p.cveMun),
      Colonia: p.coloniaId ? (COLONIA_POR_ID[p.coloniaId]?.nombre ?? "") : "",
      Ubicación: texto(p.ubicacionLabel),
      "Localidad INEGI": texto(p.localidadInegi),
      Lat: numero(p.lat),
      Lng: numero(p.lng),
      "Distrito local": p.distritoLocal
        ? nombreZona(p.distritoLocal, "local")
        : "",
      "Distrito federal": p.distritoFederal
        ? nombreZona(p.distritoFederal, "federal")
        : "",
      Ciudadano: texto(p.ciudadanoNombre),
      Domicilio: texto(p.ciudadanoDomicilio),
      Teléfono: p.ciudadanoTelefono ?? "",
      Remitente: texto(p.remitenteNombre),
      "Teléfono remitente": p.remitenteTelefono ?? "",
      "Relación remitente":
        p.remitenteRelacion === "grupo"
          ? "Grupo"
          : etiqueta(RELACIONES_REMITENTE, p.remitenteRelacion),
      Firmantes: p.firmantes ?? "",
      Categoría: CATEGORIA_POR_ID[p.categoriaId]?.nombre ?? p.categoriaId,
      Subcategorías: p.subcategorias.join("; "),
      Tipo: etiqueta(TIPOS_PETICION, p.tipo),
      Urgencia: etiqueta(URGENCIAS, p.urgencia),
      Alcance: etiqueta(ALCANCES, p.alcance),
      Complejidad: etiqueta(COMPLEJIDADES, p.complejidad),
      Estatus: etiqueta(ESTATUS_PETICION, p.estatus),
      "Posible duplicado": idsDuplicados.has(p.id) ? "Sí" : "No",
      Descripción: texto(p.descripcion),
      Transcripción: texto(p.transcripcion),
      Responsable: texto(p.responsableNombre),
      "Fecha cumplimiento": p.fechaCumplimiento ?? "",
      "Descripción cumplimiento": texto(p.descripcionCumplimiento),
      "Resuelto por": texto(p.resueltoPor),
      "Motivo no procede": texto(p.motivoNoProcede),
      Capturista: texto(p.capturistaNombre) || p.capturistaEmail,
      "Subido por": texto(p.subidaPorNombre) || (p.subidaPorEmail ?? ""),
    }));

    const hoja = XLSX.utils.json_to_sheet(filas);
    const encabezados = filas.length > 0 ? Object.keys(filas[0]) : [];
    hoja["!cols"] = encabezados.map((h) => {
      if (h === "Transcripción" || h === "Descripción cumplimiento") {
        return { wch: 80 };
      }
      if (h === "Descripción") return { wch: 50 };
      return { wch: Math.max(12, Math.min(40, h.length + 4)) };
    });
    if (filas.length > 0) {
      hoja["!autofilter"] = {
        ref: XLSX.utils.encode_range({
          s: { r: 0, c: 0 },
          e: { r: filas.length, c: encabezados.length - 1 },
        }),
      };
    }

    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, hoja, "Peticiones");
    const buffer = XLSX.write(libro, {
      type: "buffer",
      bookType: "xlsx",
      compression: true,
    }) as Buffer;

    const hoy = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Mexico_City",
    }).format(new Date());
    const nombre = `peticiones-transcritas-${hoy}.xlsx`;

    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${nombre}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[API] GET /api/peticiones/exportar:", error);
    return NextResponse.json(
      { error: "Error al generar el Excel" },
      { status: 500 },
    );
  }
}

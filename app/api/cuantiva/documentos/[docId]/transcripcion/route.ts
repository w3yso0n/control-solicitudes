import { requireCuantiva } from "@/lib/auth";
import { transcripcionDeDocumento } from "@/lib/services/transcripciones";
import { NextRequest, NextResponse } from "next/server";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Resultado de la transcripción automática de un documento, para revisión humana. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ docId: string }> },
) {
  try {
    const authz = await requireCuantiva();
    if ("error" in authz) {
      return NextResponse.json({ error: authz.error }, { status: authz.status });
    }
    const docId = (await params).docId;
    if (!UUID_RE.test(docId)) {
      return NextResponse.json({ error: "ID inválido" }, { status: 400 });
    }
    const transcripcion = await transcripcionDeDocumento(docId);
    return NextResponse.json({ transcripcion });
  } catch (error) {
    console.error("[API] GET /api/cuantiva/documentos/[docId]/transcripcion:", error);
    return NextResponse.json(
      { error: "No se pudo leer la transcripción" },
      { status: 500 },
    );
  }
}

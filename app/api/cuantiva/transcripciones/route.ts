import { requireAdmin } from "@/lib/auth";
import {
  generarColaCompleta,
  reintentarErrores,
  resolverEnvio,
  resumenTranscripciones,
  sincronizarTranscripciones,
} from "@/lib/services/transcripciones";
import { NextRequest, NextResponse } from "next/server";

/** Leer archivos y crear batches puede tardar más que una petición normal. */
export const maxDuration = 300;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Avance de la transcripción automática. Solo administradores. */
export async function GET() {
  try {
    const authz = await requireAdmin();
    if ("error" in authz) {
      return NextResponse.json({ error: authz.error }, { status: authz.status });
    }
    return NextResponse.json(await resumenTranscripciones());
  } catch (error) {
    console.error("[API] GET /api/cuantiva/transcripciones:", error);
    return NextResponse.json(
      { error: "No se pudo leer el avance de la transcripción" },
      { status: 500 },
    );
  }
}

/**
 * Acciones del control de administrador:
 * - generar: encola todos los pendientes de la Bandeja (sin duplicar) y corre un ciclo.
 * - sincronizar: corre un ciclo (concilia, clasifica y envía).
 * - reintentar: regresa a su etapa los documentos con error.
 * - resolver: decide un envío en revisión ({ envioId, decision: "reenviar" | "manual" }).
 */
export async function POST(request: NextRequest) {
  try {
    const authz = await requireAdmin();
    if ("error" in authz) {
      return NextResponse.json({ error: authz.error }, { status: authz.status });
    }
    const body = (await request.json().catch(() => ({}))) as {
      accion?: unknown;
      confirmar?: unknown;
      envioId?: unknown;
      decision?: unknown;
    };
    const actor = authz.user;
    let mensaje: string | null = null;
    let error: string | null = null;
    let avisos: string[] = [];

    if (body.accion === "generar") {
      if (body.confirmar !== true) {
        return NextResponse.json({ error: "Falta confirmar la generación" }, { status: 400 });
      }
      const { encolados } = await generarColaCompleta(actor);
      const ciclo = await sincronizarTranscripciones({ actorId: actor.id });
      error = ciclo.error;
      avisos = ciclo.avisos;
      mensaje =
        encolados > 0
          ? `${encolados} documentos entraron a la cola.`
          : "No había documentos nuevos por encolar.";
    } else if (body.accion === "sincronizar") {
      const ciclo = await sincronizarTranscripciones({
        actorId: actor.id,
        respetarIntervalo: body.confirmar !== true,
      });
      error = ciclo.error;
      avisos = ciclo.avisos;
    } else if (body.accion === "reintentar") {
      const { reintentos } = await reintentarErrores(actor);
      const ciclo = await sincronizarTranscripciones({ actorId: actor.id });
      error = ciclo.error;
      avisos = ciclo.avisos;
      mensaje = `${reintentos} documentos regresaron a la cola.`;
    } else if (body.accion === "resolver") {
      const envioId = typeof body.envioId === "string" ? body.envioId : "";
      const decision = body.decision;
      if (!UUID_RE.test(envioId) || (decision !== "reenviar" && decision !== "manual")) {
        return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
      }
      if (body.confirmar !== true) {
        return NextResponse.json({ error: "Falta confirmar la decisión" }, { status: 400 });
      }
      const r = await resolverEnvio(actor, envioId, decision);
      if (!r.ok) {
        return NextResponse.json({ error: r.error }, { status: 409 });
      }
      mensaje =
        decision === "reenviar"
          ? `${r.documentos} documentos regresaron a la cola.`
          : `${r.documentos} documentos pasaron a captura manual.`;
    } else {
      return NextResponse.json({ error: "Acción inválida" }, { status: 400 });
    }

    return NextResponse.json({
      resumen: await resumenTranscripciones(),
      mensaje,
      error,
      avisos,
    });
  } catch (error) {
    console.error("[API] POST /api/cuantiva/transcripciones:", error);
    return NextResponse.json({ error: "No se pudo completar la acción" }, { status: 500 });
  }
}

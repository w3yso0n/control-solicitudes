import { timingSafeEqual } from "node:crypto";
import { automaticaActiva } from "@/lib/transcripcion/config";
import { sincronizarTranscripciones } from "@/lib/services/transcripciones";
import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 300;

function secretoValido(request: NextRequest): boolean {
  const esperado = process.env.CRON_SECRET?.trim();
  if (!esperado) return false;
  const recibido = (request.headers.get("authorization") ?? "")
    .replace(/^Bearer\s+/i, "")
    .trim();
  const a = Buffer.from(recibido);
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Operación automática: un ciclo de transcripción (recupera pendientes sin
 * cola, concilia, clasifica y envía). Recomendado cada 5–10 min desde un cron
 * externo. Acepta GET (p. ej. Vercel Cron) y POST.
 *
 * Requiere TRANSCRIPCION_AUTOMATICA=true y CRON_SECRET en
 * `Authorization: Bearer <secreto>`.
 *
 * Respuestas: 200 si el ciclo corrió o no hacía falta (avisos informativos
 * incluidos); 502 solo si hubo un error que merece alerta (clave inválida,
 * base de datos, etc.).
 */
async function manejar(request: NextRequest) {
  if (!automaticaActiva()) {
    return NextResponse.json(
      { error: "La transcripción automática está desactivada" },
      { status: 403 },
    );
  }
  if (!secretoValido(request)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  try {
    const r = await sincronizarTranscripciones({ actorId: null });
    return NextResponse.json(r, { status: r.error ? 502 : 200 });
  } catch (error) {
    console.error(
      "[API] /api/cron/transcripciones:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json({ error: "Error al sincronizar" }, { status: 500 });
  }
}

export const GET = manejar;
export const POST = manejar;

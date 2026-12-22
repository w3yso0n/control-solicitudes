/**
 * Decisiones puras sobre cada respuesta (sin base de datos), compartidas por
 * la clasificación al instante y la conciliación de batches.
 */

import { AnthropicError, textoDeMensaje, type BatchResultLine, type MensajeRespuesta } from "@/lib/transcripcion/anthropic";
import { modeloImpreso, modeloManuscrito } from "@/lib/transcripcion/config";
import { parsearClasificacion, parsearTranscripcion } from "@/lib/transcripcion/prompts";
import { SinTiempoError } from "@/lib/transcripcion/reintentos";

export type DecisionClasificacion =
  | {
      tipo: "por_transcribir";
      tipoDocumento: "impreso" | "manuscrito" | "mixto";
      modelo: string;
    }
  | { tipo: "manual"; motivo: string }
  /** Respuesta inservible pero repetible (no cumplió el formato): reintento limitado. */
  | { tipo: "transitorio"; motivo: string };

/**
 * Sonnet 5.6 puede terminar con este motivo cuando no logra ajustarse al
 * esquema JSON: la salida viene incompleta. La documentación recomienda
 * descartarla y reintentar unas pocas veces.
 */
export const SIN_FORMATO = "schema_enforcement_failed";
const MOTIVO_SIN_FORMATO = "La respuesta no se ajustó al formato; se reintentará.";

/** Enrutamiento por tipo: impreso y manuscrito/mixto a sus modelos configurados. */
export function decidirClasificacion(
  msg: MensajeRespuesta,
  rutas: { impreso: string; manuscrito: string } = {
    impreso: modeloImpreso(),
    manuscrito: modeloManuscrito(),
  },
): DecisionClasificacion {
  if (msg.stop_reason === SIN_FORMATO) return { tipo: "transitorio", motivo: MOTIVO_SIN_FORMATO };
  if (msg.stop_reason === "refusal") {
    return { tipo: "manual", motivo: "El modelo no procesó este documento." };
  }
  const c = parsearClasificacion(textoDeMensaje(msg.content));
  if (!c) return { tipo: "manual", motivo: "No se pudo interpretar la clasificación." };
  if (c.tipo === "ilegible" || c.tipo === "no_es_documento") {
    return {
      tipo: "manual",
      motivo: `${c.tipo === "ilegible" ? "Imagen ilegible" : "No es una petición (anexo o foto)"}${
        c.motivo ? `: ${c.motivo}` : "."
      }`,
    };
  }
  return {
    tipo: "por_transcribir",
    tipoDocumento: c.tipo,
    modelo: c.tipo === "impreso" ? rutas.impreso : rutas.manuscrito,
  };
}

export type DecisionTranscripcion =
  | {
      tipo: "lista";
      confianza: "alta" | "media" | "baja";
      texto: string;
      resultado: { campos: unknown; dudas: string[]; modelo: string };
    }
  | {
      tipo: "manual";
      motivo: string;
      confianza?: "alta" | "media" | "baja";
      texto?: string;
      resultado?: { campos: unknown; dudas: string[]; modelo: string };
    }
  | { tipo: "transitorio"; motivo: string };

export function decidirTranscripcion(msg: MensajeRespuesta): DecisionTranscripcion {
  if (msg.stop_reason === SIN_FORMATO) return { tipo: "transitorio", motivo: MOTIVO_SIN_FORMATO };
  if (msg.stop_reason === "refusal") {
    return { tipo: "manual", motivo: "El modelo no procesó este documento." };
  }
  const t = parsearTranscripcion(textoDeMensaje(msg.content));
  if (!t) {
    return {
      tipo: "manual",
      motivo:
        msg.stop_reason === "max_tokens"
          ? "La respuesta quedó incompleta."
          : "No se pudo interpretar la transcripción.",
    };
  }
  const resultado = { campos: t.campos, dudas: t.dudas, modelo: msg.model };
  if (t.legible && t.texto.length > 0) {
    return { tipo: "lista", confianza: t.confianza, texto: t.texto, resultado };
  }
  return {
    tipo: "manual",
    motivo: "El documento no se pudo leer lo suficiente.",
    confianza: t.confianza,
    texto: t.texto || undefined,
    resultado,
  };
}

/** Resultado no exitoso de un batch: manual (no tiene caso repetir) o transitorio. */
export function decidirFalloBatch(
  r: Exclude<BatchResultLine["result"], { type: "succeeded" }>,
): { tipo: "manual" | "transitorio"; motivo: string } {
  if (r.type === "errored") {
    const tipo = r.error?.error?.type ?? r.error?.type ?? "";
    const msg = (r.error?.error?.message ?? "").slice(0, 200);
    return tipo === "invalid_request_error"
      ? { tipo: "manual", motivo: `La API rechazó el archivo${msg ? `: ${msg}` : "."}` }
      : { tipo: "transitorio", motivo: `Error de la API${tipo ? ` (${tipo})` : ""}` };
  }
  return {
    tipo: "transitorio",
    motivo: r.type === "expired" ? "El lote venció a las 24 horas." : "El lote se canceló.",
  };
}

export type DecisionErrorLlamada =
  /** Configuración (clave, permiso, modelo): se detiene el ciclo, sin contar intento. */
  | { tipo: "config"; motivo: string }
  /** El archivo o la solicitud no son válidos: captura manual. */
  | { tipo: "manual"; motivo: string }
  /** Se acabó el tiempo del ciclo: vuelve a la cola sin contar intento. */
  | { tipo: "sin_tiempo"; motivo: string }
  /** Falla temporal ya reintentada: cuenta un intento. */
  | { tipo: "transitorio"; motivo: string };

export function decidirErrorLlamada(error: unknown): DecisionErrorLlamada {
  if (error instanceof SinTiempoError) {
    return { tipo: "sin_tiempo", motivo: "Pendiente para el siguiente ciclo." };
  }
  if (error instanceof AnthropicError) {
    if (error.config) return { tipo: "config", motivo: error.message };
    if (error.status === 400 || error.status === 413) {
      return { tipo: "manual", motivo: `La API rechazó el archivo: ${error.message}` };
    }
    return { tipo: "transitorio", motivo: error.message };
  }
  return {
    tipo: "transitorio",
    motivo: error instanceof Error ? error.message.slice(0, 300) : "Error desconocido",
  };
}

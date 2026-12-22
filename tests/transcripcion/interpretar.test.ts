import { AnthropicError } from "@/lib/transcripcion/anthropic";
import {
  decidirClasificacion,
  decidirErrorLlamada,
  decidirFalloBatch,
  decidirTranscripcion,
} from "@/lib/transcripcion/interpretar";
import { SinTiempoError } from "@/lib/transcripcion/reintentos";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

const msg = (text: string, stop_reason = "end_turn") => ({
  content: [{ type: "text", text }],
  stop_reason,
  model: "claude-opus-5-5",
});

const VARIABLES = [
  "TRANSCRIPCION_MODELO_IMPRESO",
  "TRANSCRIPCION_MODELO_MANUSCRITO",
] as const;
const originales = Object.fromEntries(VARIABLES.map((v) => [v, process.env[v]]));
afterEach(() => {
  for (const v of VARIABLES) {
    if (originales[v] === undefined) delete process.env[v];
    else process.env[v] = originales[v];
  }
});

describe("enrutamiento de la clasificación", () => {
  it("por defecto todo va a Sonnet 5.6 (sin Opus), conservando el tipo", () => {
    for (const v of VARIABLES) delete process.env[v];
    assert.deepEqual(decidirClasificacion(msg('{"tipo":"impreso","motivo":""}')), {
      tipo: "por_transcribir",
      tipoDocumento: "impreso",
      modelo: "claude-sonnet-5-6",
    });
    for (const tipo of ["manuscrito", "mixto"]) {
      const d = decidirClasificacion(msg(`{"tipo":"${tipo}","motivo":""}`));
      assert.equal(d.tipo, "por_transcribir");
      assert.equal(d.tipo === "por_transcribir" && d.modelo, "claude-sonnet-5-6");
      assert.equal(d.tipo === "por_transcribir" && d.tipoDocumento, tipo);
    }
  });

  it("sin ajustarse al formato (Sonnet 5.6): reintento limitado, no captura manual", () => {
    assert.equal(decidirClasificacion(msg("", "schema_enforcement_failed")).tipo, "transitorio");
    assert.equal(decidirTranscripcion(msg('{"legible":tr', "schema_enforcement_failed")).tipo, "transitorio");
  });

  it("las variables de entorno cambian el modelo de cada ruta", () => {
    process.env.TRANSCRIPCION_MODELO_IMPRESO = "claude-opus-5-5";
    const d = decidirClasificacion(msg('{"tipo":"impreso","motivo":""}'));
    assert.equal(d.tipo === "por_transcribir" && d.modelo, "claude-opus-5-5");
  });

  it("ilegible, no es documento, rechazo o respuesta rara: captura manual", () => {
    assert.equal(decidirClasificacion(msg('{"tipo":"ilegible","motivo":"borrosa"}')).tipo, "manual");
    assert.equal(decidirClasificacion(msg('{"tipo":"no_es_documento","motivo":""}')).tipo, "manual");
    assert.equal(decidirClasificacion(msg("", "refusal")).tipo, "manual");
    assert.equal(decidirClasificacion(msg("no es json")).tipo, "manual");
    assert.equal(decidirClasificacion(msg('{"tipo":"otro"}')).tipo, "manual");
  });
});

describe("transcripción", () => {
  const campos = {
    nombre: "Rosa Martínez",
    telefono: "7441647150",
    telefono_alterno: "",
    domicilio: "",
    municipio: "",
    quien_entrega: "",
    peticion_resumen: "Silla de ruedas",
  };

  it("legible con texto: lista, conserva modelo y dudas", () => {
    const d = decidirTranscripcion(
      msg(JSON.stringify({ legible: true, confianza: "alta", texto: "Solicito...", campos, dudas: ["teléfono"] })),
    );
    assert.equal(d.tipo, "lista");
    assert.equal(d.tipo === "lista" && d.resultado.modelo, "claude-opus-5-5");
    assert.deepEqual(d.tipo === "lista" && d.resultado.dudas, ["teléfono"]);
  });

  it("ilegible o sin texto: manual, sin inventar", () => {
    const d = decidirTranscripcion(
      msg(JSON.stringify({ legible: false, confianza: "baja", texto: "", campos, dudas: [] })),
    );
    assert.equal(d.tipo, "manual");
    assert.equal(d.texto, undefined);
  });

  it("respuesta cortada por max_tokens: manual con motivo claro", () => {
    const d = decidirTranscripcion(msg('{"legible":true,"texto":"Sol', "max_tokens"));
    assert.equal(d.tipo, "manual");
    assert.match(d.tipo === "manual" ? d.motivo : "", /incompleta/);
  });
});

describe("fallos de batch y de llamada", () => {
  it("invalid_request en batch: manual; expirado o error de servidor: transitorio", () => {
    assert.equal(
      decidirFalloBatch({ type: "errored", error: { error: { type: "invalid_request_error", message: "imagen" } } }).tipo,
      "manual",
    );
    assert.equal(decidirFalloBatch({ type: "errored", error: { error: { type: "api_error" } } }).tipo, "transitorio");
    assert.equal(decidirFalloBatch({ type: "expired" }).tipo, "transitorio");
    assert.equal(decidirFalloBatch({ type: "canceled" }).tipo, "transitorio");
  });

  it("errores de llamada normal", () => {
    assert.equal(decidirErrorLlamada(new SinTiempoError(null)).tipo, "sin_tiempo");
    assert.equal(
      decidirErrorLlamada(new AnthropicError("x", 401, "authentication_error", { config: true })).tipo,
      "config",
    );
    assert.equal(decidirErrorLlamada(new AnthropicError("x", 400, "invalid_request_error")).tipo, "manual");
    assert.equal(decidirErrorLlamada(new AnthropicError("x", 413, "request_too_large")).tipo, "manual");
    assert.equal(
      decidirErrorLlamada(new AnthropicError("x", 429, "rate_limit_error", { reintentable: true })).tipo,
      "transitorio",
    );
    assert.equal(decidirErrorLlamada(new Error("red")).tipo, "transitorio");
  });
});

describe("lectura de la respuesta", () => {
  it("toma el ÚLTIMO bloque de texto (uno anterior puede traer JSON a medias)", () => {
    const d = decidirClasificacion({
      content: [
        { type: "text", text: '{"tipo":"impr' },
        { type: "thinking", text: "" },
        { type: "text", text: '{"tipo":"manuscrito","motivo":"a mano"}' },
      ],
      stop_reason: "end_turn",
      model: "claude-haiku-5-5",
    });
    assert.equal(d.tipo === "por_transcribir" && d.tipoDocumento, "manuscrito");
  });
});

/**
 * Sugerencia en la captura: refresco (temporizador y visibilidad simulados)
 * y vista renderizada en el servidor. Sin red.
 */
import { VistaSugerencia, type CampoDestino } from "@/components/cuantiva/SugerenciaTranscripcion";
import { aplicarSiVacio, estaEnProceso, iniciarSondeo } from "@/lib/transcripcion/sugerencia";
import type { EstadoTranscripcion, TranscripcionDocumentoDto } from "@/lib/types";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

type V = TranscripcionDocumentoDto | null;

function dto(estado: EstadoTranscripcion, extra: Partial<TranscripcionDocumentoDto> = {}): TranscripcionDocumentoDto {
  return {
    documentoId: "d1",
    estado,
    tipoDocumento: "impreso",
    confianza: "alta",
    texto: estado === "lista" ? "Solicito una silla de ruedas." : null,
    campos:
      estado === "lista"
        ? {
            nombre: "Rosa Martínez",
            telefono: "744164715[?]",
            telefonoAlterno: "",
            domicilio: "Col. Centro",
            municipio: "",
            quienEntrega: "",
            peticionResumen: "Silla de ruedas",
          }
        : null,
    dudas: [],
    motivoManual: null,
    actualizadoEn: "2026-12-20T12:00:00Z",
    ...extra,
  };
}

/** Temporizador simulado: guarda lo programado y lo dispara a mano. */
function temporizador() {
  const cola: { fn: () => void; ms: number; id: number }[] = [];
  let id = 0;
  return {
    cola,
    programar: (fn: () => void, ms: number) => {
      cola.push({ fn, ms, id: ++id });
      return id;
    },
    cancelar: (x: unknown) => {
      const i = cola.findIndex((c) => c.id === x);
      if (i >= 0) cola.splice(i, 1);
    },
    /** Dispara lo siguiente y espera a que la consulta termine. */
    async avanzar() {
      const c = cola.shift();
      assert.ok(c, "no había nada programado");
      c.fn();
      await new Promise((r) => setImmediate(r));
      return c.ms;
    },
  };
}

const esperar = () => new Promise((r) => setImmediate(r));

/** Arranca un sondeo con respuestas en secuencia (valor o Error). */
function sondeo(respuestas: (V | Error)[], extra: { visible?: () => boolean } = {}) {
  const t = temporizador();
  const vistos: V[] = [];
  let consultas = 0;
  let escuchar: (() => void) | null = null;
  const parar = iniciarSondeo<V>({
    consultar: async () => {
      consultas++;
      const r = respuestas.shift();
      if (r instanceof Error) throw r;
      return r ?? null;
    },
    alCambiar: (v) => vistos.push(v),
    intervaloMs: 30_000,
    maxIntervaloMs: 300_000,
    programar: t.programar,
    cancelar: t.cancelar,
    visible: extra.visible,
    suscribirVisibilidad: (cb) => {
      escuchar = cb;
      return () => {
        escuchar = null;
      };
    },
  });
  return {
    t,
    vistos,
    parar,
    consultas: () => consultas,
    cambiarVisibilidad: () => escuchar?.(),
  };
}

describe("refresco de la sugerencia", () => {
  it("en proceso consulta cada 30 s y se detiene al quedar lista", async () => {
    const s = sondeo([dto("en_cola"), dto("transcribiendo"), dto("lista")]);
    await esperar();
    assert.equal(await s.t.avanzar(), 30_000);
    assert.equal(await s.t.avanzar(), 30_000);
    assert.deepEqual(s.vistos.map((v) => v?.estado), ["en_cola", "transcribiendo", "lista"]);
    assert.equal(s.t.cola.length, 0, "nada más programado");
    assert.equal(s.consultas(), 3);
  });

  it("si la primera consulta falla, reintenta (no se queda detenido)", async () => {
    const s = sondeo([new Error("red"), dto("transcribiendo"), dto("lista")]);
    await esperar();
    assert.equal(s.vistos.length, 0, "un error no borra ni cambia lo mostrado");
    assert.equal(s.t.cola.length, 1);
    await s.t.avanzar();
    await s.t.avanzar();
    assert.equal(s.vistos.at(-1)?.estado, "lista");
  });

  it("si todavía no hay fila (null), sigue consultando y muestra la que aparece después", async () => {
    const s = sondeo([null, null, dto("en_cola"), dto("lista")]);
    await esperar();
    assert.equal(await s.t.avanzar(), 30_000);
    assert.equal(await s.t.avanzar(), 60_000, "espera creciente mientras no hay fila");
    assert.equal(await s.t.avanzar(), 30_000, "con fila en proceso vuelve a 30 s");
    assert.deepEqual(s.vistos.map((v) => v?.estado ?? null), [null, null, "en_cola", "lista"]);
    assert.equal(s.t.cola.length, 0);
  });

  it("la espera creciente tiene tope (no satura ni se apaga)", async () => {
    const s = sondeo(Array.from({ length: 10 }, () => new Error("falla")));
    await esperar();
    const esperas: number[] = [];
    for (let i = 0; i < 8; i++) esperas.push(await s.t.avanzar());
    assert.deepEqual(esperas.slice(0, 5), [30_000, 60_000, 120_000, 240_000, 300_000]);
    assert.ok(esperas.every((ms) => ms <= 300_000));
    assert.equal(s.t.cola.length, 1, "sigue programado");
  });

  it("con la pestaña oculta no consulta; al volver a estar visible consulta de inmediato", async () => {
    let visible = false;
    const s = sondeo([dto("transcribiendo"), dto("lista")], { visible: () => visible });
    await esperar();
    assert.equal(s.consultas(), 0);
    assert.equal(s.t.cola.length, 0, "no programa consultas mientras está oculta");
    visible = true;
    s.cambiarVisibilidad();
    await esperar();
    assert.equal(s.consultas(), 1);
    assert.equal(s.vistos[0]?.estado, "transcribiendo");
    // Se oculta otra vez antes de la siguiente: no consulta, y retoma al volver.
    visible = false;
    await s.t.avanzar();
    assert.equal(s.consultas(), 1);
    visible = true;
    s.cambiarVisibilidad();
    await esperar();
    assert.equal(s.vistos.at(-1)?.estado, "lista");
  });

  it("detener cancela lo programado y deja de escuchar la visibilidad", async () => {
    const s = sondeo([dto("transcribiendo")]);
    await esperar();
    assert.equal(s.t.cola.length, 1);
    s.parar();
    assert.equal(s.t.cola.length, 0);
  });

  it("estaEnProceso", () => {
    assert.equal(estaEnProceso("clasificando"), true);
    assert.equal(estaEnProceso("lista"), false);
    assert.equal(estaEnProceso(null), false);
  });
});

describe("campos existentes nunca se sobrescriben", () => {
  it("aplicarSiVacio", () => {
    assert.equal(aplicarSiVacio("", "Rosa"), "Rosa");
    assert.equal(aplicarSiVacio("   ", "Rosa"), "Rosa");
    assert.equal(aplicarSiVacio("Juan", "Rosa"), "Juan");
  });

  const vacios: Record<CampoDestino, string> = {
    transcripcion: "",
    nombre: "",
    telefono: "",
    domicilio: "",
    descripcion: "",
  };
  const render = (t: V, valores: Record<CampoDestino, string>) =>
    renderToStaticMarkup(createElement(VistaSugerencia, { t, valores, onUsar: () => undefined }));

  it("con campos vacíos ofrece Usar en cada dato y en Transcripción", () => {
    const html = render(dto("lista"), vacios);
    assert.equal((html.match(/>Usar</g) ?? []).length, 4);
    assert.match(html, /<button(?![^>]*disabled="")[^>]*>Usar en Transcripción/);
  });

  it("con campos escritos no ofrece Usar y deshabilita Usar en Transcripción", () => {
    const html = render(dto("lista"), {
      transcripcion: "Lo que ya transcribí",
      nombre: "Juan",
      telefono: "7440000000",
      domicilio: "Otra",
      descripcion: "Mi descripción",
    });
    assert.equal((html.match(/>Usar</g) ?? []).length, 0);
    assert.equal((html.match(/Campo con texto/g) ?? []).length, 4);
    assert.match(html, /<button[^>]*disabled=""[^>]*>Usar en Transcripción/);
    assert.match(html, /no se reemplaza/);
  });

  it("dato dudoso resaltado; en proceso u omitida no muestran acciones", () => {
    assert.match(render(dto("lista"), vacios), /bg-ambar[^"]*"[^>]*>744164715\[\?\]/);
    const enProceso = render(dto("transcribiendo"), vacios);
    assert.match(enProceso, /se actualiza sola/);
    assert.ok(!/<button/.test(enProceso));
    assert.equal(render(dto("omitida"), vacios), "");
    assert.equal(render(null, vacios), "");
  });
});

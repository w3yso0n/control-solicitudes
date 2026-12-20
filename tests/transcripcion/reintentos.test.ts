import {
  Compuerta,
  conReintentos,
  esperaExponencial,
  parsearRetryAfter,
  SinTiempoError,
} from "@/lib/transcripcion/reintentos";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

/** Reloj simulado: esperar avanza el tiempo sin dormir de verdad. */
function relojFalso(inicio = 1_000_000) {
  let ahora = inicio;
  const esperas: number[] = [];
  return {
    reloj: () => ahora,
    esperar: async (ms: number) => {
      esperas.push(ms);
      ahora += ms;
    },
    esperas,
  };
}

const reintentable = (esperaMs?: number) => ({ reintentable: true, esperaMs });

describe("parsearRetryAfter", () => {
  it("segundos y fecha HTTP", () => {
    assert.equal(parsearRetryAfter("7"), 7000);
    assert.equal(parsearRetryAfter("0.5"), 500);
    const ahora = Date.parse("2026-12-20T12:00:00Z");
    assert.equal(parsearRetryAfter("Sun, 20 Dec 2026 12:00:30 GMT", ahora), 30_000);
  });
  it("vacío o inválido", () => {
    assert.equal(parsearRetryAfter(null), undefined);
    assert.equal(parsearRetryAfter("pronto"), undefined);
  });
});

describe("esperaExponencial", () => {
  it("crece y respeta el máximo", () => {
    const fijo = () => 1; // sin jitter: valor alto del rango
    assert.equal(esperaExponencial(0, 30_000, fijo), 1000);
    assert.equal(esperaExponencial(2, 30_000, fijo), 4000);
    assert.equal(esperaExponencial(10, 30_000, fijo), 30_000);
  });
});

describe("conReintentos", () => {
  it("reintenta errores reintentables y respeta retry-after", async () => {
    const r = relojFalso();
    let llamadas = 0;
    const valor = await conReintentos(
      async () => {
        llamadas++;
        if (llamadas < 3) throw new Error("429");
        return "ok";
      },
      () => reintentable(2000),
      { intentos: 4, limite: r.reloj() + 60_000, maxEsperaMs: 60_000, ...r },
    );
    assert.equal(valor, "ok");
    assert.equal(llamadas, 3);
    assert.deepEqual(r.esperas, [2000, 2000]);
  });

  it("no reintenta errores definitivos", async () => {
    const r = relojFalso();
    let llamadas = 0;
    await assert.rejects(
      conReintentos(
        async () => {
          llamadas++;
          throw new Error("400");
        },
        () => ({ reintentable: false }),
        { intentos: 4, limite: r.reloj() + 60_000, maxEsperaMs: 60_000, ...r },
      ),
      /400/,
    );
    assert.equal(llamadas, 1);
  });

  it("se rinde tras el número de intentos", async () => {
    const r = relojFalso();
    let llamadas = 0;
    await assert.rejects(
      conReintentos(
        async () => {
          llamadas++;
          throw new Error("503");
        },
        () => reintentable(),
        { intentos: 3, limite: r.reloj() + 600_000, maxEsperaMs: 30_000, azar: () => 0, ...r },
      ),
      /503/,
    );
    assert.equal(llamadas, 3);
  });

  it("no espera más allá del presupuesto del ciclo", async () => {
    const r = relojFalso();
    await assert.rejects(
      conReintentos(
        async () => {
          throw new Error("429");
        },
        () => reintentable(10_000),
        { intentos: 4, limite: r.reloj() + 5_000, maxEsperaMs: 60_000, ...r },
      ),
      SinTiempoError,
    );
    assert.deepEqual(r.esperas, []);
  });

  it("un retry-after enorme se deja para el siguiente ciclo y pausa la compuerta", async () => {
    const r = relojFalso();
    const compuerta = new Compuerta(r.reloj);
    await assert.rejects(
      conReintentos(
        async () => {
          throw new Error("429");
        },
        () => reintentable(120_000),
        { intentos: 4, limite: r.reloj() + 600_000, maxEsperaMs: 60_000, compuerta, ...r },
      ),
      SinTiempoError,
    );
    assert.equal(compuerta.restante(), 120_000);
  });

  it("la compuerta compartida hace esperar a las demás llamadas", async () => {
    const r = relojFalso();
    const compuerta = new Compuerta(r.reloj);
    compuerta.pausarHasta(r.reloj() + 3000);
    const valor = await conReintentos(
      async () => "ok",
      () => reintentable(),
      { intentos: 2, limite: r.reloj() + 60_000, maxEsperaMs: 60_000, compuerta, ...r },
    );
    assert.equal(valor, "ok");
    assert.deepEqual(r.esperas, [3000]);
  });
});

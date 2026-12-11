import { antiguedad, diasEntre, fechaCorta, hoyIso } from "@/lib/fechas-caso";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

describe("fechaCorta", () => {
  it("convierte AAAA-MM-DD e ISO a DD/MM/AAAA", () => {
    assert.equal(fechaCorta("2026-12-03"), "03/12/2026");
    assert.equal(fechaCorta("2026-11-02T16:00:00.000Z"), "02/11/2026");
  });

  it("deja igual lo que no reconoce", () => {
    assert.equal(fechaCorta("sin fecha"), "sin fecha");
  });
});

describe("antiguedad", () => {
  const hasta = new Date("2026-12-10T12:00:00Z");
  it("hoy, 1 día y N días", () => {
    assert.equal(antiguedad("2026-12-10T08:00:00Z", hasta), "hoy");
    assert.equal(antiguedad("2026-12-09T08:00:00Z", hasta), "hace 1 día");
    assert.equal(antiguedad("2026-11-08T12:00:00Z", hasta), "hace 32 días");
  });

  it("fecha inválida no truena", () => {
    assert.equal(antiguedad("nada", hasta), "");
  });
});

describe("diasEntre", () => {
  it("cuenta días naturales entre captura y cumplimiento", () => {
    assert.equal(diasEntre("2026-11-02T16:00:00.000Z", "2026-11-23"), 21);
    assert.equal(diasEntre("2026-12-01", "2026-12-01"), 0);
  });

  it("nunca negativo y null si no hay fecha", () => {
    assert.equal(diasEntre("2026-12-05", "2026-12-01"), 0);
    assert.equal(diasEntre("x", "2026-12-01"), null);
  });
});

describe("hoyIso", () => {
  it("formatea con ceros a la izquierda", () => {
    assert.equal(hoyIso(new Date(2026, 0, 5)), "2026-01-05");
  });
});

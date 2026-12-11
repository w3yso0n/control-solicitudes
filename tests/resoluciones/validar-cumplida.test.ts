import { validarCumplida } from "@/lib/validar-cumplida";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const HOY = "2026-12-10";
const ok = { fecha: "2026-12-01", descripcion: "Se entregaron láminas", resueltoPor: "DIF" };

describe("validarCumplida", () => {
  it("acepta datos completos y los limpia", () => {
    const r = validarCumplida(
      { fecha: " 2026-12-01 ", descripcion: "  Se entregaron láminas ", resueltoPor: " DIF " },
      HOY,
    );
    assert.deepEqual(r, { datos: ok });
  });

  it("acepta la fecha de hoy", () => {
    assert.ok("datos" in validarCumplida({ ...ok, fecha: HOY }, HOY));
  });

  it("rechaza fecha vacía, mal escrita o inexistente", () => {
    for (const fecha of ["", "01/12/2026", "2026-13-01", "2026-02-30"]) {
      assert.deepEqual(
        validarCumplida({ ...ok, fecha }, HOY),
        { error: "Indica la fecha en que se resolvió." },
        fecha,
      );
    }
  });

  it("rechaza fecha futura", () => {
    assert.deepEqual(validarCumplida({ ...ok, fecha: "2026-12-11" }, HOY), {
      error: "La fecha no puede ser futura.",
    });
  });

  it("exige quién lo resolvió", () => {
    assert.deepEqual(validarCumplida({ ...ok, resueltoPor: "   " }, HOY), {
      error: "Indica quién lo resolvió.",
    });
  });

  it("exige qué se hizo", () => {
    assert.deepEqual(validarCumplida({ ...ok, descripcion: "" }, HOY), {
      error: "Describe qué se hizo.",
    });
  });

  it("avisa lo que falta en el orden del formulario", () => {
    assert.deepEqual(
      validarCumplida({ fecha: HOY, descripcion: "", resueltoPor: "" }, HOY),
      { error: "Indica quién lo resolvió." },
    );
  });
});

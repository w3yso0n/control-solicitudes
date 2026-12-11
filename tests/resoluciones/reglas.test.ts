import {
  esPendientePipeline,
  puedeEditarEvidencia,
  puedeMarcarCumplida,
} from "@/lib/cumplimiento";
import type { Complejidad, EstatusPeticion } from "@/lib/types";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const caso = (estatus: EstatusPeticion, complejidad: Complejidad = "simple") => ({
  estatus,
  complejidad,
});

describe("puedeMarcarCumplida (un solo paso)", () => {
  it("permite marcar cumplida desde recibida, sin pasar por en gestión", () => {
    assert.equal(puedeMarcarCumplida(caso("recibida")), true);
    assert.equal(puedeMarcarCumplida(caso("recibida", "media")), true);
  });

  it("los registros viejos en gestión también se pueden cerrar", () => {
    assert.equal(puedeMarcarCumplida(caso("en_gestion")), true);
  });

  it("no permite cerrar de nuevo una ya cerrada", () => {
    for (const e of ["cumplida", "no_procede", "archivada"] as const) {
      assert.equal(puedeMarcarCumplida(caso(e)), false, e);
    }
  });

  it("las estructurales nunca se marcan como cumplidas", () => {
    for (const e of ["recibida", "en_gestion", "compromiso_gobierno"] as const) {
      assert.equal(puedeMarcarCumplida(caso(e, "estructural")), false, e);
    }
  });
});

describe("puedeEditarEvidencia", () => {
  it("se puede subir evidencia antes de cerrar y después de cumplida", () => {
    assert.equal(puedeEditarEvidencia(caso("recibida")), true);
    assert.equal(puedeEditarEvidencia(caso("en_gestion")), true);
    assert.equal(puedeEditarEvidencia(caso("cumplida")), true);
  });

  it("no en no procede, archivada ni estructurales", () => {
    assert.equal(puedeEditarEvidencia(caso("no_procede")), false);
    assert.equal(puedeEditarEvidencia(caso("archivada")), false);
    assert.equal(puedeEditarEvidencia(caso("cumplida", "estructural")), false);
    assert.equal(puedeEditarEvidencia(caso("compromiso_gobierno", "estructural")), false);
  });
});

describe("esPendientePipeline", () => {
  it("pendiente = simple o media, recibida o en gestión", () => {
    assert.equal(esPendientePipeline(caso("recibida")), true);
    assert.equal(esPendientePipeline(caso("en_gestion", "media")), true);
    assert.equal(esPendientePipeline(caso("cumplida")), false);
    assert.equal(esPendientePipeline(caso("recibida", "estructural")), false);
  });
});

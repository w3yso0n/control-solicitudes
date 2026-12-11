import { buscarPeticiones, indexarPeticiones } from "@/lib/busqueda-peticion";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { peticion } from "./fixtures";

const juan = peticion();
const maria = peticion({
  id: "00000000-0000-4000-8000-0000000000aa",
  folio: "ACA-2026-0002",
  ciudadanoNombre: "María Gómez",
  ciudadanoTelefono: "7441112233",
  remitenteNombre: "Rosa Hernández",
  descripcion: "Bache en la calle principal",
  estatus: "cumplida",
  resueltoPor: "Obras Públicas municipal",
});
const sinTelefono = peticion({
  id: "00000000-0000-4000-8000-0000000000bb",
  folio: "CHI-2026-0099",
  ciudadanoNombre: "Comité Colonia Centro",
  ciudadanoTelefono: null,
  descripcion: "Alumbrado público",
  cveMun: "029",
  categoriaId: "servicios",
  subcategorias: ["Agua potable — falta de suministro"],
});

const indice = indexarPeticiones([juan, maria, sinTelefono]);
const folios = (q: string) => buscarPeticiones(indice, q).map((p) => p.folio);

describe("buscarPeticiones", () => {
  it("sin texto devuelve todo", () => {
    assert.equal(folios("").length, 3);
    assert.equal(folios("   ").length, 3);
  });

  it("por folio completo o parcial, sin importar mayúsculas", () => {
    assert.deepEqual(folios("ACA-2026-0002"), ["ACA-2026-0002"]);
    assert.deepEqual(folios("chi-2026"), ["CHI-2026-0099"]);
  });

  it("por nombre sin acentos", () => {
    assert.deepEqual(folios("juan perez"), ["ACA-2026-0001"]);
    assert.deepEqual(folios("MARIA gomez"), ["ACA-2026-0002"]);
  });

  it("las palabras pueden ir en cualquier orden", () => {
    assert.deepEqual(folios("perez juan"), ["ACA-2026-0001"]);
    assert.deepEqual(folios("lopez juan"), ["ACA-2026-0001"]);
  });

  it("todas las palabras deben aparecer", () => {
    assert.deepEqual(folios("juan gomez"), []);
  });

  it("por nombre de quien envió (remitente)", () => {
    assert.deepEqual(folios("rosa hernandez"), ["ACA-2026-0002"]);
  });

  it("por teléfono aunque esté escrito con espacios o guiones", () => {
    assert.deepEqual(folios("7441234567"), ["ACA-2026-0001"]);
    assert.deepEqual(folios("744-111-2233"), ["ACA-2026-0002"]);
    assert.deepEqual(folios("4567"), ["ACA-2026-0001"]);
  });

  it("con menos de 4 dígitos no compara teléfonos", () => {
    // "744" está en dos teléfonos, pero solo cuenta como texto.
    assert.deepEqual(folios("744"), ["ACA-2026-0001", "ACA-2026-0002"]);
    assert.deepEqual(folios("999"), []);
  });

  it("por lo que pidió y por quién lo resolvió", () => {
    assert.deepEqual(folios("laminas"), ["ACA-2026-0001"]);
    assert.deepEqual(folios("obras publicas"), ["ACA-2026-0002"]);
  });

  it("por municipio", () => {
    assert.deepEqual(folios("acapulco"), ["ACA-2026-0001", "ACA-2026-0002"]);
  });

  it("por categoría y subcategoría (lo que buscaba Consulta)", () => {
    assert.deepEqual(folios("servicios publicos"), ["CHI-2026-0099"]);
    assert.deepEqual(folios("agua potable"), ["CHI-2026-0099"]);
  });

  it("sin coincidencias devuelve lista vacía", () => {
    assert.deepEqual(folios("zzz inexistente"), []);
  });
});

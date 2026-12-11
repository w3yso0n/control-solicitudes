import { CATEGORIA_POR_ID, COLONIA_POR_ID } from "@/lib/catalogos";
import { nombreMunicipio } from "@/lib/lote-titulo";
import { normalizarBusqueda } from "@/lib/texto";
import type { PeticionConsultaDto } from "@/lib/types";

/**
 * Texto indexado por caso: folio, nombres, teléfonos, descripción, lugar,
 * categoría y subcategorías.
 */
export function textoBuscable(p: PeticionConsultaDto) {
  return normalizarBusqueda(
    [
      p.folio,
      p.ciudadanoNombre,
      p.remitenteNombre ?? "",
      p.ciudadanoTelefono ?? "",
      p.remitenteTelefono ?? "",
      p.descripcion,
      p.ciudadanoDomicilio,
      nombreMunicipio(p.cveMun),
      p.coloniaId ? (COLONIA_POR_ID[p.coloniaId]?.nombre ?? "") : "",
      CATEGORIA_POR_ID[p.categoriaId]?.nombre ?? "",
      ...p.subcategorias,
      p.resueltoPor ?? "",
    ].join(" "),
  );
}

/**
 * Filtra por texto libre sin acentos. Cada palabra debe aparecer, en
 * cualquier orden ("juan perez" encuentra "Pérez López, Juan"). Con 4+
 * dígitos también compara contra los teléfonos sin espacios.
 */
export function buscarPeticiones(
  indice: { p: PeticionConsultaDto; texto: string }[],
  busqueda: string,
): PeticionConsultaDto[] {
  const q = normalizarBusqueda(busqueda.trim());
  if (!q) return indice.map(({ p }) => p);
  const palabras = q.split(/\s+/).filter(Boolean);
  const digitos = q.replace(/\D/g, "");
  return indice
    .filter(({ p, texto }) => {
      if (palabras.every((w) => texto.includes(w))) return true;
      if (digitos.length >= 4) {
        const tels = `${p.ciudadanoTelefono ?? ""} ${p.remitenteTelefono ?? ""}`.replace(
          /\D/g,
          "",
        );
        return tels.includes(digitos);
      }
      return false;
    })
    .map(({ p }) => p);
}

export function indexarPeticiones(peticiones: PeticionConsultaDto[]) {
  return peticiones.map((p) => ({ p, texto: textoBuscable(p) }));
}

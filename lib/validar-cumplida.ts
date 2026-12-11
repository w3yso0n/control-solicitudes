/**
 * Validación de "Marcar como cumplida". La usan el panel (para decir qué
 * falta antes de enviar) y el servidor (para rechazar datos inválidos).
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type DatosCumplida = {
  fecha: string;
  descripcion: string;
  resueltoPor: string;
};

/** Fecha real del calendario (rechaza 2026-02-30). */
function esFechaValida(fecha: string) {
  if (!DATE_RE.test(fecha)) return false;
  const d = new Date(`${fecha}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === fecha;
}

/**
 * Devuelve el primer dato que falta (en el orden del formulario) o los datos
 * limpios. `hoy` es AAAA-MM-DD; la fecha no puede ser posterior.
 */
export function validarCumplida(
  input: DatosCumplida,
  hoy: string,
): { error: string } | { datos: DatosCumplida } {
  const fecha = input.fecha.trim();
  const resueltoPor = input.resueltoPor.trim();
  const descripcion = input.descripcion.trim();
  if (!esFechaValida(fecha)) {
    return { error: "Indica la fecha en que se resolvió." };
  }
  if (fecha > hoy) {
    return { error: "La fecha no puede ser futura." };
  }
  if (!resueltoPor) return { error: "Indica quién lo resolvió." };
  if (!descripcion) return { error: "Describe qué se hizo." };
  return { datos: { fecha, descripcion, resueltoPor } };
}

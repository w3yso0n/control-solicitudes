/** Fechas de un caso (Resoluciones / Cumplimientos). Sin dependencias de UI. */

/** "2026-12-03" o ISO → "03/12/2026". */
export function fechaCorta(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export function fechaHora(iso: string) {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return iso;
  return fecha.toLocaleString("es-MX", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "hoy", "hace 1 día", "hace 32 días". */
export function antiguedad(iso: string, hasta = new Date()) {
  const desde = new Date(iso).getTime();
  if (!Number.isFinite(desde)) return "";
  const dias = Math.max(0, Math.floor((hasta.getTime() - desde) / 864e5));
  if (dias === 0) return "hoy";
  return dias === 1 ? "hace 1 día" : `hace ${dias} días`;
}

/** Fecha local en formato AAAA-MM-DD (para inputs type="date"). */
export function hoyIso(d = new Date()) {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** Días naturales entre dos fechas (ISO o AAAA-MM-DD). */
export function diasEntre(desdeIso: string, hastaIso: string) {
  const a = Date.parse(desdeIso.slice(0, 10));
  const b = Date.parse(hastaIso.slice(0, 10));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.round((b - a) / 864e5));
}

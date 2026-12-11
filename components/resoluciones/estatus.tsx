import { ESTATUS_PETICION } from "@/lib/catalogos";
import type { EstatusPeticion } from "@/lib/types";

export {
  antiguedad,
  diasEntre,
  fechaCorta,
  fechaHora,
  hoyIso,
} from "@/lib/fechas-caso";

/** Color por estatus: mismo significado en lista y panel. */
const ESTILO_ESTATUS: Record<EstatusPeticion, string> = {
  recibida: "bg-zinc-100 text-zinc-700",
  en_gestion: "bg-sky-100 text-sky-800",
  cumplida: "bg-emerald-100 text-emerald-800",
  no_procede: "bg-guinda/10 text-guinda",
  compromiso_gobierno: "bg-ambar/15 text-[#a05a10]",
  archivada: "bg-zinc-100 text-zinc-500",
};

export function nombreEstatus(estatus: EstatusPeticion) {
  return ESTATUS_PETICION.find((e) => e.id === estatus)?.nombre ?? estatus;
}

export function BadgeEstatus({ estatus }: { estatus: EstatusPeticion }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${ESTILO_ESTATUS[estatus]}`}
    >
      {nombreEstatus(estatus)}
    </span>
  );
}

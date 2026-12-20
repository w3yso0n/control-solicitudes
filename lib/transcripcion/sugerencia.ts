/**
 * Lógica de la sugerencia en la captura, sin React (para probarla aislada).
 */

import type { EstadoTranscripcion } from "@/lib/types";

const EN_PROCESO = new Set<EstadoTranscripcion>([
  "en_cola",
  "clasificando",
  "por_transcribir",
  "transcribiendo",
]);

export function estaEnProceso(estado: EstadoTranscripcion | null | undefined): boolean {
  return Boolean(estado && EN_PROCESO.has(estado));
}

/** Nunca reemplaza lo que la persona ya escribió: solo llena campos vacíos. */
export function aplicarSiVacio(actual: string, sugerido: string): string {
  return actual.trim() ? actual : sugerido;
}

/**
 * Consulta el estado de la transcripción de un documento y lo mantiene al día.
 *
 * - En proceso: vuelve a consultar cada `intervaloMs`.
 * - Sin fila todavía (null) o consulta fallida: reintenta con espera
 *   creciente (intervalo, x2, x4... hasta `maxIntervaloMs`), porque la fila
 *   puede aparecer después (encolado automático o generación completa).
 * - Estado final (lista, manual, error, omitida): se detiene.
 * - Pestaña oculta: no consulta; retoma en cuanto vuelve a estar visible.
 *
 * Nunca toca el formulario: solo entrega el valor a `alCambiar`. Devuelve la
 * función para detenerlo.
 */
export function iniciarSondeo<T extends { estado: EstadoTranscripcion } | null>(opts: {
  consultar: () => Promise<T>;
  alCambiar: (valor: T) => void;
  intervaloMs: number;
  maxIntervaloMs?: number;
  visible?: () => boolean;
  /** Avisa cuando cambia la visibilidad; devuelve cómo dejar de escuchar. */
  suscribirVisibilidad?: (alCambiar: () => void) => () => void;
  programar?: (fn: () => void, ms: number) => unknown;
  cancelar?: (id: unknown) => void;
}): () => void {
  const programar = opts.programar ?? ((fn, ms) => setTimeout(fn, ms));
  const cancelar = opts.cancelar ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const maxIntervalo = opts.maxIntervaloMs ?? 5 * 60_000;
  let detenido = false;
  let terminado = false;
  let consultando = false;
  let esperandoVisible = false;
  let pendiente: unknown = null;
  let sinDatos = 0;

  const siguiente = (ms: number) => {
    pendiente = programar(() => {
      pendiente = null;
      void consulta();
    }, ms);
  };

  const consulta = async () => {
    if (detenido || terminado || consultando) return;
    if (opts.visible && !opts.visible()) {
      esperandoVisible = true; // se retoma al volver a la pestaña
      return;
    }
    consultando = true;
    let valor: T | undefined;
    let fallo = false;
    try {
      valor = await opts.consultar();
    } catch {
      fallo = true;
    }
    consultando = false;
    if (detenido) return;

    if (!fallo) opts.alCambiar(valor as T);
    if (!fallo && valor && !estaEnProceso(valor.estado)) {
      terminado = true;
      return;
    }
    if (!fallo && valor) {
      sinDatos = 0;
      siguiente(opts.intervaloMs);
      return;
    }
    // Aún sin fila, o falló: espera creciente para no saturar.
    sinDatos++;
    siguiente(Math.min(maxIntervalo, opts.intervaloMs * 2 ** (sinDatos - 1)));
  };

  const dejarDeEscuchar = opts.suscribirVisibilidad?.(() => {
    if (esperandoVisible && (!opts.visible || opts.visible())) {
      esperandoVisible = false;
      void consulta();
    }
  });

  void consulta();
  return () => {
    detenido = true;
    if (pendiente !== null) cancelar(pendiente);
    dejarDeEscuchar?.();
  };
}

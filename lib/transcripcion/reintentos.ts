/**
 * Reintentos con espera exponencial y respeto de retry-after, más una
 * "compuerta" compartida: cuando una llamada recibe 429, todas las demás del
 * mismo ciclo esperan, en vez de seguir chocando contra el límite.
 */

export type ErrorReintentable = {
  reintentable: boolean;
  /** Espera indicada por el servidor (retry-after), si la hubo. */
  esperaMs?: number;
};

/** Interpreta retry-after (segundos o fecha HTTP). */
export function parsearRetryAfter(valor: string | null, ahora = Date.now()): number | undefined {
  if (!valor) return undefined;
  const s = Number(valor.trim());
  if (Number.isFinite(s) && s >= 0) return Math.ceil(s * 1000);
  const fecha = Date.parse(valor);
  if (Number.isFinite(fecha)) return Math.max(0, fecha - ahora);
  return undefined;
}

/** Backoff exponencial con jitter: 1 s, 2 s, 4 s… hasta `max`. */
export function esperaExponencial(intento: number, max = 30_000, azar = Math.random): number {
  const base = Math.min(max, 1000 * 2 ** intento);
  return Math.round(base / 2 + (base / 2) * azar());
}

export const dormir = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));

/** Pausa compartida por un grupo de llamadas concurrentes. */
export class Compuerta {
  private hasta = 0;
  constructor(private readonly reloj: () => number = Date.now) {}

  pausarHasta(ms: number) {
    this.hasta = Math.max(this.hasta, ms);
  }

  /** Cuánto falta para poder llamar (0 si ya se puede). */
  restante(): number {
    return Math.max(0, this.hasta - this.reloj());
  }
}

export type OpcionesReintento = {
  intentos: number;
  /** Fin del presupuesto (epoch ms): nunca se espera más allá. */
  limite: number;
  maxEsperaMs: number;
  compuerta?: Compuerta;
  reloj?: () => number;
  esperar?: (ms: number) => Promise<void>;
  azar?: () => number;
};

export class SinTiempoError extends Error {
  constructor(readonly causa: unknown) {
    super("Sin tiempo para reintentar en este ciclo");
    this.name = "SinTiempoError";
  }
}

/**
 * Ejecuta `fn` reintentando solo errores marcados como reintentables. Si la
 * espera necesaria no cabe en el presupuesto, lanza SinTiempoError (el
 * documento vuelve a la cola para el siguiente ciclo).
 */
export async function conReintentos<T>(
  fn: () => Promise<T>,
  clasificar: (e: unknown) => ErrorReintentable,
  op: OpcionesReintento,
): Promise<T> {
  const reloj = op.reloj ?? Date.now;
  const esperar = op.esperar ?? dormir;
  for (let intento = 0; ; intento++) {
    const pausa = op.compuerta?.restante() ?? 0;
    if (pausa > 0) {
      if (reloj() + pausa > op.limite) throw new SinTiempoError(undefined);
      await esperar(pausa);
    }
    try {
      return await fn();
    } catch (error) {
      const c = clasificar(error);
      if (!c.reintentable || intento + 1 >= op.intentos) throw error;
      const espera = Math.min(
        op.maxEsperaMs,
        c.esperaMs ?? esperaExponencial(intento, op.maxEsperaMs, op.azar),
      );
      if (c.esperaMs !== undefined && c.esperaMs > op.maxEsperaMs) {
        // El servidor pide esperar más de lo razonable: siguiente ciclo.
        op.compuerta?.pausarHasta(reloj() + c.esperaMs);
        throw new SinTiempoError(error);
      }
      if (reloj() + espera > op.limite) throw new SinTiempoError(error);
      if (c.esperaMs !== undefined) op.compuerta?.pausarHasta(reloj() + espera);
      await esperar(espera);
    }
  }
}

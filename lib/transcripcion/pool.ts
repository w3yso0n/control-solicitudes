/**
 * Ejecuta tareas con un máximo de `limite` simultáneas. Pasado `fin` (epoch
 * ms) o si `detener()` devuelve true, ya no arranca tareas nuevas: las no
 * iniciadas se devuelven para regresarlas a la cola.
 */
export async function ejecutarConLimite<T, R>(
  items: T[],
  limite: number,
  tarea: (item: T) => Promise<R>,
  opts: { fin: number; detener?: () => boolean; reloj?: () => number },
): Promise<{ hechos: { item: T; resultado: R }[]; sinIniciar: T[] }> {
  const reloj = opts.reloj ?? Date.now;
  const hechos: { item: T; resultado: R }[] = [];
  const sinIniciar: T[] = [];
  let siguiente = 0;

  const trabajador = async () => {
    while (siguiente < items.length) {
      if (reloj() >= opts.fin || opts.detener?.()) return;
      const item = items[siguiente++];
      hechos.push({ item, resultado: await tarea(item) });
    }
  };

  const n = Math.max(1, Math.min(limite, items.length));
  await Promise.all(Array.from({ length: n }, trabajador));
  for (let i = siguiente; i < items.length; i++) sinIniciar.push(items[i]);
  return { hechos, sinIniciar };
}

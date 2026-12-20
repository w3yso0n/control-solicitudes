/**
 * Cuerpo de creación de un batch, armado en streaming.
 *
 * En vez de juntar cientos de MB de base64 en memoria (cuerpo + JSON +
 * buffer = ~3x el tamaño), cada solicitud se serializa con una marca en el
 * lugar de los datos y el archivo se lee y codifica justo al enviarse. Así
 * solo hay un archivo en memoria a la vez y el Content-Length es exacto, lo
 * que permite respetar el límite real de 256 MB de la API.
 */

import { LIMITE_API_BYTES_BATCH } from "@/lib/transcripcion/config";

/** Marca que ocupa el lugar de los datos base64 en el JSON. */
export const MARCA_DATOS = "__ARCHIVO_BASE64_7c1e9a__";

const APERTURA = '{"requests":[';
const CIERRE = "]}";

export type SolicitudConArchivo = {
  custom_id: string;
  /** Parámetros de /v1/messages; el bloque del archivo lleva `data: MARCA_DATOS`. */
  params: Record<string, unknown>;
  archivo: { ruta: string; tamano: number };
};

export type SolicitudPreparada = SolicitudConArchivo & {
  antes: string;
  despues: string;
  /** Bytes exactos de esta solicitud dentro del cuerpo. */
  bytes: number;
};

export const largoBase64 = (n: number) => 4 * Math.ceil(n / 3);

export function preparar(s: SolicitudConArchivo): SolicitudPreparada {
  const json = JSON.stringify({ custom_id: s.custom_id, params: s.params });
  const marca = `"${MARCA_DATOS}"`;
  const i = json.indexOf(marca);
  if (i < 0 || json.indexOf(marca, i + 1) >= 0) {
    throw new Error("La solicitud debe llevar exactamente un archivo");
  }
  const antes = json.slice(0, i + 1); // incluye la comilla de apertura
  const despues = json.slice(i + marca.length - 1); // incluye la comilla de cierre
  const bytes =
    Buffer.byteLength(antes) + largoBase64(s.archivo.tamano) + Buffer.byteLength(despues);
  return { ...s, antes, despues, bytes };
}

/** Bytes del cuerpo completo para estas solicitudes. */
export function bytesCuerpo(items: { bytes: number }[]): number {
  if (items.length === 0) return APERTURA.length + CIERRE.length;
  return (
    APERTURA.length +
    CIERRE.length +
    (items.length - 1) + // comas
    items.reduce((a, b) => a + b.bytes, 0)
  );
}

/**
 * Toma, en orden (FIFO), las solicitudes que caben en un batch. La primera
 * siempre entra si cabe en el límite real de la API, aunque supere `maxBytes`.
 */
export function empaquetar<T extends { bytes: number }>(
  items: T[],
  maxBytes: number,
  maxSolicitudes: number,
): { lote: T[]; resto: T[] } {
  const lote: T[] = [];
  let total = APERTURA.length + CIERRE.length;
  let i = 0;
  for (; i < items.length && lote.length < maxSolicitudes; i++) {
    const extra = items[i].bytes + (lote.length > 0 ? 1 : 0);
    const tope = lote.length === 0 ? LIMITE_API_BYTES_BATCH : maxBytes;
    if (total + extra > tope) break;
    lote.push(items[i]);
    total += extra;
  }
  return { lote, resto: items.slice(i) };
}

/**
 * Stream del cuerpo. `leer` devuelve el archivo; si su tamaño no coincide con
 * el planeado, el stream falla (el Content-Length dejaría de ser exacto).
 */
export function cuerpoBatch(
  items: SolicitudPreparada[],
  leer: (ruta: string) => Promise<Buffer>,
  /**
   * Se llama si el cuerpo falla de nuestro lado (lectura o tamaño). En ese
   * caso el cuerpo llegó incompleto y la API no pudo crear el batch.
   */
  alFallarLocal?: (error: unknown) => void,
): { contentLength: number; stream: ReadableStream<Uint8Array> } {
  const enc = new TextEncoder();
  async function* piezas(): AsyncGenerator<Uint8Array> {
    yield enc.encode(APERTURA);
    for (let i = 0; i < items.length; i++) {
      const s = items[i];
      if (i > 0) yield enc.encode(",");
      yield enc.encode(s.antes);
      const buffer = await leer(s.archivo.ruta);
      if (buffer.length !== s.archivo.tamano) {
        throw new Error("El archivo cambió de tamaño mientras se enviaba");
      }
      yield enc.encode(buffer.toString("base64"));
      yield enc.encode(s.despues);
    }
    yield enc.encode(CIERRE);
  }
  const it = piezas();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await it.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        alFallarLocal?.(error);
        controller.error(error);
      }
    },
    async cancel() {
      await it.return(undefined);
    },
  });
  return { contentLength: bytesCuerpo(items), stream };
}

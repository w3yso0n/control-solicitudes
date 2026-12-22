/**
 * Reduce las fotos antes de mandarlas a Claude. Solo servidor.
 *
 * Las fotos de celular llegan a resolución completa y cada una puede costar
 * hasta ~4,800 tokens de entrada. A 1600 px en el lado largo cuestan ~2,400
 * (las hojas de prueba, de 1060 a 1600 px, se leyeron bien a ese tamaño).
 * Además se endereza la foto según su orientación EXIF: la API no lee esos
 * metadatos, así que una foto tomada de lado llegaría de lado.
 *
 * Usa `sharp`, que viene con Next como dependencia opcional (no se instala
 * nada aparte). Si no está disponible o una imagen no se puede procesar, se
 * manda la original, como antes.
 *
 * El resultado se guarda en una caché temporal en disco para que la
 * clasificación y la transcripción no reduzcan dos veces la misma foto.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

export const MAX_LADO_PX = 1600;
export const CALIDAD_JPEG = 85;
/** Edad máxima de la caché: de sobra para clasificar y armar el batch. */
export const CACHE_MAX_EDAD_MS = 2 * 24 * 60 * 60 * 1000;

/** Lo mínimo de la API de sharp que se usa (no es dependencia directa). */
type SharpInstancia = {
  rotate(): SharpInstancia;
  resize(o: {
    width: number;
    height: number;
    fit: "inside";
    withoutEnlargement: boolean;
  }): SharpInstancia;
  jpeg(o: { quality: number; mozjpeg?: boolean }): SharpInstancia;
  toBuffer(): Promise<Buffer>;
};
export type SharpFn = (entrada: string | Buffer, opciones?: { failOn?: string }) => SharpInstancia;

let sharpCache: SharpFn | null | undefined;

/** Carga sharp desde Next (o directo, si algún día se agrega al proyecto). */
export function cargarSharp(): SharpFn | null {
  if (sharpCache !== undefined) return sharpCache;
  const desdeProyecto = createRequire(path.join(process.cwd(), "package.json"));
  try {
    const nextPkg = desdeProyecto.resolve("next/package.json");
    sharpCache = createRequire(nextPkg)("sharp") as SharpFn;
  } catch {
    try {
      sharpCache = desdeProyecto("sharp") as SharpFn;
    } catch {
      console.error(
        "[transcripcion] sharp no está disponible: las fotos se mandarán sin reducir.",
      );
      sharpCache = null;
    }
  }
  return sharpCache;
}

export type ImagenLista = { ruta: string; tamano: number; mime: string };

export function crearReductor(opts: {
  dir?: string;
  maxLado?: number;
  calidad?: number;
  sharp?: () => SharpFn | null;
} = {}) {
  const dir = opts.dir ?? path.join(os.tmpdir(), "cuantiva-transcripcion");
  const maxLado = opts.maxLado ?? MAX_LADO_PX;
  const calidad = opts.calidad ?? CALIDAD_JPEG;
  const obtenerSharp = opts.sharp ?? cargarSharp;

  /**
   * Devuelve la versión reducida (JPEG) de una imagen, o null si no se pudo:
   * en ese caso quien llama usa la original.
   */
  async function reducir(ruta: string): Promise<ImagenLista | null> {
    const sharp = obtenerSharp();
    if (!sharp) return null;
    try {
      const original = await stat(ruta);
      const clave = createHash("sha1")
        .update(`${ruta}|${original.size}|${original.mtimeMs}|${maxLado}|${calidad}`)
        .digest("hex");
      const destino = path.join(dir, `${clave}.jpg`);
      try {
        const hecha = await stat(destino);
        if (hecha.size > 0) return { ruta: destino, tamano: hecha.size, mime: "image/jpeg" };
      } catch {
        // no está en caché
      }
      const buffer = await sharp(ruta, { failOn: "none" })
        .rotate()
        .resize({ width: maxLado, height: maxLado, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: calidad, mozjpeg: true })
        .toBuffer();
      if (buffer.length === 0) return null;
      await mkdir(dir, { recursive: true });
      // Escritura atómica: nunca se lee un archivo a medio escribir.
      const temporal = path.join(dir, `${clave}.${randomUUID()}.tmp`);
      await writeFile(temporal, buffer);
      await rename(temporal, destino);
      return { ruta: destino, tamano: buffer.length, mime: "image/jpeg" };
    } catch (error) {
      console.error(
        "[transcripcion] no se pudo reducir una imagen; se manda la original:",
        error instanceof Error ? error.message : error,
      );
      return null;
    }
  }

  /** Borra de la caché lo más viejo que `maxEdadMs`. Nunca lanza. */
  async function limpiar(maxEdadMs = CACHE_MAX_EDAD_MS, ahora = Date.now()) {
    let nombres: string[];
    try {
      nombres = await readdir(dir);
    } catch {
      return 0;
    }
    let borrados = 0;
    for (const nombre of nombres) {
      const archivo = path.join(dir, nombre);
      try {
        const s = await stat(archivo);
        if (ahora - s.mtimeMs > maxEdadMs) {
          await unlink(archivo);
          borrados++;
        }
      } catch {
        // ya no existe o no se puede leer: se ignora
      }
    }
    return borrados;
  }

  return { reducir, limpiar, dir, borrarTodo: () => rm(dir, { recursive: true, force: true }) };
}

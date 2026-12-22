/**
 * Reducción de fotos con sharp real (viene con Next), sobre imágenes
 * generadas en una carpeta temporal. Sin red ni base de datos.
 */
import { cargarSharp, crearReductor } from "@/lib/transcripcion/reducir-imagen";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

type SharpCompleto = (
  entrada?: string | Buffer | { create: { width: number; height: number; channels: 3; background: string } },
) => {
  jpeg(o?: { quality: number }): ReturnType<SharpCompleto>;
  withMetadata(o: { orientation: number }): ReturnType<SharpCompleto>;
  toFile(ruta: string): Promise<unknown>;
  metadata(): Promise<{ width?: number; height?: number; orientation?: number; format?: string }>;
};

const sharp = cargarSharp() as unknown as SharpCompleto | null;
let dir = "";

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "prueba-reducir-"));
});
after(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function fotoDePrueba(nombre: string, ancho: number, alto: number, orientacion?: number) {
  const ruta = path.join(dir, nombre);
  let img = sharp!({ create: { width: ancho, height: alto, channels: 3, background: "#ffffff" } }).jpeg({
    quality: 95,
  });
  if (orientacion) img = img.withMetadata({ orientation: orientacion });
  await img.toFile(ruta);
  return ruta;
}

describe("reducir fotos antes de mandarlas", { skip: sharp ? false : "sharp no disponible" }, () => {
  it("una foto de celular grande baja a 1600 px en el lado largo, en JPEG", async () => {
    const original = await fotoDePrueba("grande.jpg", 4000, 3000);
    const r = crearReductor({ dir: path.join(dir, "cache1") });
    const res = await r.reducir(original);
    assert.ok(res);
    assert.equal(res.mime, "image/jpeg");
    const meta = await sharp!(res.ruta).metadata();
    assert.equal(meta.width, 1600);
    assert.equal(meta.height, 1200);
    assert.equal((await stat(res.ruta)).size, res.tamano);
  });

  it("endereza la foto según su orientación EXIF (la API no lee metadatos)", async () => {
    // Guardada apaisada (3000x2000) pero marcada como girada 90 grados.
    const original = await fotoDePrueba("girada.jpg", 3000, 2000, 6);
    const r = crearReductor({ dir: path.join(dir, "cache2") });
    const res = await r.reducir(original);
    assert.ok(res);
    const meta = await sharp!(res.ruta).metadata();
    assert.equal(meta.width, 1067);
    assert.equal(meta.height, 1600);
    assert.ok(!meta.orientation || meta.orientation === 1);
  });

  it("no agranda fotos chicas", async () => {
    const original = await fotoDePrueba("chica.jpg", 800, 600);
    const r = crearReductor({ dir: path.join(dir, "cache3") });
    const meta = await sharp!((await r.reducir(original))!.ruta).metadata();
    assert.equal(meta.width, 800);
    assert.equal(meta.height, 600);
  });

  it("usa la caché: la segunda vez no vuelve a procesar", async () => {
    const original = await fotoDePrueba("cache.jpg", 2000, 2000);
    let llamadas = 0;
    const r = crearReductor({
      dir: path.join(dir, "cache4"),
      sharp: () => {
        llamadas++;
        return cargarSharp();
      },
    });
    const a = await r.reducir(original);
    const b = await r.reducir(original);
    assert.equal(a?.ruta, b?.ruta);
    // cargarSharp se pide en cada llamada, pero el archivo no se regenera.
    assert.equal((await readdir(path.join(dir, "cache4"))).filter((n) => n.endsWith(".jpg")).length, 1);
    assert.equal(llamadas, 2);
  });

  it("si sharp no está o la imagen está dañada, devuelve null (se manda la original)", async () => {
    const original = await fotoDePrueba("normal.jpg", 1000, 1000);
    assert.equal(await crearReductor({ dir: path.join(dir, "c5"), sharp: () => null }).reducir(original), null);
    const danada = path.join(dir, "danada.jpg");
    await writeFile(danada, "esto no es una imagen");
    assert.equal(await crearReductor({ dir: path.join(dir, "c6") }).reducir(danada), null);
  });

  it("la limpieza borra solo lo viejo", async () => {
    const r = crearReductor({ dir: path.join(dir, "cache7") });
    const vieja = await r.reducir(await fotoDePrueba("v.jpg", 1000, 1000));
    const nueva = await r.reducir(await fotoDePrueba("n.jpg", 900, 900));
    const hace3dias = (Date.now() - 3 * 86_400_000) / 1000;
    await utimes(vieja!.ruta, hace3dias, hace3dias);
    assert.equal(await r.limpiar(), 1);
    const quedan = await readdir(path.join(dir, "cache7"));
    assert.deepEqual(quedan, [path.basename(nueva!.ruta)]);
  });
});

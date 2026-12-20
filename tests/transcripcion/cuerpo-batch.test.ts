import { LIMITE_API_BYTES_BATCH } from "@/lib/transcripcion/config";
import {
  bytesCuerpo,
  cuerpoBatch,
  empaquetar,
  largoBase64,
  MARCA_DATOS,
  preparar,
} from "@/lib/transcripcion/cuerpo-batch";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

/** Archivos en memoria en lugar del disco. */
const archivos = new Map<string, Buffer>([
  ["/a.jpg", Buffer.from("imagen-a-con-bytes-\u00ff\u0000\u0001")],
  ["/b.jpg", Buffer.alloc(1001, 7)],
  ["/c.pdf", Buffer.from("%PDF-1.4 contenido")],
]);
const leer = async (ruta: string) => {
  const b = archivos.get(ruta);
  if (!b) throw new Error("no existe");
  return b;
};

function solicitud(id: string, ruta: string, mime = "image/jpeg") {
  return preparar({
    custom_id: id,
    params: {
      model: "claude-opus-5-5",
      max_tokens: 16000,
      // Acentos: el cálculo de bytes debe contar UTF-8, no caracteres.
      system: "Transcribe el oficio de petición, ñandú incluido.",
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mime, data: MARCA_DATOS } },
            { type: "text", text: "Transcribe este documento." },
          ],
        },
      ],
    },
    archivo: { ruta, tamano: archivos.get(ruta)!.length },
  });
}

async function leerStream(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const partes: Buffer[] = [];
  const reader = stream.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    partes.push(Buffer.from(value));
  }
  return Buffer.concat(partes);
}

describe("cuerpo del batch en streaming", () => {
  it("el Content-Length es exacto y el JSON lleva los datos en base64", async () => {
    const items = [solicitud("doc-1", "/a.jpg"), solicitud("doc-2", "/b.jpg"), solicitud("doc-3", "/c.pdf")];
    const { contentLength, stream } = cuerpoBatch(items, leer);
    const cuerpo = await leerStream(stream);
    assert.equal(cuerpo.length, contentLength);

    const json = JSON.parse(cuerpo.toString("utf8")) as {
      requests: { custom_id: string; params: { messages: { content: { source?: { data: string } }[] }[] } }[];
    };
    assert.deepEqual(
      json.requests.map((r) => r.custom_id),
      ["doc-1", "doc-2", "doc-3"],
    );
    assert.equal(
      json.requests[1].params.messages[0].content[0].source!.data,
      archivos.get("/b.jpg")!.toString("base64"),
    );
    assert.ok(!cuerpo.toString("utf8").includes(MARCA_DATOS));
  });

  it("falla si el archivo cambió de tamaño (no envía un cuerpo inconsistente)", async () => {
    const s = solicitud("doc-1", "/a.jpg");
    const { stream } = cuerpoBatch([{ ...s, archivo: { ...s.archivo, tamano: s.archivo.tamano + 1 } }], leer);
    await assert.rejects(leerStream(stream), /cambió de tamaño/);
  });

  it("rechaza solicitudes sin archivo o con dos", () => {
    assert.throws(() =>
      preparar({ custom_id: "x", params: { a: 1 }, archivo: { ruta: "/a.jpg", tamano: 1 } }),
    );
    assert.throws(() =>
      preparar({
        custom_id: "x",
        params: { a: MARCA_DATOS, b: MARCA_DATOS },
        archivo: { ruta: "/a.jpg", tamano: 1 },
      }),
    );
  });

  it("largoBase64", () => {
    assert.equal(largoBase64(0), 0);
    assert.equal(largoBase64(1), 4);
    assert.equal(largoBase64(3), 4);
    assert.equal(largoBase64(4), 8);
    assert.equal(largoBase64(1001), Buffer.alloc(1001).toString("base64").length);
  });
});

describe("empaquetar", () => {
  const item = (bytes: number) => ({ bytes });

  it("respeta el máximo de bytes contando apertura, cierre y comas, en orden FIFO", () => {
    const items = [item(100), item(100), item(100), item(100)];
    const max = bytesCuerpo([item(100), item(100)]); // caben exactamente 2
    const { lote, resto } = empaquetar(items, max, 1000);
    assert.equal(lote.length, 2);
    assert.equal(resto.length, 2);
    assert.ok(bytesCuerpo(lote) <= max);
  });

  it("respeta el máximo de solicitudes", () => {
    const { lote } = empaquetar([item(1), item(1), item(1)], 1_000_000, 2);
    assert.equal(lote.length, 2);
  });

  it("no salta un documento grande para meter uno chico detrás (FIFO)", () => {
    const { lote, resto } = empaquetar([item(10), item(500), item(10)], bytesCuerpo([item(10), item(10)]), 100);
    assert.equal(lote.length, 1);
    assert.equal(resto.length, 2);
  });

  it("el primero entra aunque supere el tope configurado, nunca el límite real de la API", () => {
    assert.equal(empaquetar([item(5000)], 100, 10).lote.length, 1);
    assert.equal(empaquetar([item(LIMITE_API_BYTES_BATCH)], 100, 10).lote.length, 0);
  });
});

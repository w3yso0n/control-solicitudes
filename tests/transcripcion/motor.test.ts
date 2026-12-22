/**
 * Motor de transcripción con repositorio en memoria, API simulada y reloj
 * controlado: sin red, sin base de datos y sin clave real.
 */
import { ejecutarCiclo, resolverEnvioEnRevision } from "@/lib/transcripcion/motor";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  armar,
  clasificacion,
  error401,
  error429,
  error503,
  errorRed,
  transcripcionOk,
  uuid,
} from "./fakes";

const UN_MIN = 60_000;
const ciclo = (deps: Parameters<typeof ejecutarCiclo>[0]) =>
  ejecutarCiclo(deps, { actorId: null });

describe("encolado automático (barrido de pendientes sin cola)", () => {
  it("con la operación automática apagada no encola nada ni llama a la API", async () => {
    const t = armar({ automatica: false });
    t.doc("impreso:a");
    t.doc("impreso:b");
    const r = await ciclo(t.deps);
    assert.equal(r.encolados, 0);
    assert.equal(t.repo.filas.size, 0);
    assert.equal(t.api.llamadasMensaje, 0);
    assert.equal(t.api.llamadasCrearBatch, 0);
  });

  it("encendida: encola pendientes elegibles (también históricos), idempotente", async () => {
    const t = armar({ automatica: true });
    const a = t.doc("impreso:a");
    t.doc("impreso:capturado", { estatus: "capturado" });
    t.doc("impreso:portal", { portal: true });
    t.doc("impreso:abierto", { loteCerrado: false });
    const r1 = await ciclo(t.deps);
    assert.equal(r1.encolados, 1);
    assert.ok(t.repo.filaDe(a.id));
    t.reloj.avanzar(UN_MIN);
    const r2 = await ciclo(t.deps);
    assert.equal(r2.encolados, 0);
    assert.equal(t.repo.filas.size, 1, "sin filas duplicadas");
  });

  it("recupera un documento cuyo encolado al subir falló", async () => {
    const t = armar({ automatica: true });
    const ya = t.doc("impreso:ya");
    t.repo.encolar(ya.id, "lista");
    const perdido = t.doc("manuscrito:perdido"); // la subida no lo encoló
    const r = await ciclo(t.deps);
    assert.equal(r.encolados, 1);
    assert.equal(t.repo.filaDe(perdido.id)?.estado, "transcribiendo");
    assert.equal(t.repo.filaDe(ya.id)?.estado, "lista", "no toca lo ya terminado");
  });
});

describe("flujo: Haiku al instante y Sonnet/Opus por batch", () => {
  it("clasifica y envía en el mismo ciclo, enrutando por tipo", async () => {
    const t = armar();
    const impreso = t.doc("impreso:1");
    const manuscrito = t.doc("manuscrito:2");
    const mixto = t.doc("mixto:3");
    const heic = t.doc("impreso:4", { mimeType: "image/heic" });
    const capturado = t.doc("impreso:5", { estatus: "capturado" });
    for (const d of [impreso, manuscrito, mixto, heic, capturado]) t.repo.encolar(d.id);

    const r = await ciclo(t.deps);
    assert.equal(r.error, null);
    assert.equal(t.api.llamadasMensaje, 3, "HEIC y capturado no se envían a Haiku");
    assert.equal(t.repo.filaDe(heic.id)?.estado, "manual");
    assert.equal(t.repo.filaDe(capturado.id)?.estado, "omitida");

    const lotes = [...t.api.batches.values()];
    assert.equal(lotes.length, 2);
    const porModelo = Object.fromEntries(
      lotes.map((b) => [b.requests[0].params.model, b.requests.map((x) => x.custom_id).sort()]),
    );
    assert.deepEqual(porModelo["claude-sonnet-5-5"], [impreso.id]);
    assert.deepEqual(porModelo["claude-opus-5-5"], [manuscrito.id, mixto.id].sort());

    for (const b of lotes) {
      t.api.terminar(b.info.id, (_id, model) => ({
        type: "succeeded",
        message: transcripcionOk("Texto leído", model),
      }));
    }
    t.reloj.avanzar(UN_MIN);
    await ciclo(t.deps);
    for (const d of [impreso, manuscrito, mixto]) {
      assert.equal(t.repo.filaDe(d.id)?.estado, "lista");
    }
    assert.equal(t.api.llamadasCrearBatch, 2, "no se reenvió nada");
  });
});

describe("concurrencia y candado", () => {
  it("respeta el límite de llamadas simultáneas a Haiku", async () => {
    const t = armar({ concurrencia: 2 });
    for (let i = 0; i < 7; i++) t.repo.encolar(t.doc(`impreso:${i}`).id);
    await ciclo(t.deps);
    assert.equal(t.api.llamadasMensaje, 7);
    assert.ok(t.api.maxActivas <= 2, `máximo simultáneas: ${t.api.maxActivas}`);
  });

  it("dos ciclos a la vez: solo corre uno y nada se duplica", async () => {
    const t = armar();
    for (let i = 0; i < 5; i++) t.repo.encolar(t.doc(`manuscrito:${i}`).id);
    const [a, b] = await Promise.all([ciclo(t.deps), ciclo(t.deps)]);
    assert.equal([a, b].filter((r) => r.ejecutada).length, 1);
    assert.equal(t.api.llamadasMensaje, 5);
    assert.equal(t.api.llamadasCrearBatch, 1);
  });
});

describe("fallos de la clasificación", () => {
  it("429 con retry-after: espera lo indicado y termina", async () => {
    const t = armar({ concurrencia: 1 });
    t.repo.encolar(t.doc("impreso:a").id);
    t.api.responderMensaje = async (contenido, n) => {
      if (n === 1) throw error429(5000);
      return clasificacion(contenido.split(":")[0]);
    };
    await ciclo(t.deps);
    assert.ok(t.reloj.esperas.includes(5000));
    assert.equal(t.api.llamadasCrearBatch, 1);
  });

  it("401 detiene el ciclo y devuelve sin contar intento", async () => {
    const t = armar();
    const d = t.doc("impreso:a");
    t.repo.encolar(d.id);
    t.api.responderMensaje = async () => {
      throw error401();
    };
    const r = await ciclo(t.deps);
    assert.match(r.error ?? "", /401/);
    const f = t.repo.filaDe(d.id)!;
    assert.equal(f.estado, "en_cola");
    assert.equal(f.intentos, 0);
    assert.equal(t.api.llamadasCrearBatch, 0);
  });

  it("caída a media tanda de Haiku: sus documentos regresan a la cola", async () => {
    const t = armar();
    const d = t.doc("impreso:a");
    const f = t.repo.encolar(d.id);
    const envio = await t.repo.crearEnvio({
      etapa: "clasificacion",
      modo: "sincrono",
      modelo: "claude-haiku-5-5",
      solicitudes: 1,
      creadoPor: null,
    });
    await t.repo.reclamar("clasificacion", envio, [f.id]);
    t.reloj.avanzar(31 * UN_MIN);
    await ciclo(t.deps);
    assert.equal(t.repo.envs.get(envio)?.estatus, "fallido");
    assert.equal(t.repo.filaDe(d.id)?.estado, "transcribiendo", "se reclasificó y envió");
  });
});

describe("conciliación aislada", () => {
  it("un 404 en un batch no bloquea los demás ni la clasificación", async () => {
    const t = armar();
    const a = t.doc("impreso:a");
    const b = t.doc("impreso:b");
    t.repo.encolar(a.id);
    await ciclo(t.deps); // a sale en batch 1
    t.reloj.avanzar(UN_MIN);
    t.repo.encolar(b.id);
    await ciclo(t.deps); // b sale en batch 2
    const [lote1, lote2] = [...t.api.batches.values()];
    lote1.noEncontrado = true;
    t.api.terminar(lote2.info.id, (_id, model) => ({
      type: "succeeded",
      message: transcripcionOk("ok", model),
    }));
    const c = t.doc("manuscrito:c");
    t.repo.encolar(c.id);

    t.reloj.avanzar(UN_MIN);
    const r = await ciclo(t.deps);
    assert.equal(r.error, null, "el 404 no es un error global");
    const envio1 = [...t.repo.envs.values()].find((e) => e.batchId === lote1.info.id)!;
    assert.equal(envio1.estatus, "revision");
    assert.equal(t.repo.filaDe(a.id)?.estado, "transcribiendo", "no se reenvía solo");
    assert.equal(t.repo.filaDe(b.id)?.estado, "lista");
    assert.equal(t.repo.filaDe(c.id)?.estado, "transcribiendo", "la clasificación siguió");
  });
});

describe("creación de batch sin confirmar: revisión manual, nunca reenvío", () => {
  it("5xx al crear: revisión manual sin batchId y no se reenvía en ciclos siguientes", async () => {
    const t = armar();
    const d = t.doc("impreso:a");
    t.repo.encolar(d.id);
    t.api.falloCrear = (n) => (n === 1 ? error503() : null);
    const r = await ciclo(t.deps);
    assert.equal(r.error, null, "es aviso, no alerta");
    assert.ok(r.avisos.length > 0);
    const envio = [...t.repo.envs.values()].find((e) => e.modo === "batch")!;
    assert.equal(envio.estatus, "revision");
    assert.equal(envio.batchId, null);

    for (let i = 0; i < 3; i++) {
      t.reloj.avanzar(40 * UN_MIN);
      await ciclo(t.deps);
    }
    assert.equal(t.api.llamadasCrearBatch, 1, "sin reenvío automático");
    assert.equal(t.repo.filaDe(d.id)?.estado, "transcribiendo");
  });

  it("varios lotes con los mismos ids de documento: no asocia ninguno ni reenvía", async () => {
    const t = armar();
    const a = t.doc("impreso:a");
    const b = t.doc("impreso:b");
    t.repo.encolar(a.id);
    t.repo.encolar(b.id);
    // El batch sí se crea en Anthropic, pero la respuesta se pierde.
    t.api.perderRespuesta = (n) => n === 1;
    await ciclo(t.deps);
    // Otros lotes en Anthropic con exactamente los mismos ids (otro intento, otro sistema).
    t.api.agregarExterno("msgbatch_otro_1", [a.id, b.id], "ended", t.reloj.ahora);
    t.api.agregarExterno("msgbatch_otro_2", [a.id, b.id], "ended", t.reloj.ahora);
    for (const lote of t.api.batches.values()) {
      if (lote.info.processing_status !== "ended") {
        t.api.terminar(lote.info.id, (_id, model) => ({
          type: "succeeded",
          message: transcripcionOk("ok", model),
        }));
      }
    }

    for (let i = 0; i < 3; i++) {
      t.reloj.avanzar(40 * UN_MIN);
      await ciclo(t.deps);
    }
    const envio = [...t.repo.envs.values()].find((e) => e.modo === "batch")!;
    assert.equal(envio.estatus, "revision");
    assert.equal(envio.batchId, null, "no se asoció a ningún lote por coincidencia de ids");
    assert.equal(t.api.llamadasCrearBatch, 1, "no se reenvió");
    assert.equal(t.repo.filaDe(a.id)?.estado, "transcribiendo");
    assert.equal(t.repo.filaDe(b.id)?.estado, "transcribiendo");
  });

  it("caída a medio envío de un batch: revisión manual, no reenvío", async () => {
    const t = armar();
    const d = t.doc("impreso:a");
    t.repo.encolar(d.id, "por_transcribir", { modelo: "claude-sonnet-5-5", tipoDocumento: "impreso" });
    const envio = await t.repo.crearEnvio({
      etapa: "transcripcion",
      modo: "batch",
      modelo: "claude-sonnet-5-5",
      solicitudes: 1,
      creadoPor: null,
    });
    await t.repo.reclamar("transcripcion", envio, [t.repo.filaDe(d.id)!.id]);
    t.reloj.avanzar(31 * UN_MIN);
    await ciclo(t.deps);
    assert.equal(t.repo.envs.get(envio)?.estatus, "revision");
    assert.equal(t.api.llamadasCrearBatch, 0);
  });

  it("red cortada al crear: revisión manual", async () => {
    const t = armar();
    t.repo.encolar(t.doc("impreso:a").id);
    t.api.falloCrear = () => errorRed();
    await ciclo(t.deps);
    assert.equal([...t.repo.envs.values()].find((e) => e.modo === "batch")?.estatus, "revision");
  });

  it("429 al crear: rechazo explícito, regresa a la cola y se reenvía después", async () => {
    const t = armar();
    const d = t.doc("impreso:a");
    t.repo.encolar(d.id);
    t.api.falloCrear = (n) => (n === 1 ? error429(1000) : null);
    const r = await ciclo(t.deps);
    assert.equal(r.error, null);
    assert.equal(t.repo.filaDe(d.id)?.estado, "por_transcribir");
    assert.equal(t.repo.filaDe(d.id)?.intentos, 0, "no cuenta intento");
    t.reloj.avanzar(UN_MIN);
    await ciclo(t.deps);
    assert.equal(t.api.llamadasCrearBatch, 2);
    assert.equal(t.repo.filaDe(d.id)?.estado, "transcribiendo");
  });

  it("falla local del cuerpo (archivo cambió): se demuestra que no se creó y vuelve a la cola", async () => {
    const t = armar();
    const d = t.doc("impreso:a");
    t.repo.encolar(d.id);
    // Haiku lee bien; al armar el batch el archivo ya mide otra cosa.
    let lecturas = 0;
    t.archivos.alterarAlLeer = (_ruta, b) => (++lecturas > 1 ? Buffer.concat([b, Buffer.from("x")]) : b);
    await ciclo(t.deps);
    const envio = [...t.repo.envs.values()].find((e) => e.modo === "batch")!;
    assert.equal(envio.estatus, "fallido");
    assert.equal(t.repo.filaDe(d.id)?.estado, "por_transcribir");
    assert.equal(t.api.batches.size, 0);
  });
});

describe("resolución manual", () => {
  async function enRevision() {
    const t = armar();
    const d = t.doc("impreso:a");
    t.repo.encolar(d.id);
    t.api.falloCrear = (n) => (n === 1 ? error503() : null);
    await ciclo(t.deps);
    const envio = [...t.repo.envs.values()].find((e) => e.modo === "batch")!;
    return { t, d, envio };
  }

  it("pasar a captura manual", async () => {
    const { t, d, envio } = await enRevision();
    const r = await resolverEnvioEnRevision(t.repo, envio.id, "manual");
    assert.deepEqual(r, { ok: true, documentos: 1 });
    assert.equal(t.repo.filaDe(d.id)?.estado, "manual");
    assert.equal(t.repo.envs.get(envio.id)?.estatus, "fallido");
  });

  it("reenviar (decisión del administrador)", async () => {
    const { t, d, envio } = await enRevision();
    await resolverEnvioEnRevision(t.repo, envio.id, "reenviar");
    assert.equal(t.repo.filaDe(d.id)?.estado, "por_transcribir");
    t.reloj.avanzar(UN_MIN);
    await ciclo(t.deps);
    assert.equal(t.api.llamadasCrearBatch, 2);
  });

  it("no resuelve envíos que no están en revisión", async () => {
    const { t } = await enRevision();
    const r = await resolverEnvioEnRevision(t.repo, uuid(), "reenviar");
    assert.equal(r.ok, false);
  });
});

describe("resultados de batch", () => {
  it("expirado cuenta intento y regresa a la cola; invalid_request pasa a manual", async () => {
    const t = armar();
    const a = t.doc("impreso:a");
    const b = t.doc("impreso:b");
    t.repo.encolar(a.id);
    t.repo.encolar(b.id);
    await ciclo(t.deps);
    const [lote] = [...t.api.batches.values()];
    t.api.terminar(lote.info.id, (id) =>
      id === a.id
        ? { type: "expired" }
        : { type: "errored", error: { error: { type: "invalid_request_error", message: "x" } } },
    );
    t.reloj.avanzar(UN_MIN);
    await ciclo(t.deps);
    assert.equal(t.repo.filaDe(b.id)?.estado, "manual");
    const fa = t.repo.filaDe(a.id)!;
    assert.equal(fa.intentos, 1);
    assert.equal(fa.estado, "transcribiendo", "regresó a la cola y salió en un batch nuevo");
  });

});

describe("lote creado pero sin poder guardar su id", () => {
  it("no libera ni reenvía: queda en revisión y los ciclos siguientes no crean otro lote", async () => {
    const t = armar();
    const d = t.doc("impreso:a");
    t.repo.encolar(d.id);
    // Falla solo el guardado del batchId (la creación en Anthropic sí ocurre).
    t.repo.fallarActualizarEnvio = (cambios) => Boolean(cambios.batchId);
    const r = await ciclo(t.deps);
    assert.equal(t.api.batches.size, 1, "el lote sí existe en Anthropic");
    assert.ok(r.avisos.length > 0);
    const envio = [...t.repo.envs.values()].find((e) => e.modo === "batch")!;
    assert.equal(envio.estatus, "revision");
    assert.match(envio.error ?? "", /msgbatch_0001/);
    assert.equal(t.repo.filaDe(d.id)?.estado, "transcribiendo", "las filas siguen tomadas");

    t.repo.fallarActualizarEnvio = () => false;
    for (let i = 0; i < 3; i++) {
      t.reloj.avanzar(40 * UN_MIN);
      await ciclo(t.deps);
    }
    assert.equal(t.api.llamadasCrearBatch, 1, "nunca se creó otro lote");
    assert.equal(t.repo.filaDe(d.id)?.estado, "transcribiendo");
  });

  it("si además falla pasar a revisión, la recuperación lo deja en revisión (nunca en la cola)", async () => {
    const t = armar();
    const d = t.doc("impreso:a");
    t.repo.encolar(d.id);
    // Falla cualquier actualización posterior a la creación del lote.
    t.repo.fallarActualizarEnvio = (cambios) =>
      Boolean(cambios.batchId) || cambios.estatus === "revision";
    await ciclo(t.deps);
    const envio = [...t.repo.envs.values()].find((e) => e.modo === "batch")!;
    assert.equal(envio.estatus, "preparando");

    t.repo.fallarActualizarEnvio = () => false;
    t.reloj.avanzar(31 * UN_MIN);
    await ciclo(t.deps);
    assert.equal(t.repo.envs.get(envio.id)?.estatus, "revision");
    t.reloj.avanzar(40 * UN_MIN);
    await ciclo(t.deps);
    assert.equal(t.api.llamadasCrearBatch, 1);
    assert.equal(t.repo.filaDe(d.id)?.estado, "transcribiendo");
  });

  it("respuesta 200 ilegible (error inesperado) no se trata como rechazo", async () => {
    const t = armar();
    t.repo.encolar(t.doc("impreso:a").id);
    t.api.falloCrear = () => new SyntaxError("Unexpected token");
    await ciclo(t.deps);
    const envio = [...t.repo.envs.values()].find((e) => e.modo === "batch")!;
    assert.equal(envio.estatus, "revision");
  });
});

describe("archivo que no está en el disco donde corre el ciclo", () => {
  it("queda en error (reintentable), no en captura manual, y no se envía a la API", async () => {
    const t = armar();
    const perdido = t.repo.agregarDoc(); // sin archivo en disco
    const heic = t.doc("impreso:h", { mimeType: "image/heic" });
    t.repo.encolar(perdido.id);
    t.repo.encolar(heic.id);
    await ciclo(t.deps);
    const f = t.repo.filaDe(perdido.id)!;
    assert.equal(f.estado, "error");
    assert.match(f.ultimoError ?? "", /No se encontró el archivo/);
    assert.equal(t.repo.filaDe(heic.id)?.estado, "manual", "HEIC sigue siendo manual");
    assert.equal(t.api.llamadasMensaje, 0);
    assert.equal(t.api.llamadasCrearBatch, 0);
  });

  it("también al preparar el lote de transcripción", async () => {
    const t = armar();
    const d = t.repo.agregarDoc();
    t.repo.encolar(d.id, "por_transcribir", { modelo: "claude-sonnet-5-5", tipoDocumento: "impreso" });
    await ciclo(t.deps);
    assert.equal(t.repo.filaDe(d.id)?.estado, "error");
    assert.equal(t.api.llamadasCrearBatch, 0);
  });
});

describe("fotos reducidas antes de mandarlas", () => {
  /** La versión reducida vive en otra ruta con otro contenido. */
  function conReductor(t: ReturnType<typeof armar>) {
    t.archivos.reducir = async (ruta) => {
      const original = t.archivos.datos.get(ruta);
      if (!original) return null;
      const reducida = Buffer.from(`${original.toString("utf8")}|reducida`);
      const destino = `${ruta}.reducida.jpg`;
      t.archivos.datos.set(destino, reducida);
      return { ruta: destino, tamano: reducida.length, mime: "image/jpeg" };
    };
  }

  it("Haiku y el lote reciben la versión reducida, como JPEG", async () => {
    const t = armar();
    conReductor(t);
    const d = t.doc("impreso:a", { mimeType: "image/png" });
    t.repo.encolar(d.id);
    const vistos: string[] = [];
    t.api.responderMensaje = async (contenido) => {
      vistos.push(contenido);
      return clasificacion("impreso");
    };
    await ciclo(t.deps);
    assert.deepEqual(vistos, ["impreso:a|reducida"]);
    const [lote] = [...t.api.batches.values()];
    assert.equal(lote.requests.length, 1);
    const bloque = (lote.requests[0].params as unknown as {
      messages: { content: { source: { media_type: string; data: string } }[] }[];
    }).messages[0].content[0].source;
    assert.equal(bloque.media_type, "image/jpeg");
    assert.equal(Buffer.from(bloque.data, "base64").toString("utf8"), "impreso:a|reducida");
  });

  it("una foto original enorme se puede leer si la reducida cabe en el límite", async () => {
    const t = armar({ maxBytesImagen: 1000 });
    conReductor(t);
    const d = t.doc("x".repeat(5000)); // original de 5000 bytes, sobre el límite
    t.repo.encolar(d.id);
    t.api.responderMensaje = async () => clasificacion("manuscrito");
    t.archivos.reducir = async (ruta) => {
      const destino = `${ruta}.r.jpg`;
      t.archivos.datos.set(destino, Buffer.from("chica"));
      return { ruta: destino, tamano: 5, mime: "image/jpeg" };
    };
    await ciclo(t.deps);
    assert.equal(t.repo.filaDe(d.id)?.estado, "transcribiendo");
  });

  it("si no se puede reducir, se manda la original (como antes)", async () => {
    const t = armar();
    t.archivos.reducir = async () => null;
    const d = t.doc("impreso:a");
    t.repo.encolar(d.id);
    const vistos: string[] = [];
    t.api.responderMensaje = async (contenido) => {
      vistos.push(contenido);
      return clasificacion("impreso");
    };
    await ciclo(t.deps);
    assert.deepEqual(vistos, ["impreso:a"]);
    assert.equal(t.repo.filaDe(d.id)?.estado, "transcribiendo");
  });

  it("los PDF no se reducen", async () => {
    const t = armar();
    let llamadas = 0;
    t.archivos.reducir = async () => {
      llamadas++;
      return null;
    };
    t.repo.encolar(t.doc("impreso:pdf", { mimeType: "application/pdf" }).id);
    await ciclo(t.deps);
    assert.equal(llamadas, 0);
  });
});

describe("razonamiento según el tipo de hoja", () => {
  it("con el mismo modelo, un solo lote: impresas en bajo y manuscritas/mixtas en medio", async () => {
    const t = armar({
      modeloImpreso: "claude-sonnet-5-6",
      modeloManuscrito: "claude-sonnet-5-6",
      esfuerzoImpreso: "low",
      esfuerzoManuscrito: "medium",
    });
    const impreso = t.doc("impreso:1");
    const manuscrito = t.doc("manuscrito:2");
    const mixto = t.doc("mixto:3");
    for (const d of [impreso, manuscrito, mixto]) t.repo.encolar(d.id);
    await ciclo(t.deps);
    const lotes = [...t.api.batches.values()];
    assert.equal(lotes.length, 1, "mismo modelo: un solo lote");
    const esfuerzo = Object.fromEntries(
      lotes[0].requests.map((r) => [
        r.custom_id,
        (r.params as unknown as { output_config: { effort: string } }).output_config.effort,
      ]),
    );
    assert.equal(esfuerzo[impreso.id], "low");
    assert.equal(esfuerzo[manuscrito.id], "medium");
    assert.equal(esfuerzo[mixto.id], "medium");
    assert.ok(lotes[0].requests.every((r) => r.params.model === "claude-sonnet-5-6"));
  });

  it("si no se sabe el tipo, usa el razonamiento de manuscritas (el seguro)", async () => {
    const t = armar({ esfuerzoImpreso: "low", esfuerzoManuscrito: "medium" });
    const d = t.doc("x:1");
    t.repo.encolar(d.id, "por_transcribir", { modelo: "claude-sonnet-5-5", tipoDocumento: null });
    await ciclo(t.deps);
    const [lote] = [...t.api.batches.values()];
    assert.equal(
      (lote.requests[0].params as unknown as { output_config: { effort: string } }).output_config.effort,
      "medium",
    );
  });
});

describe("respuesta que no se ajusta al formato (Sonnet 5.6)", () => {
  it("en el lote: cuenta un intento y se reenvía; no se va a captura manual", async () => {
    const t = armar();
    const d = t.doc("impreso:a");
    t.repo.encolar(d.id);
    await ciclo(t.deps);
    const [lote] = [...t.api.batches.values()];
    t.api.terminar(lote.info.id, () => ({
      type: "succeeded",
      message: { content: [{ type: "text", text: '{"legible":tr' }], stop_reason: "schema_enforcement_failed", model: "claude-sonnet-5-6" },
    }));
    t.reloj.avanzar(UN_MIN);
    await ciclo(t.deps);
    const f = t.repo.filaDe(d.id)!;
    assert.equal(f.intentos, 1);
    assert.equal(f.estado, "transcribiendo", "salió en un lote nuevo");
    assert.equal(t.api.llamadasCrearBatch, 2);
  });

  it("en la clasificación: cuenta intento y queda en cola, sin ir a manual", async () => {
    const t = armar({ concurrencia: 1, tandaClasificacion: 1 });
    const d = t.doc("impreso:a");
    t.repo.encolar(d.id);
    t.api.responderMensaje = async (_c, n) =>
      n === 1
        ? { content: [{ type: "text", text: "" }], stop_reason: "schema_enforcement_failed", model: "claude-haiku-5-5" }
        : clasificacion("impreso");
    await ciclo(t.deps);
    const f = t.repo.filaDe(d.id)!;
    assert.equal(f.intentos, 0, "al clasificar bien se reinicia el contador");
    assert.equal(f.estado, "transcribiendo", "se reintentó en el mismo ciclo y siguió");
  });
});

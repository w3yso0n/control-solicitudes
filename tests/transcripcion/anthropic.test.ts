/**
 * Cliente de la API con fetch simulado: ninguna llamada sale a la red y la
 * clave es un valor falso de prueba.
 */
import {
  AnthropicError,
  clasificarError,
  crearBatch,
  crearMensaje,
  leerResultados,
} from "@/lib/transcripcion/anthropic";
import { conReintentos } from "@/lib/transcripcion/reintentos";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

const CLAVE_FALSA = "clave-falsa-de-prueba";
const fetchOriginal = globalThis.fetch;
const claveOriginal = process.env.ANTHROPIC_API_KEY;

type Llamada = { url: string; init: RequestInit & { duplex?: string } };
let llamadas: Llamada[] = [];

function simularFetch(respuestas: (Response | Error)[]) {
  llamadas = [];
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    llamadas.push({ url: String(url), init: init ?? {} });
    const r = respuestas.shift();
    if (!r) throw new Error("sin respuesta simulada");
    if (r instanceof Error) throw r;
    return r;
  }) as typeof fetch;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const mensajeOk = {
  content: [{ type: "text", text: '{"tipo":"impreso","motivo":"a máquina"}' }],
  stop_reason: "end_turn",
  model: "claude-haiku-5-5",
};

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = CLAVE_FALSA;
});
afterEach(() => {
  globalThis.fetch = fetchOriginal;
  if (claveOriginal === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = claveOriginal;
});

describe("crearMensaje (API normal, clasificación)", () => {
  it("llama a /v1/messages con cabeceras de versión y clave", async () => {
    simularFetch([json(200, mensajeOk)]);
    const msg = await crearMensaje({ model: "claude-haiku-5-5" }, { timeoutMs: 1000 });
    assert.equal(msg.model, "claude-haiku-5-5");
    assert.equal(llamadas.length, 1);
    assert.equal(llamadas[0].url, "https://api.anthropic.com/v1/messages");
    const h = llamadas[0].init.headers as Record<string, string>;
    assert.equal(h["anthropic-version"], "2026-10-21");
    assert.equal(h["x-api-key"], CLAVE_FALSA);
    assert.ok(llamadas[0].init.signal, "debe llevar límite de tiempo");
  });

  it("429 con retry-after es reintentable y trae la espera", async () => {
    simularFetch([
      json(429, { error: { type: "rate_limit_error", message: "lento" } }, { "retry-after": "12" }),
    ]);
    const error = await crearMensaje({}, { timeoutMs: 1000 }).catch((e) => e);
    assert.ok(error instanceof AnthropicError);
    assert.equal(error.status, 429);
    assert.equal(error.reintentable, true);
    assert.equal(error.esperaMs, 12_000);
    assert.equal(error.config, false);
  });

  it("529 y 5xx son reintentables; 400 no; 401/403/404 detienen el ciclo", async () => {
    for (const [status, reintentable, config] of [
      [529, true, false],
      [503, true, false],
      [400, false, false],
      [401, false, true],
      [404, false, true],
    ] as const) {
      simularFetch([json(status, { error: { type: "x", message: "y" } })]);
      const e = (await crearMensaje({}, { timeoutMs: 1000 }).catch((x) => x)) as AnthropicError;
      assert.equal(e.reintentable, reintentable, `status ${status}`);
      assert.equal(e.config, config, `status ${status}`);
    }
  });

  it("error de red o tiempo agotado: reintentable e incierto", async () => {
    const timeout = new Error("timeout");
    timeout.name = "TimeoutError";
    simularFetch([timeout]);
    const e = (await crearMensaje({}, { timeoutMs: 1000 }).catch((x) => x)) as AnthropicError;
    assert.equal(e.tipo, "timeout");
    assert.equal(e.reintentable, true);
    assert.equal(e.incierto, true);
  });

  it("los mensajes de error nunca incluyen la clave", async () => {
    simularFetch([json(401, { error: { type: "authentication_error", message: "invalid x-api-key" } })]);
    const e = (await crearMensaje({}, { timeoutMs: 1000 }).catch((x) => x)) as AnthropicError;
    assert.ok(!e.message.includes(CLAVE_FALSA));
  });

  it("sin clave configurada no llama a la API", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    simularFetch([json(200, mensajeOk)]);
    const e = (await crearMensaje({}, { timeoutMs: 1000 }).catch((x) => x)) as AnthropicError;
    assert.equal(e.tipo, "sin_clave");
    assert.equal(llamadas.length, 0);
  });

  it("con reintentos: 429 -> 529 -> 200 termina bien respetando retry-after", async () => {
    simularFetch([
      json(429, { error: { type: "rate_limit_error" } }, { "retry-after": "2" }),
      json(529, { error: { type: "overloaded_error" } }),
      json(200, mensajeOk),
    ]);
    const esperas: number[] = [];
    let ahora = 0;
    const msg = await conReintentos(
      () => crearMensaje({}, { timeoutMs: 1000 }),
      clasificarError,
      {
        intentos: 4,
        limite: 120_000,
        maxEsperaMs: 60_000,
        reloj: () => ahora,
        esperar: async (ms) => {
          esperas.push(ms);
          ahora += ms;
        },
        azar: () => 0,
      },
    );
    assert.equal(msg.model, "claude-haiku-5-5");
    assert.equal(llamadas.length, 3);
    assert.equal(esperas[0], 2000); // retry-after
    assert.equal(esperas.length, 2);
  });
});

describe("crearBatch (transcripción)", () => {
  it("envía a /v1/messages/batches en streaming con Content-Length", async () => {
    simularFetch([
      json(200, {
        id: "msgbatch_prueba",
        processing_status: "in_progress",
        request_counts: { processing: 1, succeeded: 0, errored: 0, canceled: 0, expired: 0 },
        created_at: "2026-12-20T00:00:00Z",
        ended_at: null,
        expires_at: "2026-12-21T00:00:00Z",
        results_url: null,
      }),
    ]);
    const cuerpo = '{"requests":[]}';
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(cuerpo));
        c.close();
      },
    });
    const info = await crearBatch({ contentLength: cuerpo.length, stream }, { timeoutMs: 1000 });
    assert.equal(info.id, "msgbatch_prueba");
    assert.equal(llamadas[0].url, "https://api.anthropic.com/v1/messages/batches");
    const h = llamadas[0].init.headers as Record<string, string>;
    assert.equal(h["content-length"], String(cuerpo.length));
    assert.equal(llamadas[0].init.duplex, "half");
    assert.equal(llamadas[0].init.body, stream);
  });

  it("si se corta sin respuesta, el error es incierto (no se reenvía a ciegas)", async () => {
    simularFetch([new TypeError("fetch failed")]);
    const stream = new ReadableStream<Uint8Array>({ start: (c) => c.close() });
    const e = (await crearBatch({ contentLength: 0, stream }, { timeoutMs: 1000 }).catch(
      (x) => x,
    )) as AnthropicError;
    assert.equal(e.incierto, true);
  });
});

describe("leerResultados", () => {
  it("lee .jsonl aunque las líneas lleguen partidas entre fragmentos", async () => {
    const lineas = [
      { custom_id: "a", result: { type: "succeeded", message: mensajeOk } },
      { custom_id: "b", result: { type: "expired" } },
    ]
      .map((l) => JSON.stringify(l))
      .join("\n");
    const mitad = Math.floor(lineas.length / 2);
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode(lineas.slice(0, mitad)));
        c.enqueue(enc.encode(lineas.slice(mitad)));
        c.close();
      },
    });
    simularFetch([new Response(body, { status: 200 })]);
    const ids: string[] = [];
    for await (const r of leerResultados("msgbatch_prueba")) ids.push(r.custom_id);
    assert.deepEqual(ids, ["a", "b"]);
    assert.equal(
      llamadas[0].url,
      "https://api.anthropic.com/v1/messages/batches/msgbatch_prueba/results",
    );
  });
});

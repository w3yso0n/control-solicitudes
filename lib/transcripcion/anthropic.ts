/**
 * Cliente mínimo de la API de Anthropic: Messages (clasificación, al
 * instante) y Message Batches (transcripción, 50 % más barato).
 *
 * Solo servidor. La clave se lee de ANTHROPIC_API_KEY en cada llamada y nunca
 * se devuelve, registra ni se incluye en mensajes de error.
 *
 * Usa HTTP directo porque el SDK oficial (@anthropic-ai/sdk) no está instalado
 * en el proyecto. `fetch` se toma de globalThis en cada llamada (las pruebas
 * lo sustituyen por un mock).
 */

import {
  conReintentos,
  parsearRetryAfter,
  type ErrorReintentable,
} from "@/lib/transcripcion/reintentos";

const API_BASE = "https://api.anthropic.com/v1";
const API_VERSION = "2026-10-21";

export type BatchInfo = {
  id: string;
  processing_status: "in_progress" | "canceling" | "ended";
  request_counts: {
    processing: number;
    succeeded: number;
    errored: number;
    canceled: number;
    expired: number;
  };
  created_at: string;
  ended_at: string | null;
  expires_at: string;
  results_url: string | null;
};

export type MensajeRespuesta = {
  content: { type: string; text?: string }[];
  stop_reason: string | null;
  model: string;
};

export type BatchResultLine = {
  custom_id: string;
  result:
    | { type: "succeeded"; message: MensajeRespuesta }
    | {
        type: "errored";
        error: { type?: string; error?: { type?: string; message?: string } };
      }
    | { type: "canceled" }
    | { type: "expired" };
};

/**
 * Error de la API sin datos sensibles.
 * - `reintentable`: 408/429/5xx/529, red o tiempo agotado.
 * - `incierto`: la petición pudo llegar a procesarse (red o tiempo agotado
 *   después de enviar). Para crear batches esto importa: no se reenvía a ciegas.
 * - `config`: clave inválida, sin permiso o modelo inexistente; no tiene caso
 *   seguir el ciclo.
 */
export class AnthropicError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly tipo: string,
    readonly opciones: {
      reintentable?: boolean;
      incierto?: boolean;
      esperaMs?: number;
      config?: boolean;
    } = {},
  ) {
    super(message);
    this.name = "AnthropicError";
  }
  get reintentable() {
    return Boolean(this.opciones.reintentable);
  }
  get incierto() {
    return Boolean(this.opciones.incierto);
  }
  get esperaMs() {
    return this.opciones.esperaMs;
  }
  get config() {
    return Boolean(this.opciones.config);
  }
}

export function apiConfigurada(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

function headers(json = true): Record<string, string> {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) {
    throw new AnthropicError(
      "Falta configurar ANTHROPIC_API_KEY en el servidor",
      0,
      "sin_clave",
      { config: true },
    );
  }
  return {
    "x-api-key": key,
    "anthropic-version": API_VERSION,
    ...(json ? { "content-type": "application/json" } : {}),
  };
}

const REINTENTABLES = new Set([408, 429, 500, 502, 503, 504, 529]);


/** Convierte una respuesta de error en un mensaje seguro (sin cabeceras ni clave). */
export async function errorDeRespuesta(res: Response): Promise<AnthropicError> {
  let tipo = "http_error";
  let mensaje = `La API respondió ${res.status}`;
  try {
    const data = (await res.json()) as {
      error?: { type?: string; message?: string };
    };
    if (data.error?.type) tipo = data.error.type;
    if (data.error?.message) {
      mensaje = `${mensaje}: ${data.error.message.slice(0, 300)}`;
    }
  } catch {
    // cuerpo no JSON: se queda el mensaje genérico
  }
  return new AnthropicError(mensaje, res.status, tipo, {
    reintentable: REINTENTABLES.has(res.status),
    esperaMs: parsearRetryAfter(res.headers.get("retry-after")),
    config: res.status === 401 || res.status === 403 || res.status === 404,
  });
}

/** Error de red o tiempo agotado: reintentable pero incierto. */
function errorDeRed(error: unknown): AnthropicError {
  const timeout =
    error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
  return new AnthropicError(
    timeout ? "La API no respondió a tiempo" : "No se pudo conectar con la API",
    0,
    timeout ? "timeout" : "red",
    { reintentable: true, incierto: true },
  );
}

async function pedir(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  try {
    return await globalThis.fetch(url, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof AnthropicError) throw error;
    throw errorDeRed(error);
  }
}

export function clasificarError(error: unknown): ErrorReintentable {
  if (error instanceof AnthropicError) {
    return { reintentable: error.reintentable, esperaMs: error.esperaMs };
  }
  return { reintentable: false };
}

/* --------------------------------- Messages -------------------------------- */

/** Una llamada normal a /v1/messages (sin reintentos: los maneja quien llama). */
export async function crearMensaje(
  params: Record<string, unknown>,
  opts: { timeoutMs: number },
): Promise<MensajeRespuesta> {
  const res = await pedir(
    `${API_BASE}/messages`,
    { method: "POST", headers: headers(), body: JSON.stringify(params) },
    opts.timeoutMs,
  );
  if (!res.ok) throw await errorDeRespuesta(res);
  return (await res.json()) as MensajeRespuesta;
}

/* ------------------------------ Message Batches ---------------------------- */

/**
 * Crea un batch con el cuerpo en streaming. No reintenta: un stream no se
 * puede reenviar y, si la respuesta se pierde, el batch pudo haberse creado.
 */
export async function crearBatch(
  cuerpo: { contentLength: number; stream: ReadableStream<Uint8Array> },
  opts: { timeoutMs: number },
): Promise<BatchInfo> {
  const init = {
    method: "POST",
    headers: { ...headers(), "content-length": String(cuerpo.contentLength) },
    body: cuerpo.stream,
    duplex: "half",
  } as RequestInit;
  const res = await pedir(`${API_BASE}/messages/batches`, init, opts.timeoutMs);
  if (!res.ok) throw await errorDeRespuesta(res);
  return (await res.json()) as BatchInfo;
}

/** GET con reintentos cortos: leer no cuesta ni duplica nada. */
async function getJson<T>(url: string, limite: number): Promise<T> {
  return conReintentos(
    async () => {
      const res = await pedir(url, { headers: headers(false) }, 30_000);
      if (!res.ok) throw await errorDeRespuesta(res);
      return (await res.json()) as T;
    },
    clasificarError,
    { intentos: 3, limite, maxEsperaMs: 15_000 },
  );
}

export async function obtenerBatch(batchId: string, limite: number): Promise<BatchInfo> {
  return getJson<BatchInfo>(
    `${API_BASE}/messages/batches/${encodeURIComponent(batchId)}`,
    limite,
  );
}

/**
 * Recorre los resultados (.jsonl) línea por línea sin cargarlos completos en
 * memoria. El orden no coincide con el de envío: usar custom_id.
 */
export async function* leerResultados(
  batchId: string,
): AsyncGenerator<BatchResultLine> {
  const res = await pedir(
    `${API_BASE}/messages/batches/${encodeURIComponent(batchId)}/results`,
    { headers: headers(false) },
    120_000,
  );
  if (!res.ok) throw await errorDeRespuesta(res);
  if (!res.body) return;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let pendiente = "";
  while (true) {
    const { done, value } = await reader.read();
    if (value) pendiente += decoder.decode(value, { stream: true });
    let salto = pendiente.indexOf("\n");
    while (salto >= 0) {
      const linea = pendiente.slice(0, salto).trim();
      pendiente = pendiente.slice(salto + 1);
      if (linea) yield JSON.parse(linea) as BatchResultLine;
      salto = pendiente.indexOf("\n");
    }
    if (done) break;
  }
  const resto = (pendiente + decoder.decode()).trim();
  if (resto) yield JSON.parse(resto) as BatchResultLine;
}

/**
 * Texto de la respuesta: el ÚLTIMO bloque text. Con salida estructurada, un
 * bloque anterior puede traer JSON a medias (recomendación de la documentación
 * de Sonnet 5.6).
 */
export function textoDeMensaje(
  content: { type: string; text?: string }[],
): string {
  for (let i = content.length - 1; i >= 0; i--) {
    if (content[i].type === "text") return content[i].text ?? "";
  }
  return "";
}

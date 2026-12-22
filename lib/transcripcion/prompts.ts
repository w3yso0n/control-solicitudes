/**
 * Instrucciones y esquemas JSON de las dos etapas. Se piden con salida
 * estructurada (output_config.format) para que la respuesta siempre se pueda
 * leer sin adivinar.
 */

export const SISTEMA_CLASIFICACION = `Recibes una foto tomada de un lote de papeles entregados por ciudadanos en Guerrero, México. Solo interesan las PETICIONES: cartas, oficios, solicitudes, formatos o escritos donde alguien pide algo (una obra, un apoyo, un servicio, una gestión).

Decide UNA opción:
- "impreso": es una petición y su texto principal está a máquina o en computadora, aunque tenga firmas o algún dato corto a mano.
- "manuscrito": es una petición escrita a mano.
- "mixto": es un formato de petición impreso con datos importantes llenados a mano (nombre, teléfono, lo que se pide).
- "ilegible": es una petición, pero la foto no permite leerla (borrosa, cortada, muy oscura).
- "no_es_documento": NO es una petición. Aunque tenga texto, entra aquí todo lo que sea anexo o evidencia: credenciales o identificaciones (INE, pasaporte, CURP, licencia), fotos de lugares, calles, obras, objetos, vehículos o personas (aunque estén impresas en una hoja), mapas o capturas de pantalla, recibos, comprobantes, actas, listas de firmas sin texto de petición, hojas en blanco.

Si en la misma hoja hay texto de petición y además fotos o una credencial, es petición (elige impreso, manuscrito o mixto).

Fíjate solo en la hoja principal, la que está al frente y ocupa la foto. No cuenta el texto que se transparenta desde atrás ni el de otras hojas que asoman por los bordes o por debajo: si la hoja principal solo tiene fotos, un mapa o una credencial, es "no_es_documento" aunque se alcance a ver texto de otras hojas.

No transcribas nada. En "motivo" explica en una frase corta qué es la imagen.`;

export const ESQUEMA_CLASIFICACION = {
  type: "object",
  properties: {
    tipo: {
      type: "string",
      enum: ["impreso", "manuscrito", "mixto", "ilegible", "no_es_documento"],
    },
    motivo: { type: "string" },
  },
  required: ["tipo", "motivo"],
  additionalProperties: false,
} as const;

export const SISTEMA_TRANSCRIPCION = `Recibes la foto o el escaneo de un documento entregado por ciudadanos en Guerrero, México: peticiones, oficios, formatos o cartas, impresos o escritos a mano.

Transcribe el documento para que una persona lo revise y lo capture. Reglas:
1. En "texto" copia el documento COMPLETO, palabra por palabra y de principio a fin: encabezados, cuerpo, firmas, nombres, teléfonos y notas al margen. Respeta ortografía, mayúsculas y saltos de línea razonables. No corrijas, no resumas, no parafrasees y no completes. Nunca abrevies con "[...]", "etc." ni con una descripción de lo que dice: si es largo, cópialo entero. El único lugar para resumir es "peticion_resumen".
2. Nunca inventes datos. Si una palabra o dígito no se lee con seguridad, escribe [ilegible] en su lugar, o tu mejor lectura seguida de [?].
3. En "campos", copia solo lo que aparece en el documento. Si un dato no viene, deja la cadena vacía. No deduzcas el municipio ni la colonia si no están escritos.
4. Teléfonos: solo dígitos, tal como se leen. Si algún dígito es dudoso, márcalo con [?] y agrégalo a "dudas".
5. "peticion_resumen": una frase corta con lo que se pide, usando solo información del documento.
6. "dudas": lista breve de los datos que una persona debe verificar contra la imagen (nombres, teléfonos, cifras dudosas).
7. "legible": false si no se puede leer lo suficiente para capturarlo; en ese caso deja "texto" con lo poco que sí se lea, o vacío.
8. "confianza": "alta" si todo se lee claro, "media" si hay algunos datos dudosos, "baja" si hay muchos.`;

export const ESQUEMA_TRANSCRIPCION = {
  type: "object",
  properties: {
    legible: { type: "boolean" },
    confianza: { type: "string", enum: ["alta", "media", "baja"] },
    texto: { type: "string" },
    campos: {
      type: "object",
      properties: {
        nombre: { type: "string" },
        telefono: { type: "string" },
        telefono_alterno: { type: "string" },
        domicilio: { type: "string" },
        municipio: { type: "string" },
        quien_entrega: { type: "string" },
        peticion_resumen: { type: "string" },
      },
      required: [
        "nombre",
        "telefono",
        "telefono_alterno",
        "domicilio",
        "municipio",
        "quien_entrega",
        "peticion_resumen",
      ],
      additionalProperties: false,
    },
    dudas: { type: "array", items: { type: "string" } },
  },
  required: ["legible", "confianza", "texto", "campos", "dudas"],
  additionalProperties: false,
} as const;

export type TipoClasificado =
  | "impreso"
  | "manuscrito"
  | "mixto"
  | "ilegible"
  | "no_es_documento";

export type ResultadoClasificacion = { tipo: TipoClasificado; motivo: string };

export type CamposTranscripcion = {
  nombre: string;
  telefono: string;
  telefono_alterno: string;
  domicilio: string;
  municipio: string;
  quien_entrega: string;
  peticion_resumen: string;
};

export type ResultadoTranscripcion = {
  legible: boolean;
  confianza: "alta" | "media" | "baja";
  texto: string;
  campos: CamposTranscripcion;
  dudas: string[];
};

const TIPOS = new Set([
  "impreso",
  "manuscrito",
  "mixto",
  "ilegible",
  "no_es_documento",
]);

export function parsearClasificacion(raw: string): ResultadoClasificacion | null {
  try {
    const data = JSON.parse(raw) as Partial<ResultadoClasificacion>;
    if (typeof data.tipo !== "string" || !TIPOS.has(data.tipo)) return null;
    return {
      tipo: data.tipo as TipoClasificado,
      motivo: typeof data.motivo === "string" ? data.motivo.slice(0, 300) : "",
    };
  } catch {
    return null;
  }
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

export function parsearTranscripcion(raw: string): ResultadoTranscripcion | null {
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (typeof data.legible !== "boolean") return null;
    const confianza = str(data.confianza);
    const campos = (data.campos ?? {}) as Record<string, unknown>;
    return {
      legible: data.legible,
      confianza:
        confianza === "alta" || confianza === "baja" ? confianza : "media",
      texto: typeof data.texto === "string" ? data.texto.trim() : "",
      campos: {
        nombre: str(campos.nombre),
        telefono: str(campos.telefono),
        telefono_alterno: str(campos.telefono_alterno),
        domicilio: str(campos.domicilio),
        municipio: str(campos.municipio),
        quien_entrega: str(campos.quien_entrega),
        peticion_resumen: str(campos.peticion_resumen),
      },
      dudas: Array.isArray(data.dudas)
        ? data.dudas.filter((d): d is string => typeof d === "string").slice(0, 20)
        : [],
    };
  } catch {
    return null;
  }
}

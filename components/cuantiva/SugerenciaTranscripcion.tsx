"use client";

import { estaEnProceso, iniciarSondeo } from "@/lib/transcripcion/sugerencia";
import type { TranscripcionDocumentoDto } from "@/lib/types";
import { Check, ChevronDown, Copy } from "lucide-react";
import { useEffect, useState } from "react";

/**
 * Resultado de la transcripción automática para revisión humana en la
 * captura. Nunca escribe solo: cada dato se pasa al formulario con un clic y
 * únicamente si el campo destino está vacío. No confirma la captura.
 */

export type CampoDestino = "transcripcion" | "nombre" | "telefono" | "domicilio" | "descripcion";

const DUDOSO_RE = /\[(\?|ilegible)\]/i;

function Dato({
  etiqueta,
  valor,
  destinoVacio,
  onUsar,
}: {
  etiqueta: string;
  valor: string;
  destinoVacio: boolean;
  onUsar: () => void;
}) {
  if (!valor) return null;
  const dudoso = DUDOSO_RE.test(valor);
  return (
    <div className="flex items-start justify-between gap-2 py-1.5">
      <div className="min-w-0">
        <p className="text-[10px] uppercase tracking-wide text-zinc-400">{etiqueta}</p>
        <p
          className={`break-words text-sm ${
            dudoso ? "rounded bg-ambar/15 px-1 text-[#a05a10]" : "text-zinc-800"
          }`}
        >
          {valor}
        </p>
      </div>
      {destinoVacio ? (
        <button
          type="button"
          onClick={onUsar}
          className="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium text-guinda transition-colors hover:bg-guinda/10"
        >
          Usar
        </button>
      ) : (
        <span className="shrink-0 px-2.5 py-1 text-[11px] text-zinc-400">Campo con texto</span>
      )}
    </div>
  );
}

/** Cada cuánto se vuelve a consultar mientras la transcripción está en proceso. */
const SONDEO_MS = 30_000;

/**
 * Contenedor: consulta el resultado y lo mantiene al día (en proceso, aún sin
 * fila o tras un error; ver iniciarSondeo). Solo con la pestaña visible.
 * Actualizar la sugerencia nunca toca el formulario: los campos solo se
 * llenan con "Usar" y si están vacíos.
 */
export function SugerenciaTranscripcion({
  docId,
  valores,
  onUsar,
}: {
  docId: string;
  valores: Record<CampoDestino, string>;
  onUsar: (campo: CampoDestino, valor: string) => void;
}) {
  const [t, setT] = useState<TranscripcionDocumentoDto | null>(null);

  useEffect(
    () =>
      iniciarSondeo<TranscripcionDocumentoDto | null>({
        intervaloMs: SONDEO_MS,
        visible: () => document.visibilityState !== "hidden",
        suscribirVisibilidad: (alCambiar) => {
          document.addEventListener("visibilitychange", alCambiar);
          return () => document.removeEventListener("visibilitychange", alCambiar);
        },
        consultar: async () => {
          const r = await fetch(`/api/cuantiva/documentos/${docId}/transcripcion`, {
            cache: "no-store",
          });
          if (!r.ok) throw new Error(String(r.status));
          const d = (await r.json()) as { transcripcion?: TranscripcionDocumentoDto | null };
          return d.transcripcion ?? null;
        },
        alCambiar: setT,
      }),
    [docId],
  );

  return <VistaSugerencia t={t} valores={valores} onUsar={onUsar} />;
}

/** Vista pura (sin red): se prueba con renderToStaticMarkup. */
export function VistaSugerencia({
  t,
  valores,
  onUsar,
}: {
  t: TranscripcionDocumentoDto | null;
  valores: Record<CampoDestino, string>;
  onUsar: (campo: CampoDestino, valor: string) => void;
}) {
  const [abierto, setAbierto] = useState(true);
  const [copiado, setCopiado] = useState(false);

  if (!t || t.estado === "omitida") return null;

  if (t.estado !== "lista") {
    const enProceso = estaEnProceso(t.estado);
    return (
      <p
        className={`rounded-xl px-3 py-2 text-xs ${
          enProceso
            ? "bg-zinc-50 text-zinc-500"
            : "border border-ambar/40 bg-ambar/10 text-[#a05a10]"
        }`}
      >
        {enProceso
          ? "Transcripción automática en proceso. Esta sección se actualiza sola; lo que ya escribiste no se toca."
          : t.estado === "manual"
            ? `Sin lectura automática: ${t.motivoManual ?? "captura este documento a mano."}`
            : "La lectura automática falló. Captúralo a mano o pide a un administrador que la reintente."}
      </p>
    );
  }

  const texto = t.texto ?? "";
  const campos = t.campos;
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(true);
      window.setTimeout(() => setCopiado(false), 1500);
    } catch {
      // sin permiso de portapapeles: no pasa nada
    }
  };

  return (
    <div className="rounded-2xl border border-sky-100 bg-sky-50/40 p-3">
      <button
        type="button"
        onClick={() => setAbierto((v) => !v)}
        aria-expanded={abierto}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <span>
          <span className="block text-xs font-semibold text-zinc-800">
            Texto leído automáticamente
          </span>
          <span className="block text-[11px] text-zinc-500">
            {t.tipoDocumento === "impreso"
              ? "Impreso"
              : t.tipoDocumento === "mixto"
                ? "Formato llenado a mano"
                : "Manuscrito"}
            {t.confianza ? ` · confianza ${t.confianza}` : ""} · revísalo contra la imagen
          </span>
        </span>
        <ChevronDown
          size={16}
          className={`shrink-0 text-zinc-400 transition-transform duration-150 ${
            abierto ? "rotate-180" : ""
          }`}
        />
      </button>

      {abierto ? (
        <div className="mt-2 space-y-2">
          {t.dudas.length > 0 ? (
            <div className="rounded-xl border border-ambar/40 bg-ambar/10 px-3 py-2 text-xs text-[#a05a10]">
              <p className="font-medium">Verificar contra la imagen</p>
              <ul className="mt-0.5 list-disc pl-4">
                {t.dudas.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {campos ? (
            <div className="divide-y divide-sky-100 rounded-xl bg-white px-3">
              <Dato
                etiqueta="Nombre"
                valor={campos.nombre}
                destinoVacio={!valores.nombre.trim()}
                onUsar={() => onUsar("nombre", campos.nombre)}
              />
              <Dato
                etiqueta="Teléfono"
                valor={campos.telefono}
                destinoVacio={!valores.telefono.trim()}
                onUsar={() => onUsar("telefono", campos.telefono)}
              />
              {campos.telefonoAlterno ? (
                <div className="py-1.5">
                  <p className="text-[10px] uppercase tracking-wide text-zinc-400">
                    Teléfono alterno
                  </p>
                  <p className="text-sm text-zinc-800">{campos.telefonoAlterno}</p>
                </div>
              ) : null}
              <Dato
                etiqueta="Domicilio"
                valor={campos.domicilio}
                destinoVacio={!valores.domicilio.trim()}
                onUsar={() => onUsar("domicilio", campos.domicilio)}
              />
              <Dato
                etiqueta="Lo que pide (para Descripción)"
                valor={campos.peticionResumen}
                destinoVacio={!valores.descripcion.trim()}
                onUsar={() => onUsar("descripcion", campos.peticionResumen)}
              />
            </div>
          ) : null}

          <div className="rounded-xl bg-white px-3 py-2">
            <p className="text-[10px] uppercase tracking-wide text-zinc-400">Transcripción</p>
            <p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap text-sm text-zinc-800">
              {texto}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(valores.transcripcion.trim())}
              onClick={() => onUsar("transcripcion", texto)}
              className="rounded-full bg-guinda px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-magenta disabled:cursor-not-allowed disabled:opacity-50"
            >
              Usar en Transcripción
            </button>
            <button
              type="button"
              onClick={() => void copiar()}
              className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100"
            >
              {copiado ? <Check size={12} /> : <Copy size={12} />}
              {copiado ? "Copiado" : "Copiar"}
            </button>
            {valores.transcripcion.trim() ? (
              <span className="text-[11px] text-zinc-400">
                El campo Transcripción ya tiene texto; no se reemplaza.
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
